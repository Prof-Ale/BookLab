import test from 'node:test';
import assert from 'node:assert/strict';
import { createCleanProject, serializeProject, parseProject } from '../src/core/project.js';
import { ProjectStore, MemoryAdapter } from '../src/core/store.js';
import { FsAccessAdapter } from '../src/browser/fs-access-adapter.js';
import { continuityReport } from '../src/core/continuity.js';

test('fase2: projeto limpo não herda metadados do exemplo', () => {
  const p = createCleanProject({ title: 'Meu Livro', author: 'Alê', thesis: 'Minha tese' });
  assert.equal(p.title, 'Meu Livro'); assert.equal(p.briefing.thesis, 'Minha tese');
  assert.deepEqual(p.glossary, []); assert.deepEqual(p.research, []);
  assert.deepEqual(p.snapshots, []); assert.equal(p.bible, '');
  assert.ok(!JSON.stringify(p).includes('Farol'));
  const r = continuityReport(p);
  assert.deepEqual(r.pendingResearch, []); assert.deepEqual(r.pendingVerify, []);
});

// Handle de pasta falso com a mesma superfície do File System Access.
function fakeDir() {
  const files = new Map();
  return { files,
    async getFileHandle(name, { create = false } = {}) {
      if (!files.has(name) && !create) throw new Error('NotFoundError');
      if (!files.has(name)) files.set(name, '');
      return { async getFile() { return { text: async () => files.get(name) }; },
        async createWritable() { let buf = '';
          return { write: async t => { buf += t; },
            close: async () => files.set(name, buf) }; },
        async move(to) { files.set(to, files.get(name)); files.delete(name); } };
    },
    async removeEntry(name) { files.delete(name); } };
}

test('fase2: hangar salva e reabre a pasta com hash conferido', async () => {
  const dir = fakeDir();
  const store = new ProjectStore(new FsAccessAdapter(dir));
  await store.acquireLock('sessao-a');
  const p = createCleanProject({ title: 'Hangar', author: 'Alê' });
  p.chapters[0].markdown = 'Texto real.';
  await store.saveInitial(p);
  const reopened = new ProjectStore(new FsAccessAdapter(dir));
  const loaded = await reopened.load();
  assert.equal(loaded.chapters[0].markdown, 'Texto real.');
  assert.equal(serializeProject(loaded), dir.files.get('book.json'));
  // trava: outra sessão não entra enquanto a primeira é dona
  await assert.rejects(() => reopened.acquireLock('sessao-b'), /escritor único/);
  await store.releaseLock('sessao-a');
  await reopened.acquireLock('sessao-b');
});

test('fase2: saveInitial nunca sobrescreve book.json existente', async () => {
  const adapter = new MemoryAdapter();
  await adapter.write('book.json', serializeProject(createCleanProject({ title: 'Existente' })));
  const store = new ProjectStore(adapter);
  await assert.rejects(
    () => store.saveInitial(createCleanProject({ title: 'Novo' })), /Nada foi sobrescrito/);
  assert.equal(parseProject(await adapter.read('book.json')).title, 'Existente');
});

test('fase2: conflito por hash e erro de salvamento são visíveis', async () => {
  const adapter = new MemoryAdapter();
  const store = new ProjectStore(adapter);
  const p = createCleanProject({ title: 'Conflito' });
  await store.saveInitial(p);
  await adapter.write('book.json', '{"mudou":"fora"}'); // sincronização externa
  await assert.rejects(() => store.save(p), /mudou fora do BookLab/);
});
