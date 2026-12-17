// Regressões do P2 do Codex no head c2744e2 da PR #3 (autorizado por
// Alê em 2026-12-17): editar e trocar de projeto dentro dos 800ms do
// debounce cancelava o autosave pendente sem flush e as últimas
// edições se perdiam silenciosamente.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutosave } from '../src/browser/autosave.js';
import { ProjectStore, MemoryAdapter } from '../src/core/store.js';
import { createCleanProject, parseProject } from '../src/core/project.js';
import { sha256Hex } from '../src/core/hash.js';

test('flush: editar e trocar dentro do debounce grava na pasta anterior', async () => {
  const adapter = new MemoryAdapter();
  const store = new ProjectStore(adapter);
  await store.acquireLock('sessao-1');
  const livro = createCleanProject({ title: 'Enquanto o Tempo Não Volta' });
  await store.saveInitial(livro);

  const autosave = createAutosave({ delay: 800,
    save: async () => { await store.save(livro); return true; } });
  livro.chapters[0].markdown = 'última edição antes de trocar';
  autosave.schedule(); // debounce armado; troca acontece já
  assert.equal(autosave.pending, true);
  assert.equal(await autosave.flush(), true); // flushBeforeSwitch
  assert.equal(autosave.pending, false);

  const gravado = adapter.files.get('book.json');
  assert.match(gravado, /última edição antes de trocar/);
  assert.equal(parseProject(gravado).chapters[0].markdown,
    'última edição antes de trocar');
  assert.equal(sha256Hex(gravado).length, 64);
});

test('flush falhando: pendência fica, não troca nem perde a edição', async () => {
  const adapter = new MemoryAdapter();
  const store = new ProjectStore(adapter);
  await store.acquireLock('dona');
  const livro = createCleanProject({ title: 'Livro A' });
  await store.saveInitial(livro);
  const original = adapter.files.get('book.json');

  // Outra sessão assume a trava: o save do flush vai recusar.
  const outra = new ProjectStore(adapter);
  await outra.acquireLock('outra', {
    now: Date.now() + 60_000, confirmTakeover: true });
  const autosave = createAutosave({ delay: 800, save: async () => {
    try { await store.save(livro); return true; } catch { return false; }
  } });
  livro.chapters[0].markdown = 'edição que não pode sumir';
  autosave.schedule();
  assert.equal(await autosave.flush(), false);
  // Continua pendente e o projeto na tela preserva a edição: a
  // interface não troca sem confirmação explícita de descarte.
  assert.equal(autosave.pending, true);
  assert.equal(livro.chapters[0].markdown, 'edição que não pode sumir');
  assert.equal(adapter.files.get('book.json'), original);
  // Descarte só explícito:
  autosave.cancel();
  assert.equal(autosave.pending, false);
});

test('flush: edição durante a gravação também é gravada', async () => {
  let gravado = '', saves = 0;
  let autosave;
  autosave = createAutosave({ delay: 800, save: async () => {
    saves++;
    gravado = saves === 1 ? 'primeira' : 'segunda';
    if (saves === 1) autosave.schedule(); // editou enquanto salvava
    return true;
  } });
  autosave.schedule();
  assert.equal(await autosave.flush(), true);
  assert.equal(autosave.pending, false);
  assert.equal(saves, 2);
  assert.equal(gravado, 'segunda');
});

test('autosave normal: debounce grava sozinho; force grava sem pendência', async () => {
  let saves = 0;
  const autosave = createAutosave({ delay: 5,
    save: async () => { saves++; return true; } });
  autosave.schedule();
  await new Promise(r => setTimeout(r, 30));
  assert.equal(saves, 1);
  assert.equal(autosave.pending, false);
  assert.equal(await autosave.flush(), true); // sem pendência: não grava
  assert.equal(saves, 1);
  assert.equal(await autosave.flush({ force: true }), true);
  assert.equal(saves, 2);
});
