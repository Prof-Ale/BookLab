// Regressões dos findings do Codex no head 9773712 da PR #3 + polimento
// da contagem regressiva (autorizados por Alê em 2026-12-17).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProjectStore, MemoryAdapter, LockError, lockRetryAfterMs,
  LOCK_STALE_AFTER_MS } from '../src/core/store.js';
import { createCleanProject, serializeProject } from '../src/core/project.js';
import { sha256Hex } from '../src/core/hash.js';

test('P1: importar outro projeto não grava sobre a pasta anterior', async () => {
  // Pasta A aberta e travada por esta sessão, com o livro A salvo.
  const adapter = new MemoryAdapter();
  const storeA = new ProjectStore(adapter);
  await storeA.acquireLock('sessao-1');
  const livroA = createCleanProject({ title: 'Livro A' });
  await storeA.saveInitial(livroA);
  const originalA = adapter.files.get('book.json');
  const hashA = sha256Hex(originalA);

  // Importar B: a interface desliga a store de A antes de trocar o
  // projeto (detachStore). Equivalente no núcleo: soltar a trava e
  // nunca chamar save() de A com o projeto B.
  await storeA.releaseLock('sessao-1');
  const livroB = createCleanProject({ title: 'Livro B importado' });
  livroB.chapters[0].markdown = 'texto editado após importar';

  // Mesmo se um autosave atrasado disparasse save() na store antiga
  // com o projeto B, o hash conhecido de A barra a sobrescrita? Não:
  // lastKnownHash ainda é o de A e o arquivo não mudou — a defesa real
  // é a interface desligar a store. Aqui provamos o contrato do núcleo
  // que sustenta o detach: sem trava desta sessão, save() recusa.
  storeA.lockOwner = 'sessao-1'; // autosave atrasado da sessão antiga
  await assert.rejects(() => storeA.save(livroB), LockError);
  assert.equal(sha256Hex(adapter.files.get('book.json')), hashA);
  assert.equal(adapter.files.get('book.json'), originalA);
});

test('P2: sessão que perdeu a trava não grava (autosave sem ser dona)', async () => {
  const adapter = new MemoryAdapter();
  const antiga = new ProjectStore(adapter);
  await antiga.acquireLock('aba-antiga');
  const livro = createCleanProject({ title: 'Enquanto o Tempo Não Volta' });
  await antiga.saveInitial(livro);
  const original = adapter.files.get('book.json');

  // Aba suspensa >35s: outra sessão assume a trava órfã.
  const nova = new ProjectStore(adapter);
  const futuro = Date.now() + LOCK_STALE_AFTER_MS + 1000;
  await nova.acquireLock('aba-nova', { now: futuro, confirmTakeover: true });

  // A aba antiga acorda: heartbeat recusa e save() também recusa.
  await assert.rejects(() => antiga.heartbeatLock('aba-antiga'), LockError);
  livro.chapters[0].markdown = 'edição da aba antiga sem trava';
  await assert.rejects(() => antiga.save(livro), /não é mais desta sessão/);
  assert.equal(adapter.files.get('book.json'), original);

  // A dona atual continua salvando normalmente.
  await nova.load();
  livro.chapters[0].markdown = 'edição da dona atual';
  await nova.save(livro);
  assert.match(adapter.files.get('book.json'), /dona atual/);
});

test('polimento: retryAfterMs diz quanto falta para a trava virar órfã', async () => {
  const now = Date.now();
  const lock = { owner: 'sessao-anterior',
    at: new Date(now - 5000).toISOString(),
    heartbeatAt: new Date(now - 5000).toISOString() };
  const falta = lockRetryAfterMs(lock, now);
  assert.ok(falta > 29_000 && falta <= LOCK_STALE_AFTER_MS - 4000,
    `faltam ~30s, veio ${falta}`);
  // já órfã ou sem sinal: 0 (rechecagem imediata pede confirmação)
  assert.equal(lockRetryAfterMs(lock, now + LOCK_STALE_AFTER_MS + 5000), 0);
  assert.equal(lockRetryAfterMs(null, now), 0);
  assert.equal(lockRetryAfterMs({ owner: 'x' }, now), 0);

  // LockError de sessão viva carrega retryAfterMs para a contagem.
  const adapter = new MemoryAdapter();
  const dona = new ProjectStore(adapter);
  await dona.acquireLock('dona', { now });
  const outra = new ProjectStore(adapter);
  const err = await outra.acquireLock('outra', { now: now + 5000 })
    .then(() => null, e => e);
  assert.ok(err instanceof LockError && !err.stale);
  assert.ok(err.retryAfterMs > 29_000 && err.retryAfterMs <= 31_000);
});

test('polimento: após a contagem, rechecagem encontra órfã e exige confirmação', async () => {
  const adapter = new MemoryAdapter();
  const anterior = new ProjectStore(adapter);
  const t0 = Date.now();
  await anterior.acquireLock('sessao-anterior', { now: t0 });
  const candidate = new ProjectStore(adapter);
  // reabertura rápida: viva, com contagem
  const err = await candidate.acquireLock('nova', { now: t0 + 3000 })
    .then(() => null, e => e);
  assert.equal(err.stale, false);
  assert.ok(err.retryAfterMs > 0);
  // passado o tempo da contagem, a rechecagem automática encontra órfã
  // e NÃO assume sem confirmação explícita
  const depois = t0 + 3000 + err.retryAfterMs + 1;
  const err2 = await candidate.acquireLock('nova', { now: depois })
    .then(() => null, e => e);
  assert.equal(err2.stale, true);
  const r = await candidate.acquireLock('nova',
    { now: depois, confirmTakeover: true });
  assert.equal(r.tookOver, true);
  assert.equal(r.takeover.from, 'sessao-anterior');
});
