// Persistência com erro VISÍVEL (P1-1 impossível): salvar nunca engole
// falha; escrita atômica via temporário; trava de escritor único e
// detecção de conflito por hash para o hangar Google Drive.
import { sha256Hex } from './hash.js';
import { serializeProject, parseProject } from './project.js';

export class SaveError extends Error {}
export class LockError extends Error {}
export class ConflictError extends Error {}

// Adaptador de arquivos mínimo: read/write/rename/remove e
// createExclusive(path, text) -> true se criou, false se já existia.
// createExclusive precisa ser ATÔMICO (wx em disco; check-and-set sem
// await no meio em memória) — é ele que garante o escritor único.
export class ProjectStore {
  constructor(adapter, { path = 'book.json', lockPath = '.booklab-lock' } = {}) {
    this.adapter = adapter; this.path = path; this.lockPath = lockPath;
    this.lastKnownHash = null;
  }
  async acquireLock(owner) {
    const payload = JSON.stringify({ owner, at: new Date().toISOString() });
    // aquisição atômica: dois processos simultâneos, só um cria a trava
    if (await this.adapter.createExclusive(this.lockPath, payload)) return;
    const existing = await this.adapter.read(this.lockPath).catch(() => null);
    const lock = existing ? JSON.parse(existing) : null;
    if (lock && lock.owner === owner) { // mesmo dono: renova o registro
      await this.adapter.write(this.lockPath, payload);
      return;
    }
    throw new LockError(`projeto aberto por ${lock?.owner || 'outro processo'} ` +
      `desde ${lock?.at || 'horário desconhecido'}; ` +
      'feche lá antes de editar aqui (escritor único).');
  }
  async releaseLock(owner) {
    const existing = await this.adapter.read(this.lockPath).catch(() => null);
    if (existing && JSON.parse(existing).owner === owner)
      await this.adapter.remove(this.lockPath);
  }
  async load() {
    const text = await this.adapter.read(this.path);
    this.lastKnownHash = sha256Hex(text);
    return parseProject(text);
  }
  async save(project) {
    const text = serializeProject(project);
    // conflito: o arquivo mudou desde a leitura (ex.: sincronização do Drive)
    const current = await this.adapter.read(this.path).catch(() => null);
    if (current !== null && this.lastKnownHash &&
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
        'Nada foi sobrescrito: abra a pasta para carregar o projeto existente.');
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

