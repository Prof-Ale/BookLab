// Regressão do P1 do Codex na PR #3: "Salvar na pasta" sobre pasta com
// book.json existente — saveInitial recusa, mas a store ativa com
// lastKnownHash=null deixava o autosave seguinte sobrescrever o projeto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCleanProject, serializeProject } from '../src/core/project.js';
import { ProjectStore, MemoryAdapter } from '../src/core/store.js';
import { sha256Hex } from '../src/core/hash.js';

test('P1: recusa do saveInitial + autosave não sobrescreve o existente', async () => {
  const adapter = new MemoryAdapter();
  const original = serializeProject(
    createCleanProject({ title: 'Projeto existente', author: 'Alê' }));
  await adapter.write('book.json', original);
  const hashAntes = sha256Hex(original);
  const store = new ProjectStore(adapter);
  await store.acquireLock('sessao-nova');
  const novo = createCleanProject({ title: 'Projeto novo' });
  await assert.rejects(() => store.saveInitial(novo),
    /Nada foi sobrescrito.*Abrir pasta do projeto/s);
  // o autor edita e o autosave dispara sobre a mesma store:
  novo.chapters[0].markdown = 'edição posterior à recusa';
  await assert.rejects(() => store.save(novo),
    /não foi carregado nesta sessão/);
  const depois = await adapter.read('book.json');
  assert.equal(depois, original); // byte a byte intacto
  assert.equal(sha256Hex(depois), hashAntes);
});

test('P1: save() direto sobre book.json não carregado também recusa', async () => {
  const adapter = new MemoryAdapter();
  const original = serializeProject(createCleanProject({ title: 'Existente' }));
  await adapter.write('book.json', original);
  const store = new ProjectStore(adapter); // lastKnownHash = null
  await assert.rejects(
    () => store.save(createCleanProject({ title: 'Novo' })),
    /Nada foi sobrescrito/);
  assert.equal(await adapter.read('book.json'), original);
});

test('P1: pasta vazia continua salvando e autosave segue normal', async () => {
  const adapter = new MemoryAdapter();
  const store = new ProjectStore(adapter);
  const p = createCleanProject({ title: 'Novo em pasta vazia' });
  await store.saveInitial(p);
  p.chapters[0].markdown = 'primeira página';
  await store.save(p); // autosave após carga/gravação conhecida: permitido
  assert.match(await adapter.read('book.json'), /primeira página/);
});
