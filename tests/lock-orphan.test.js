// Regressões do achado de Alê (2026-12-17): abriu a pasta, fechou a aba,
// reabriu e a trava órfã o trancou para fora do próprio hangar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectStore, MemoryAdapter, LockError,
  LOCK_STALE_AFTER_MS } from '../src/core/store.js';

const T0 = Date.parse('2026-12-17T13:42:00.401Z');

test('trava órfã: fechar e reabrir não tranca o autor (liberação ao fechar)', async () => {
  const adapter = new MemoryAdapter();
  const first = new ProjectStore(adapter);
  await first.acquireLock('booklab-jyuuew', { now: T0 });
  await first.releaseLock('booklab-jyuuew'); // pagehide/beforeunload
  const reopened = new ProjectStore(adapter);
  const r = await reopened.acquireLock('booklab-nova', { now: T0 + 1000 });
  assert.equal(r.tookOver, false);
});

test('trava órfã: sem liberação, assumir exige confirmação e registra a troca', async () => {
  const adapter = new MemoryAdapter();
  const first = new ProjectStore(adapter);
  await first.acquireLock('booklab-jyuuew', { now: T0 });
  // aba fechou sem liberar; reabertura minutos depois, sem confirmar: recusa
  const reopened = new ProjectStore(adapter);
  const later = T0 + LOCK_STALE_AFTER_MS + 60_000;
  await assert.rejects(() => reopened.acquireLock('booklab-nova', { now: later }),
    err => err instanceof LockError && err.stale === true && /órfã/.test(err.message));
  // confirmação negada pelo autor: continua recusando, trava intacta
  await assert.rejects(() => reopened.acquireLock('booklab-nova',
    { now: later, confirmTakeover: async () => false }), /órfã/);
  assert.equal(JSON.parse(await adapter.read('.booklab-lock')).owner, 'booklab-jyuuew');
  // confirmação explícita: assume e registra quem assumiu, quando e de quem
  const r = await reopened.acquireLock('booklab-nova',
    { now: later, confirmTakeover: async lock => lock.owner === 'booklab-jyuuew' });
  assert.equal(r.tookOver, true);
  const lock = JSON.parse(await adapter.read('.booklab-lock'));
  assert.equal(lock.owner, 'booklab-nova');
  assert.equal(lock.takeover.from, 'booklab-jyuuew');
  assert.equal(lock.takeover.at, new Date(later).toISOString());
  assert.equal(lock.heartbeatAt, new Date(later).toISOString());
});

test('trava viva: heartbeat recente bloqueia, mesmo com confirmação', async () => {
  const adapter = new MemoryAdapter();
  const first = new ProjectStore(adapter);
  await first.acquireLock('sessao-a', { now: T0 });
  await first.heartbeatLock('sessao-a', { now: T0 + 30_000 });
  const other = new ProjectStore(adapter);
  await assert.rejects(() => other.acquireLock('sessao-b',
    { now: T0 + 40_000, confirmTakeover: true }),
    err => err instanceof LockError && err.stale === false && /sessão ativa/.test(err.message));
  assert.equal(JSON.parse(await adapter.read('.booklab-lock')).owner, 'sessao-a');
});

test('heartbeat: renova a trava do dono e recusa quem não é dono', async () => {
  const adapter = new MemoryAdapter();
  const store = new ProjectStore(adapter);
  await store.acquireLock('sessao-a', { now: T0 });
  const at = await store.heartbeatLock('sessao-a', { now: T0 + 10_000 });
  assert.equal(at, new Date(T0 + 10_000).toISOString());
  assert.equal(JSON.parse(await adapter.read('.booklab-lock')).heartbeatAt, at);
  await assert.rejects(() => store.heartbeatLock('sessao-b', { now: T0 + 11_000 }),
    /não é mais desta sessão/);
});

test('trava legada sem heartbeat: envelhece pelo campo at e pode ser assumida', async () => {
  const adapter = new MemoryAdapter();
  await adapter.write('.booklab-lock', JSON.stringify(
    { owner: 'booklab-jyuuew', at: '2026-12-17T13:42:00.401Z' }));
  const store = new ProjectStore(adapter);
  const r = await store.acquireLock('booklab-nova',
    { now: T0 + 5 * 60_000, confirmTakeover: true });
  assert.equal(r.tookOver, true);
  assert.equal(r.takeover.from, 'booklab-jyuuew');
});
