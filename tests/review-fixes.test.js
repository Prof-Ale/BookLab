// Regressões dos 5 findings da revisão externa (Codex) na PR #1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, applyOutline, restoreSnapshot, takeSnapshot }
  from '../src/core/project.js';
import { ProjectStore, MemoryAdapter, LockError } from '../src/core/store.js';
import { FsAdapter } from '../src/node/fs-adapter.js';
import { compileBatch, validateResponse, applyBatchResponse, BatchError }
  from '../src/core/batches.js';
import { createBookLabServer, resolveRequestPath } from '../scripts/serve.mjs';

const fixture = () => {
  const p = createProject({ title: 'Livro Teste', author: 'Autora' });
  p.glossary = [{ term: 'fresnel', definition: 'lente', locked: true }];
  p.chapters = [{ id: 'cap-1', title: 'Um', objective: 'abrir com a luz',
    markdown: 'Início fresnel. '.repeat(20) + 'CAUDA', status: 'rascunho',
    notaDoAutor: 'não perder' }];
  return p;
};
const reply = (batch, content) =>
  `<<<BOOKLAB_LOTE id=${batch.id} checksum=${batch.checksum}>>>\n${content}\n<<<FIM_BOOKLAB_LOTE id=${batch.id}>>>`;

test('finding 1 (P1): preview só loopback e só allowlist; .git/traversal 404', async () => {
  assert.equal(resolveRequestPath('/.git/config'), null);
  assert.equal(resolveRequestPath('/%2e%2e/package.json'), null);
  assert.equal(resolveRequestPath('/app/../package.json'), null);
  assert.equal(resolveRequestPath('/README.md'), null);
  assert.ok(resolveRequestPath('/app/').endsWith(join('app', 'index.html')));
  assert.ok(resolveRequestPath('/src/core/batches.js'));
  const server = createBookLabServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    assert.equal(server.address().address, '127.0.0.1');
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/app/`)).status, 200);
    assert.equal((await fetch(`${base}/.git/config`)).status, 404);
    assert.equal((await fetch(`${base}/package.json`)).status, 404);
  } finally { server.close(); }
});

test('finding 2: capítulo editado após compilar rejeita resposta (hash do trecho)', () => {
  const p = fixture();
  const batch = compileBatch(p, { chapterId: 'cap-1', range: { start: 0, end: 80 } });
  p.chapters[0].markdown = 'EDITADO ' + p.chapters[0].markdown.slice(8);
  const edited = p.chapters[0].markdown;
  assert.throws(() => applyBatchResponse(p, batch, reply(batch, 'Novo fresnel.')),
    /editado depois de compilar/);
  assert.equal(p.chapters[0].markdown, edited); // nada aplicado
  assert.equal(p.snapshots.length, 0); // nem snapshot de aplicação
  // lote antigo sem sentTextHash: checksum cobre o trecho e também rejeita
  const legacy = { ...batch }; delete legacy.sentTextHash;
  assert.throws(() => applyBatchResponse(p, legacy, reply(legacy, 'Novo fresnel.')),
    BatchError);
});

test('finding 3: snapshot guarda objetivo e metadados; restaurar não perde', () => {
  const p = fixture();
  applyOutline(p, [{ id: 'cap-1', title: 'Um', objective: 'objetivo novo' }],
    { confirm: true });
  assert.equal(p.chapters[0].objective, 'objetivo novo');
  restoreSnapshot(p, p.snapshots[0].id);
  assert.equal(p.chapters[0].objective, 'abrir com a luz');
  assert.equal(p.chapters[0].notaDoAutor, 'não perder');
  assert.equal(p.chapters[0].status, 'rascunho');
  // snapshot antigo sem objetivo: preserva o atual em vez de apagar
  const snap = takeSnapshot(p, 'manual');
  delete snap.chapters[0].objective;
  p.chapters[0].objective = 'objetivo atual';
  restoreSnapshot(p, snap.id);
  assert.equal(p.chapters[0].objective, 'objetivo atual');
});

test('finding 4: trava atômica — dois processos simultâneos, só um dono', async () => {
  const adapter = new MemoryAdapter();
  const a = new ProjectStore(adapter), b = new ProjectStore(adapter);
  const results = await Promise.allSettled(
    [a.acquireLock('maquina-A'), b.acquireLock('maquina-B')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const rejected = results.find(r => r.status === 'rejected');
  assert.ok(rejected.reason instanceof LockError);
  // em disco (wx): mesma garantia entre adaptadores/processos
  const dir = await mkdtemp(join(tmpdir(), 'booklab-lock-'));
  const c = new ProjectStore(new FsAdapter(dir));
  const d = new ProjectStore(new FsAdapter(dir));
  const disk = await Promise.allSettled(
    [c.acquireLock('maquina-C'), d.acquireLock('maquina-D')]);
  assert.equal(disk.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(disk.filter(r => r.status === 'rejected').length, 1);
});

test('finding 5: termo travado protegido por padrão, sem protectedSpans explícito', () => {
  const p = fixture();
  const batch = compileBatch(p, { chapterId: 'cap-1', range: { start: 0, end: 80 } });
  assert.deepEqual(batch.protectedSpans, ['fresnel']);
  assert.throws(() => validateResponse(batch, reply(batch, 'Texto sem o termo.')),
    /protegido/);
  assert.throws(() => validateResponse(batch, reply(batch, 'Texto com Fresnel.')),
    /protegido/); // alteração de caixa também é alteração
  assert.equal(validateResponse(batch, reply(batch, 'Texto com fresnel.')).content,
    'Texto com fresnel.');
});
