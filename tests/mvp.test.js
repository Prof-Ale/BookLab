import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, importBook1, applyOutline, restoreSnapshot,
  serializeProject, parseProject } from '../src/core/project.js';
import { ProjectStore, MemoryAdapter, SaveError, LockError, ConflictError }
  from '../src/core/store.js';
import { FsAdapter } from '../src/node/fs-adapter.js';
import { compileBatch, validateResponse, applyBatchResponse, BatchError }
  from '../src/core/batches.js';
import { exportSectionForReview, importApprovedReview, ReviewError }
  from '../src/core/scriptalab.js';
import { exportMarkdown, exportHtmlPrint } from '../src/core/export.js';
import { continuityReport } from '../src/core/continuity.js';

const fixture = () => {
  const p = createProject({ title: 'Livro Teste', author: 'Autora' });
  p.bible = 'Tese de teste.';
  p.glossary = [{ term: 'fresnel', definition: 'lente', locked: true }];
  p.research = [{ id: 'f1', label: 'Arquivo X', status: 'pendente', note: '' }];
  p.chapters = [{ id: 'cap-1', title: 'Um', objective: 'abrir',
    markdown: 'Início fresnel. '.repeat(50) + 'CAUDA-PROTEGIDA', status: 'rascunho' }];
  return p;
};
const reply = (batch, content) =>
  `<<<BOOKLAB_LOTE id=${batch.id} checksum=${batch.checksum}>>>\n${content}\n<<<FIM_BOOKLAB_LOTE id=${batch.id}>>>`;

test('P1-1: erro de cota aparece, nunca é engolido; arquivo anterior intacto', async () => {
  const adapter = new MemoryAdapter({ quotaBytes: 400 });
  const store = new ProjectStore(adapter);
  const p = fixture();
  await assert.rejects(() => store.save(p), SaveError);
  assert.equal(adapter.files.has('book.json'), false);
});

test('P1-1: salvamento atômico em disco e round-trip sem perda', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'booklab-'));
  const store = new ProjectStore(new FsAdapter(dir));
  const p = fixture(); p.campoFuturo = { aninhado: [1, 2] };
  await store.save(p);
  const loaded = await new ProjectStore(new FsAdapter(dir)).load();
  assert.deepEqual(loaded.campoFuturo, { aninhado: [1, 2] });
  assert.equal(loaded.chapters[0].markdown, p.chapters[0].markdown);
  assert.ok((await readFile(join(dir, 'book.json'), 'utf8')).includes('mathlab.book/2'));
});

test('hangar: trava de escritor único e conflito por hash', async () => {
  const adapter = new MemoryAdapter();
  const a = new ProjectStore(adapter), b = new ProjectStore(adapter);
  await a.acquireLock('maquina-A');
  await assert.rejects(() => b.acquireLock('maquina-B'), LockError);
  await a.releaseLock('maquina-A');
  await b.acquireLock('maquina-B');
  const p = fixture();
  await a.save(p);
  await adapter.write('book.json', serializeProject({ ...p, title: 'Mudou no Drive' }));
  await assert.rejects(() => a.save(p), ConflictError);
});

test('P1-2: esqueleto sobre texto exige confirmação, guarda snapshot e preserva texto', () => {
  const p = fixture();
  assert.throws(() => applyOutline(p, [{ id: 'cap-9', title: 'Novo' }]), /recusado/);
  applyOutline(p, [{ id: 'cap-1', title: 'Um (renomeado)' },
                   { id: 'cap-2', title: 'Dois' }], { confirm: true });
  assert.match(p.chapters[0].markdown, /CAUDA-PROTEGIDA/);
  assert.equal(p.snapshots.length, 1);
  restoreSnapshot(p, p.snapshots[0].id);
  assert.equal(p.chapters.length, 1);
});

test('importa mathlab.book/1 sem perder texto; pesquisa não verificada entra pendente', () => {
  const p = importBook1({ schema: 'mathlab.book/1',
    meta: { title: 'Obra', author: 'Alguém', type: 'didatico', pagesTarget: 200 },
    voice: { sample: 'amostra' }, bible: { thesisOrArc: 'tese', glossary: 'g' },
    research: [{ id: 'r1', question: 'q?', source: 'livro', status: 'pendente' },
               { id: 'r2', source: 'outro', status: 'verificada' }],
    chapters: [{ id: 'c1', title: 'Cap', goal: 'meta',
      sections: [{ id: 's1', title: 'Sec', text: 'texto da seção' }] }],
    batches: [], layout: {}, closing: {} });
  assert.equal(p.contract, 'mathlab.book/2');
  assert.match(p.chapters[0].markdown, /texto da seção/);
  assert.deepEqual(p.research.map(r => r.status), ['pendente', 'verificada']);
  assert.equal(p.origin.contract, 'mathlab.book/1');
  assert.throws(() => importBook1({ schema: 'outro' }), /mathlab\.book\/1/);
});

test('lote: compila com ID/checksum/orçamento declarado e valida resposta', () => {
  const p = fixture();
  const batch = compileBatch(p, { chapterId: 'cap-1', objective: 'revisar abertura',
    range: { start: 0, end: 100 }, contextBudgetChars: 2000 });
  assert.match(batch.prompt, new RegExp(batch.id));
  assert.match(batch.prompt, /\[VERIFICAR\]/);
  // termo travado presente no trecho é protegido por padrão: sobrevive
  assert.equal(validateResponse(batch, reply(batch, 'Texto novo fresnel.')).content,
    'Texto novo fresnel.');
});

test('lote: rejeita resposta de outro lote, truncada, sem marcadores e trecho protegido', () => {
  const p = fixture();
  const batch = compileBatch(p, { chapterId: 'cap-1', range: { start: 0, end: 50 },
    protectedSpans: ['fresnel'] });
  assert.throws(() => validateResponse(batch, 'sem marcadores'), BatchError);
  assert.throws(() => validateResponse(batch,
    reply({ ...batch, id: 'lote-outro' }, 'x')), /outro lote/);
  assert.throws(() => validateResponse(batch,
    `<<<BOOKLAB_LOTE id=${batch.id} checksum=${batch.checksum}>>>\nsem fim`), /truncada/);
  assert.throws(() => validateResponse(batch, reply(batch, 'sem o termo')), /protegido/);
});

test('P1-3: aplicar resposta substitui só o intervalo; cauda preservada; snapshot guardado', () => {
  const p = fixture();
  const before = p.chapters[0].markdown;
  const batch = compileBatch(p, { chapterId: 'cap-1', range: { start: 0, end: 100 } });
  applyBatchResponse(p, batch, reply(batch, 'Abertura revisada fresnel.'));
  assert.ok(p.chapters[0].markdown.startsWith('Abertura revisada fresnel.'));
  assert.ok(p.chapters[0].markdown.endsWith('CAUDA-PROTEGIDA'));
  assert.equal(p.chapters[0].markdown.length,
    'Abertura revisada fresnel.'.length + before.length - 100);
  assert.equal(p.snapshots.length, 1);
});

test('ScriptaLab: só itens aprovados entram; trava de hash recusa texto mudado', () => {
  const p = fixture();
  const source = exportSectionForReview(p, 'cap-1');
  const review = { contract: 'scriptalab.review/1', chapterId: 'cap-1',
    baseHash: source.baseHash, proposals: [
      { id: 'p1', find: 'Início', replace: 'Começo', reason: 'fluidez' },
      { id: 'p2', find: 'fresnel', replace: 'Fresnel', reason: 'maiúscula' }] };
  const result = importApprovedReview(p, review, ['p1']);
  assert.deepEqual(result.applied, ['p1']);
  assert.deepEqual(result.notApproved, ['p2']);
  assert.match(p.chapters[0].markdown, /^Começo fresnel/);
  assert.throws(() => importApprovedReview(p, review, ['p2']), ReviewError);
});

test('exportações: Markdown com YAML seguro e HTML escapado/imprimível', () => {
  const p = fixture(); p.title = 'Título\ncom quebra <script>';
  const md = exportMarkdown(p);
  assert.match(md, /title: "Título com quebra <script>"/);
  assert.match(md, /\[VERIFICAR\]/);
  const html = exportHtmlPrint(p, { paper: 'a5' });
  assert.match(html, /@page\{size:A5/);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /Sumário/);
});

test('continuidade: pendências visíveis', () => {
  const p = fixture();
  p.chapters[0].markdown += ' [VERIFICAR]';
  const report = continuityReport(p);
  assert.equal(report.pendingVerify[0].count, 1);
  assert.deepEqual(report.pendingResearch, ['Arquivo X']);
});

test('fluxo de capítulo ponta a ponta com fixture (exemplo do repositório)', async () => {
  const raw = await readFile(new URL(
    '../examples/projeto-exemplo/book.json', import.meta.url), 'utf8');
  const p = parseProject(raw);
  const batch = compileBatch(p, { chapterId: 'cap-2',
    objective: 'escrever a abertura do capítulo de tempestades' });
  applyBatchResponse(p, batch, reply(batch,
    'A tempestade chegou sem avisar o faroleiro.'));
  const source = exportSectionForReview(p, 'cap-2');
  const review = { contract: 'scriptalab.review/1', chapterId: 'cap-2',
    baseHash: source.baseHash, proposals: [
      { id: 'r1', find: 'sem avisar', replace: 'sem aviso', reason: 'estilo' }] };
  importApprovedReview(p, review, ['r1']);
  assert.match(p.chapters[1].markdown, /sem aviso/);
  assert.ok(p.snapshots.length >= 2);
  assert.match(exportMarkdown(p), /Tempestades/);
  assert.match(exportHtmlPrint(p), /16cm 23cm/);
});
