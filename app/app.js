// Interface local mínima do MVP. Estado em memória + importar/exportar
// arquivo: a fonte da verdade é a pasta do projeto (ver docs/MVP.md).
import { parseProject, importBook1, serializeProject, takeSnapshot,
  restoreSnapshot } from '../src/core/project.js';
import { compileBatch, applyBatchResponse } from '../src/core/batches.js';
import { exportSectionForReview } from '../src/core/scriptalab.js';
import { exportMarkdown, exportHtmlPrint } from '../src/core/export.js';
import { continuityReport } from '../src/core/continuity.js';

const $ = id => document.getElementById(id);
let project = null, currentId = null, lastBatch = null;
const status = msg => { $('status').textContent = msg; };
const chapter = () => project.chapters.find(c => c.id === currentId);
const download = (name, text, type = 'text/plain') => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
};

function render() {
  $('titulo-livro').textContent = project.title;
  $('capitulos').innerHTML = '';
  for (const c of project.chapters) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = c.title;
    b.setAttribute('aria-current', String(c.id === currentId));
    b.onclick = () => { saveEditor(); currentId = c.id; render(); };
    li.append(b); $('capitulos').append(li);
  }
  $('editor').value = chapter()?.markdown || '';
  $('snapshots').innerHTML = '';
  for (const s of [...(project.snapshots || [])].reverse()) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `Restaurar: ${s.reason} (${s.hash.slice(0, 8)})`;
    b.onclick = () => { restoreSnapshot(project, s.id);
      currentId = project.chapters[0]?.id; render(); status('Snapshot restaurado.'); };
    li.append(b); $('snapshots').append(li);
  }
  const r = continuityReport(project);
  $('pendencias').textContent = [
    ...r.pendingVerify.map(v => `[VERIFICAR] ×${v.count} em “${v.title}”`),
    ...r.pendingResearch.map(f => `Fonte pendente: ${f}`),
    ...r.chaptersWithoutText.map(t => `Capítulo sem texto: ${t}`),
  ].join(' · ') || 'Nenhuma pendência.';
}
const saveEditor = () => { if (chapter()) chapter().markdown = $('editor').value; };

$('editor').addEventListener('input', () => { saveEditor(); });
$('snapshot').onclick = () => { saveEditor();
  takeSnapshot(project, 'manual'); render(); status('Snapshot guardado com hash.'); };
$('compilar').onclick = () => { saveEditor();
  lastBatch = compileBatch(project, { chapterId: currentId,
    objective: chapter().objective || `escrever/revisar “${chapter().title}”` });
  $('lote').value = lastBatch.prompt;
  status(`Lote ${lastBatch.id} compilado. Copie para a LLM e cole a resposta aqui.`); };
$('aplicar').onclick = () => {
  if (!lastBatch) return status('Compile um lote antes de aplicar resposta.');
  try { applyBatchResponse(project, lastBatch, $('lote').value); render();
    status('Resposta validada e aplicada; snapshot anterior guardado.'); }
  catch (err) { status(`Resposta rejeitada: ${err.message}`); } };
$('scriptalab').onclick = () => { saveEditor();
  download(`scriptalab-${currentId}.json`,
    JSON.stringify(exportSectionForReview(project, currentId), null, 2),
    'application/json');
  status('Seção exportada para revisão no ScriptaLab (contrato de arquivo).'); };
$('exportar-json').onclick = () => { saveEditor();
  download('book.json', serializeProject(project), 'application/json'); };
$('exportar-md').onclick = () => { saveEditor();
  download('livro.md', exportMarkdown(project), 'text/markdown'); };
$('exportar-html').onclick = () => { saveEditor();
  download('livro.html', exportHtmlPrint(project), 'text/html'); };
$('importar').addEventListener('change', async ev => {
  const file = ev.target.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    project = data.schema === 'mathlab.book/1' ? importBook1(data)
      : parseProject(JSON.stringify(data));
    currentId = project.chapters[0]?.id; lastBatch = null; render();
    status(`Projeto importado: ${project.title}`);
  } catch (err) { status(`Importação recusada: ${err.message}`); }
});

fetch('../examples/projeto-exemplo/book.json')
  .then(r => r.text()).then(text => {
    project = parseProject(text); currentId = project.chapters[0].id; render();
  }).catch(err => status(`Erro ao carregar exemplo: ${err.message}`));
