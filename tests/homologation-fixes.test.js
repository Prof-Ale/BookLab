// Regressões da homologação com capítulo real (Alê, 2026-12-17).
// Caso 1: reaplicar o mesmo lote de seção anexou o conteúdo de novo
// (capítulo 233→474 palavras) sem aviso.
// Caso 2: lote de seção compilado, capítulo editado (TESTE_EDITADO) e a
// resposta foi validada e aplicada mesmo assim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, serializeProject, parseProject }
  from '../src/core/project.js';
import { compileBatch, applyBatchResponse, BatchError }
  from '../src/core/batches.js';

const fixture = () => {
  const p = createProject({ title: 'Livro Teste', author: 'Autora' });
  p.chapters = [{ id: 'cap-1', title: 'Prólogo', objective: 'abrir',
    markdown: 'Nem toda luz clareia.\n\nPede testemunho.', status: 'rascunho' }];
  return p;
};
const reply = (batch, content) =>
  `<<<BOOKLAB_LOTE id=${batch.id} checksum=${batch.checksum}>>>\n${content}\n<<<FIM_BOOKLAB_LOTE id=${batch.id}>>>`;

test('homologação 1: reaplicar o mesmo lote rejeita, sem duplicar', () => {
  const p = fixture();
  const batch = compileBatch(p, { chapterId: 'cap-1' }); // seção, sem range
  applyBatchResponse(p, batch, reply(batch, 'Seção nova.'));
  const afterFirst = p.chapters[0].markdown;
  assert.ok(afterFirst.endsWith('Seção nova.'));
  assert.throws(() => applyBatchResponse(p, batch, reply(batch, 'Seção nova.')),
    /já foi aplicado/);
  assert.equal(p.chapters[0].markdown, afterFirst); // nada duplicou
  // o registro sobrevive a exportar/importar, mesmo com objeto de lote novo
  const reimported = parseProject(serializeProject(p));
  const zombie = { ...batch, status: 'pendente' };
  assert.throws(
    () => applyBatchResponse(reimported, zombie, reply(zombie, 'Seção nova.')),
    BatchError);
  assert.equal(reimported.chapters[0].markdown, afterFirst);
});

test('homologação 2: lote de seção rejeita capítulo editado após compilar', () => {
  const p = fixture();
  const batch = compileBatch(p, { chapterId: 'cap-1' }); // seção, sem range
  p.chapters[0].markdown += '\n\nTESTE_EDITADO'; // edição depois de compilar
  const edited = p.chapters[0].markdown;
  assert.throws(() => applyBatchResponse(p, batch, reply(batch, 'TESTE-6')),
    /editado depois de compilar/);
  assert.equal(p.chapters[0].markdown, edited); // nada aplicado
  assert.equal(p.snapshots.length, 0);
  // recompilando sobre o texto atual, o fluxo normal volta a funcionar
  const fresh = compileBatch(p, { chapterId: 'cap-1' });
  applyBatchResponse(p, fresh, reply(fresh, 'Seção nova.'));
  assert.ok(p.chapters[0].markdown.endsWith('Seção nova.'));
});
