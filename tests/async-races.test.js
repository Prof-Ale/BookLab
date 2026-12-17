// Regressões dos 3 P2 do Codex no head 3e5b326 da PR #3 (autorizado
// por Alê em 2026-12-17): corridas assíncronas de perda silenciosa —
// load tardio substituindo projeto novo, edição durante a primeira
// gravação sem pendência marcada e flushes concorrentes desencontrados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutosave } from '../src/browser/autosave.js';
import { createOperationGuard } from '../src/browser/operation-guard.js';
import { ProjectStore, MemoryAdapter } from '../src/core/store.js';
import { createCleanProject, parseProject } from '../src/core/project.js';

const deferred = () => {
  let resolve; const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

test('P2-1 token: ação nova cancela abertura anterior; tardia não toca na tela', async () => {
  const ops = createOperationGuard();
  const adapter = new MemoryAdapter();
  const livroPasta = createCleanProject({ title: 'Livro da Pasta' });
  const seed = new ProjectStore(adapter);
  await seed.acquireLock('seed'); await seed.saveInitial(livroPasta);
  await seed.releaseLock('seed');

  // Abertura assíncrona com load controlado (determinístico).
  const gate = deferred();
  const candidate = new ProjectStore(adapter);
  const candidateOwner = 'sessao-1';
  let project = createCleanProject({ title: 'Projeto na Tela' });
  const token = ops.begin();
  const opening = (async () => {
    await candidate.acquireLock(candidateOwner);
    await gate.promise; // candidate.load() pendente
    const loaded = await candidate.load();
    if (!ops.isCurrent(token)) { // cancelada: libera e não toca na tela
      await candidate.releaseLock(candidateOwner); return 'cancelada';
    }
    project = loaded; return 'aberta';
  })();

  // Enquanto o load está pendente, o autor importa/cria outro projeto.
  ops.begin();
  project = createCleanProject({ title: 'Projeto Novo Importado' });
  project.chapters[0].markdown = 'edição do projeto novo';
  gate.resolve();

  assert.equal(await opening, 'cancelada');
  assert.equal(project.title, 'Projeto Novo Importado');
  assert.equal(project.chapters[0].markdown, 'edição do projeto novo');
  // Trava candidata liberada: outra sessão abre a pasta normalmente.
  const outra = new ProjectStore(adapter);
  await outra.acquireLock('sessao-2');
  assert.equal((await outra.load()).title, 'Livro da Pasta');
});

test('P2-1 irmão: liberação tardia não derruba trava da sessão vencedora', async () => {
  const adapter = new MemoryAdapter();
  const seed = new ProjectStore(adapter);
  await seed.acquireLock('seed');
  await seed.saveInitial(createCleanProject({ title: 'Livro' }));
  await seed.releaseLock('seed');

  // Duas aberturas concorrentes da mesma aba, donos únicos por candidata.
  const primeira = new ProjectStore(adapter);
  await primeira.acquireLock('booklab-x-1');
  const segunda = new ProjectStore(adapter);
  // Segunda só assume após a primeira liberar (mesma aba, token novo);
  // aqui simulamos a vencedora já dona e a tardia liberando depois.
  await primeira.releaseLock('booklab-x-1');
  await segunda.acquireLock('booklab-x-2');
  await primeira.releaseLock('booklab-x-1'); // tardia: não é a dona
  const lock = JSON.parse(adapter.files.get('.booklab-lock'));
  assert.equal(lock.owner, 'booklab-x-2');
  await segunda.heartbeatLock('booklab-x-2'); // segue dona, sem erro
});

test('P2-2 edição durante a primeira gravação é gravada ao ligar a store', async () => {
  const adapter = new MemoryAdapter();
  const candidate = new ProjectStore(adapter);
  await candidate.acquireLock('sessao-1');
  const livro = createCleanProject({ title: 'Enquanto o Tempo Não Volta' });
  livro.chapters[0].markdown = 'prólogo';

  let store = null, candidateSaving = true;
  const autosave = createAutosave({ delay: 5, save: async () => {
    if (!store) return false;
    await store.save(livro); return true;
  } });
  const scheduleSave = () => {
    if (store) autosave.schedule();
    else if (candidateSaving) autosave.markPending();
  };

  // Primeira gravação em andamento; autor edita nesse intervalo.
  const gate = deferred();
  const firstSave = (async () => {
    const snapshot = JSON.parse(JSON.stringify(livro));
    await gate.promise;
    await candidate.saveInitial(snapshot);
  })();
  livro.chapters[0].markdown = 'prólogo editado durante a gravação';
  scheduleSave();
  assert.equal(autosave.pending, true);
  gate.resolve(); await firstSave;

  // Store liga: pendência marcada agenda a gravação das edições.
  store = candidate; candidateSaving = false;
  if (autosave.pending) autosave.schedule();
  assert.equal(await autosave.flush(), true);
  assert.equal(autosave.pending, false);
  assert.equal(parseProject(adapter.files.get('book.json'))
    .chapters[0].markdown, 'prólogo editado durante a gravação');
});

test('P2-3 flushes concorrentes: nenhum retorna antes da última edição gravada', async () => {
  const gates = [deferred(), deferred()];
  let saves = 0, gravado = '';
  let autosave;
  autosave = createAutosave({ delay: 800, save: async () => {
    const n = ++saves;
    await gates[n - 1].promise;
    gravado = n === 1 ? 'primeira edição' : 'última edição';
    return true;
  } });
  autosave.schedule();
  const flushDebounce = autosave.flush(); // timer/troca de projeto
  autosave.schedule(); // editou durante a gravação
  let segundoResolveu = false;
  const flushTroca = autosave.flush().then(ok => { segundoResolveu = true; return ok; });

  gates[0].resolve(); // primeira gravação termina; falta a última edição
  await new Promise(r => setTimeout(r, 20));
  assert.equal(segundoResolveu, false); // detach não solta no meio
  assert.equal(autosave.pending, true);

  gates[1].resolve();
  assert.equal(await flushDebounce, true);
  assert.equal(await flushTroca, true);
  assert.equal(saves, 2);
  assert.equal(gravado, 'última edição');
  assert.equal(autosave.pending, false);
});
