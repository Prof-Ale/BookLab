// Regressões do P2 do Codex no head 12a10c5 da PR #3 (autorizado por
// Alê em 2026-12-17): reabrir a mesma pasta desligava a store anterior
// antes de conferir o token; operação superada durante a liberação
// retornava sem restaurar, e se a ação nova também falhasse o projeto
// ficava na tela sem autosave, em silêncio. + irmãos: restauração não
// rouba store da vencedora nem se religa ao projeto novo dela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restorePreviousStore } from '../src/browser/previous-store.js';
import { createOperationGuard } from '../src/browser/operation-guard.js';
import { ProjectStore, MemoryAdapter } from '../src/core/store.js';
import { createCleanProject, parseProject } from '../src/core/project.js';

const harness = (project) => {
  const state = { store: null, project, restored: 0 };
  return {
    state,
    args: (previous, previousOwner, expectedProject = project) => ({
      previous, previousOwner, expectedProject,
      getStore: () => state.store,
      setStore: s => { state.store = s; },
      getProject: () => state.project,
      onRestored: () => { state.restored++; },
    }),
  };
};

test('P2: superada durante a liberação, restaura; ação nova falha e autosave segue', async () => {
  const adapter = new MemoryAdapter();
  const anterior = new ProjectStore(adapter);
  await anterior.acquireLock('booklab-x-1');
  const livro = createCleanProject({ title: 'Enquanto o Tempo Não Volta' });
  livro.chapters[0].markdown = 'prólogo';
  await anterior.saveInitial(livro);

  const ops = createOperationGuard();
  const token = ops.begin(); // reabrir a mesma pasta
  const { state, args } = harness(livro);
  state.store = anterior;
  // ownLock: desliga a anterior; durante a liberação, outra ação começa.
  state.store = null;
  const releasing = anterior.releaseLock('booklab-x-1');
  ops.begin(); // ação nova supera a reabertura
  await releasing;
  assert.equal(ops.isCurrent(token), false);
  // Saída da operação superada: restaura antes de retornar (o P2).
  const r = await restorePreviousStore(args(anterior, 'booklab-x-1'));
  assert.deepEqual(r, { restored: true, reason: 'religada' });
  assert.equal(state.store, anterior);
  assert.equal(state.restored, 1); // heartbeat/pendências religados

  // A ação nova falha (pasta sem book.json): projeto segue com autosave.
  const candidate = new ProjectStore(new MemoryAdapter());
  await candidate.acquireLock('booklab-x-3');
  await assert.rejects(() => candidate.load());
  await candidate.releaseLock('booklab-x-3');
  await anterior.heartbeatLock('booklab-x-1');
  livro.chapters[0].markdown = 'prólogo editado depois da falha';
  await anterior.save(livro);
  assert.equal(parseProject(adapter.files.get('book.json'))
    .chapters[0].markdown, 'prólogo editado depois da falha');
});

test('irmão: vencedora já assumiu store — restauração não rouba nem desliga', async () => {
  const adapter = new MemoryAdapter();
  const anterior = new ProjectStore(adapter);
  await anterior.acquireLock('booklab-x-1');
  await anterior.saveInitial(createCleanProject({ title: 'Livro' }));
  await anterior.releaseLock('booklab-x-1');
  const vencedora = new ProjectStore(adapter);
  await vencedora.acquireLock('booklab-x-2');

  const livro = createCleanProject({ title: 'Livro' });
  const { state, args } = harness(livro);
  state.store = vencedora;
  const r = await restorePreviousStore(args(anterior, 'booklab-x-1'));
  assert.deepEqual(r, { restored: true, reason: 'vencedora-assumiu' });
  assert.equal(state.store, vencedora);
  assert.equal(state.restored, 0);
  await vencedora.heartbeatLock('booklab-x-2'); // segue dona da trava
  assert.equal(JSON.parse(adapter.files.get('.booklab-lock')).owner,
    'booklab-x-2');
});

test('irmão: vencedora trocou o projeto — pasta antiga não se religa a ele', async () => {
  const adapter = new MemoryAdapter();
  const anterior = new ProjectStore(adapter);
  await anterior.acquireLock('booklab-x-1');
  await anterior.saveInitial(createCleanProject({ title: 'Antigo' }));
  await anterior.releaseLock('booklab-x-1');

  const antigo = createCleanProject({ title: 'Antigo' });
  const { state, args } = harness(antigo);
  state.project = createCleanProject({ title: 'Importado pela vencedora' });
  const r = await restorePreviousStore(args(anterior, 'booklab-x-1', antigo));
  assert.deepEqual(r, { restored: true, reason: 'vencedora-trocou-projeto' });
  assert.equal(state.store, null); // sem autosave na pasta errada
  assert.equal(adapter.files.has('.booklab-lock'), false);
});

test('irmão: trava tomada por outra sessão — restauração falha visível', async () => {
  const adapter = new MemoryAdapter();
  const anterior = new ProjectStore(adapter);
  await anterior.acquireLock('booklab-x-1');
  await anterior.saveInitial(createCleanProject({ title: 'Livro' }));
  await anterior.releaseLock('booklab-x-1');
  const outra = new ProjectStore(adapter);
  await outra.acquireLock('outra-sessao');

  const livro = createCleanProject({ title: 'Livro' });
  const { state, args } = harness(livro);
  const r = await restorePreviousStore(args(anterior, 'booklab-x-1'));
  assert.equal(r.restored, false); // app avisa: sem autosave, reabrir pasta
  assert.equal(state.store, null);
  await outra.heartbeatLock('outra-sessao');
});
