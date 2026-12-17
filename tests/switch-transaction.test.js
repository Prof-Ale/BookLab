// Regressões dos 2 P2 do Codex no head fe7453e da PR #3 (autorizado
// por Alê em 2026-12-17) + irmãos da mesma família assíncrona:
// importação velha trocando projeto após o flush, abertura de pasta
// que falha deixando o projeto anterior sem autosave, edição sem
// store invisível e candidata tardia matando o heartbeat da vencedora.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutosave } from '../src/browser/autosave.js';
import { createOperationGuard } from '../src/browser/operation-guard.js';
import { ProjectStore, MemoryAdapter, LockError } from '../src/core/store.js';
import { createCleanProject, parseProject } from '../src/core/project.js';

const deferred = () => {
  let resolve; const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

test('P2-1 importar: token reconferido após flush; importação velha não troca', async () => {
  const ops = createOperationGuard();
  let project = createCleanProject({ title: 'Atual' });
  const importado = createCleanProject({ title: 'Importado Velho' });
  const gate = deferred();
  const token = ops.begin();
  const importing = (async () => {
    const flushed = await gate.promise.then(() => true); // flushBeforeSwitch
    if (!flushed) return 'cancelada';
    if (!ops.isCurrent(token)) return 'velha'; // reconferência pós-flush
    project = importado; return 'importada';
  })();
  // Durante o flush, o autor inicia outra ação e ela vence a tela.
  ops.begin();
  project = createCleanProject({ title: 'Ação Nova' });
  project.chapters[0].markdown = 'edição da ação nova';
  gate.resolve();
  assert.equal(await importing, 'velha');
  assert.equal(project.title, 'Ação Nova');
  assert.equal(project.chapters[0].markdown, 'edição da ação nova');
});

test('P2-2 abrir pasta que falha: store anterior segue ligada e grava', async () => {
  const adapterAnterior = new MemoryAdapter();
  const anterior = new ProjectStore(adapterAnterior);
  await anterior.acquireLock('sessao-anterior');
  const livro = createCleanProject({ title: 'Enquanto o Tempo Não Volta' });
  livro.chapters[0].markdown = 'prólogo';
  await anterior.saveInitial(livro);

  // Candidata cuja pasta não tem book.json: load() falha.
  const candidate = new ProjectStore(new MemoryAdapter());
  await candidate.acquireLock('sessao-candidata');
  await assert.rejects(() => candidate.load());
  await candidate.releaseLock('sessao-candidata');

  // Transacional: a anterior nunca foi desligada — heartbeat e save ok.
  await anterior.heartbeatLock('sessao-anterior');
  livro.chapters[0].markdown = 'prólogo editado durante a abertura';
  await anterior.save(livro);
  assert.equal(parseProject(adapterAnterior.files.get('book.json'))
    .chapters[0].markdown, 'prólogo editado durante a abertura');
});

test('P2-2 irmão: mesma pasta, falha após desligar restaura a anterior', async () => {
  const adapter = new MemoryAdapter();
  const anterior = new ProjectStore(adapter);
  await anterior.acquireLock('booklab-x-1');
  const livro = createCleanProject({ title: 'Livro' });
  livro.chapters[0].markdown = 'antes';
  await anterior.saveInitial(livro);

  // Reabrir a mesma pasta: trava viva é da própria anterior (ownLock),
  // ela desliga, a candidata adquire mas o load falha (arquivo some).
  const candidate = new ProjectStore(adapter);
  await assert.rejects(
    () => candidate.acquireLock('booklab-x-2'),
    err => err instanceof LockError && err.lock?.owner === 'booklab-x-1');
  await anterior.releaseLock('booklab-x-1');
  await candidate.acquireLock('booklab-x-2');
  adapter.files.delete('book.json');
  await assert.rejects(() => candidate.load());
  await candidate.releaseLock('booklab-x-2');

  // Restauração: anterior readquire, pendência da abertura é gravada.
  await anterior.acquireLock('booklab-x-1');
  await anterior.heartbeatLock('booklab-x-1');
  livro.chapters[0].markdown = 'editado durante a abertura';
  await anterior.save(livro);
  assert.equal(parseProject(adapter.files.get('book.json'))
    .chapters[0].markdown, 'editado durante a abertura');
});

test('irmão: edição sem store marca pendência; troca pede confirmação', async () => {
  let store = null;
  const autosave = createAutosave({ delay: 5, save: async () => !!store });
  const scheduleSave = () => {
    if (store) autosave.schedule(); else autosave.markPending();
  };
  scheduleSave(); // editou projeto importado/novo, ainda sem pasta
  assert.equal(autosave.pending, true);
  // flushBeforeSwitch sem store: pendência visível, nunca descarte calado.
  assert.equal(await autosave.flush(), false);
  assert.equal(autosave.pending, true);
});

test('irmão: candidata tardia não derruba trava/heartbeat da vencedora', async () => {
  const adapter = new MemoryAdapter();
  const vencedora = new ProjectStore(adapter);
  await vencedora.acquireLock('booklab-x-2');
  await vencedora.saveInitial(createCleanProject({ title: 'Livro' }));
  const tardia = new ProjectStore(adapter);
  await tardia.releaseLock('booklab-x-1'); // detach da candidata velha
  await vencedora.heartbeatLock('booklab-x-2'); // segue dona
  assert.equal(JSON.parse(adapter.files.get('.booklab-lock')).owner,
    'booklab-x-2');
});
