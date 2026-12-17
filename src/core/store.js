// Persistência com erro VISÍVEL (P1-1 impossível): salvar nunca engole
// falha; escrita atômica via temporário; trava de escritor único e
// detecção de conflito por hash para o hangar Google Drive.
import { sha256Hex } from './hash.js';
import { serializeProject, parseProject } from './project.js';

export class SaveError extends Error {}
export class LockError extends Error {
  // stale=true: trava órfã (sem heartbeat recente) — assumir exige
  // confirmação explícita do autor. stale=false: sessão viva, bloqueia.
  constructor(message, { stale = false, lock = null, retryAfterMs = null } = {}) {
    super(message); this.stale = stale; this.lock = lock;
    // retryAfterMs: quanto falta para a trava viva virar órfã (polimento
    // da contagem regressiva); null quando não se aplica.
    this.retryAfterMs = retryAfterMs;
  }
}
export class ConflictError extends Error {}

// Heartbeat da trava: a sessão aberta renova a cada 10s; sem renovação
// por mais de 35s a trava é órfã (aba fechada sem liberar, queda, etc.)
// e o autor pode assumi-la com confirmação — nunca fica trancado fora
// do próprio hangar (achado de Alê, 2026-12-17).
export const LOCK_HEARTBEAT_MS = 10_000;
export const LOCK_STALE_AFTER_MS = 35_000;

// Quanto falta (ms) para a trava virar órfã, a partir do último heartbeat.
// 0 = já órfã (ou sem sinal válido); usado pela contagem regressiva da UI.
export function lockRetryAfterMs(lock, now = Date.now(),
  staleAfterMs = LOCK_STALE_AFTER_MS) {
  const lastSeen = Date.parse(lock?.heartbeatAt || lock?.at || '');
  if (Number.isNaN(lastSeen)) return 0;
  return Math.max(0, staleAfterMs - (now - lastSeen) + 1);
}

// Adaptador de arquivos mínimo: read/write/rename/remove e
// createExclusive(path, text) -> true se criou, false se já existia.
// createExclusive precisa ser ATÔMICO (wx em disco; check-and-set sem
// await no meio em memória) — é ele que garante o escritor único.
export class ProjectStore {
  constructor(adapter, { path = 'book.json', lockPath = '.booklab-lock' } = {}) {
    this.adapter = adapter; this.path = path; this.lockPath = lockPath;
    this.lastKnownHash = null; this.lockOwner = null;
  }
  async #readLock() {
    const existing = await this.adapter.read(this.lockPath).catch(() => null);
    if (!existing) return null;
    try { return JSON.parse(existing); } catch { return { owner: null, at: null }; }
  }
  async acquireLock(owner, { now = Date.now(),
    staleAfterMs = LOCK_STALE_AFTER_MS, confirmTakeover = null } = {}) {
    const at = new Date(now).toISOString();
    const payload = JSON.stringify({ owner, at, heartbeatAt: at });
    // aquisição atômica: dois processos simultâneos, só um cria a trava
    if (await this.adapter.createExclusive(this.lockPath, payload)) {
      this.lockOwner = owner; return { tookOver: false };
    }
    const lock = await this.#readLock();
    if (lock && lock.owner === owner) { // mesmo dono: renova o registro
      await this.adapter.write(this.lockPath, payload);
      this.lockOwner = owner; return { tookOver: false };
    }
    const lastSeen = Date.parse(lock?.heartbeatAt || lock?.at || '');
    const ageMs = Number.isNaN(lastSeen) ? Infinity : now - lastSeen;
    if (ageMs <= staleAfterMs) // sessão viva: bloqueia, sem assumir
      throw new LockError(`projeto aberto por ${lock?.owner || 'outro processo'} ` +
        `desde ${lock?.at || 'horário desconhecido'} (sessão ativa); ` +
        'feche lá antes de editar aqui (escritor único).',
        { stale: false, lock, retryAfterMs: lockRetryAfterMs(lock, now, staleAfterMs) });
    // trava órfã: só assume com confirmação explícita do autor
    const confirmed = typeof confirmTakeover === 'function'
      ? await confirmTakeover(lock) : confirmTakeover === true;
    if (!confirmed)
      throw new LockError(`trava órfã de ${lock?.owner || 'sessão anterior'} ` +
        `(último sinal ${lock?.heartbeatAt || lock?.at || 'desconhecido'}): ` +
        'a sessão anterior parece encerrada. Assumir o projeto exige ' +
        'confirmação explícita do autor; nada foi alterado.',
        { stale: true, lock });
    const takeover = { from: lock?.owner || null,
      previousAt: lock?.at || null, at };
    await this.adapter.write(this.lockPath,
      JSON.stringify({ owner, at, heartbeatAt: at, takeover }));
    this.lockOwner = owner;
    return { tookOver: true, takeover };
  }
  // Renova o heartbeat; se a trava não é mais nossa, erro visível.
  async heartbeatLock(owner, { now = Date.now() } = {}) {
    const lock = await this.#readLock();
    if (!lock || lock.owner !== owner)
      throw new LockError('a trava de escritor não é mais desta sessão ' +
        `(dono atual: ${lock?.owner || 'nenhum'}). Pare de editar e ` +
        'reabra a pasta antes de salvar.', { stale: false, lock });
    this.lockOwner = owner;
    const heartbeatAt = new Date(now).toISOString();
    await this.adapter.write(this.lockPath,
      JSON.stringify({ ...lock, heartbeatAt }));
    return heartbeatAt;
  }
  async releaseLock(owner) {
    const lock = await this.#readLock();
    if (lock && lock.owner === owner)
      await this.adapter.remove(this.lockPath);
    if (this.lockOwner === owner) this.lockOwner = null;
  }
  async load() {
    const text = await this.adapter.read(this.path);
    this.lastKnownHash = sha256Hex(text);
    return parseProject(text);
  }
  async save(project) {
    // P2 (Codex, PR #3): sessão que perdeu a trava (aba suspensa, outra
    // assumiu) nunca grava — autosave sem ser dona geraria conflito/perda.
    if (this.lockOwner) {
      const lock = await this.#readLock();
      if (!lock || lock.owner !== this.lockOwner)
        throw new LockError('a trava de escritor não é mais desta sessão ' +
          `(dono atual: ${lock?.owner || 'nenhum'}). Nada foi gravado: ` +
          'reabra a pasta antes de salvar.', { stale: false, lock });
    }
    const text = serializeProject(project);
    // conflito: o arquivo mudou desde a leitura (ex.: sincronização do Drive)
    const current = await this.adapter.read(this.path).catch(() => null);
    // P1 (Codex, PR #3): arquivo existente nunca carregado nesta sessão
    // (lastKnownHash null) jamais é sobrescrito por save()/autosave —
    // é o caminho que contornava a recusa do saveInitial.
    if (current !== null && !this.lastKnownHash)
      throw new ConflictError(`já existe ${this.path} nesta pasta e ele ` +
        'não foi carregado nesta sessão. Nada foi sobrescrito: use ' +
        '"Abrir pasta do projeto" para o projeto existente, ou escolha ' +
        'uma pasta vazia para salvar este projeto.');
    if (current !== null &&
        sha256Hex(current) !== this.lastKnownHash) {
      throw new ConflictError('o arquivo mudou fora do BookLab (sincronização?). ' +
        'Nada foi sobrescrito: compare e decida antes de salvar.');
    }
    const tmp = `${this.path}.tmp-${Date.now().toString(36)}`;
    try {
      await this.adapter.write(tmp, text);
      await this.adapter.rename(tmp, this.path);
    } catch (err) {
      await this.adapter.remove(tmp).catch(() => {});
      throw new SaveError(`falha ao salvar ${this.path}: ${err.message}. ` +
        'O texto continua em memória — exporte um backup antes de fechar.');
    }
    this.lastKnownHash = sha256Hex(text);
    return this.lastKnownHash;
  }
  // Primeira gravação numa pasta: nunca sobrescreve um book.json existente
  // que não foi carregado nesta sessão.
  async saveInitial(project) {
    const existing = await this.adapter.read(this.path).catch(() => null);
    if (existing !== null)
      throw new ConflictError(`já existe ${this.path} nesta pasta. ` +
        'Nada foi sobrescrito e esta pasta não ficou ligada ao autosave: ' +
        'use "Abrir pasta do projeto" para o projeto existente, ou ' +
        'escolha uma pasta vazia para salvar este projeto.');
    return this.save(project);
  }
}

// Adaptador em memória (testes e interface); quota simulável para provar
// que estouro de cota aparece como erro, nunca como silêncio.
export class MemoryAdapter {
  constructor({ quotaBytes = Infinity } = {}) {
    this.files = new Map(); this.quotaBytes = quotaBytes;
  }
  async read(path) {
    if (!this.files.has(path)) throw new Error(`não existe: ${path}`);
    return this.files.get(path);
  }
  async write(path, text) {
    const total = [...this.files.entries()]
      .filter(([k]) => k !== path).reduce((n, [, v]) => n + v.length, 0) + text.length;
    if (total > this.quotaBytes) throw new Error('QuotaExceededError: cota cheia');
    this.files.set(path, text);
  }
  // sem await entre checar e gravar: atômico no event loop
  async createExclusive(path, text) {
    if (this.files.has(path)) return false;
    this.files.set(path, text);
    return true;
  }
  async rename(from, to) {
    if (!this.files.has(from)) throw new Error(`não existe: ${from}`);
    this.files.set(to, this.files.get(from)); this.files.delete(from);
  }
  async remove(path) { this.files.delete(path); }
}

