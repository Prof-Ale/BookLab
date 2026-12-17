// Compilador e validador de lotes para LLM externa (sem API paga).
// Lote errado, truncado ou sem marcadores é REJEITADO; a resposta só
// substitui o intervalo enviado — a cauda é preservada (P1-3 impossível).
import { BATCH_BEGIN, BATCH_END } from './contract.js';
import { sha256Hex } from './hash.js';
import { newId, takeSnapshot } from './project.js';

export class BatchError extends Error {}

const slice = (label, text, budget) => {
  text = String(text || '');
  if (text.length <= budget) return { label, text, truncated: false };
  return { label, truncated: true,
    text: text.slice(0, budget) +
      `\n[... contexto truncado pelo orçamento: ${text.length - budget} caracteres omitidos, declarado no lote ...]` };
};

// range: {start, end} do trecho do capítulo que o lote pode substituir.
// Sem range, o lote é de geração para capítulo vazio/esqueleto.
export function compileBatch(project, { chapterId, objective = '',
    kind = 'secao', range = null, contextBudgetChars = 12000,
    protectedSpans = [] } = {}) {
  const chapter = project.chapters.find(c => c.id === chapterId);
  if (!chapter) throw new BatchError(`capítulo não encontrado: ${chapterId}`);
  const idx = project.chapters.indexOf(chapter);
  const prev = idx > 0 ? project.chapters[idx - 1] : null;
  const per = Math.max(500, Math.floor(contextBudgetChars / 4));
  const slices = [
    slice('Bíblia da obra', project.bible, per),
    slice('Glossário travado', (project.glossary || [])
      .map(g => `- ${g.term}${g.definition ? `: ${g.definition}` : ''}`).join('\n'), per),
    slice('Capítulo anterior (cauda)', prev ? prev.markdown.slice(-2000) : '', per),
    slice('Fontes', (project.research || []).map(r =>
      `- [${r.status === 'verificada' ? 'verificada' : 'VERIFICAR'}] ${r.label}`).join('\n'), per),
  ];
  const sentText = range ? chapter.markdown.slice(range.start, range.end) : '';
  // Termos travados do glossário presentes no trecho enviado são protegidos
  // POR PADRÃO (fluxo normal da interface incluído): a resposta não pode
  // alterá-los nem omiti-los. Trechos explícitos somam-se a eles.
  const lockedTerms = (project.glossary || [])
    .filter(g => g.locked && g.term && sentText.includes(g.term))
    .map(g => g.term);
  protectedSpans = [...new Set([...protectedSpans, ...lockedTerms])];
  const id = newId('lote');
  const checksum = sha256Hex(`${id}|${chapterId}|${sentText}`).slice(0, 16);
  const prompt = [
    `Você é o coautor de um livro. Tarefa (${kind}): ${objective || chapter.objective || chapter.title}`,
    `Livro: ${project.title}${project.author ? ` — ${project.author}` : ''}`,
    project.briefing?.thesis ? `Tese: ${project.briefing.thesis}` : '',
    ...slices.filter(s => s.text).map(s => `\n### ${s.label}\n${s.text}`),
    range ? `\n### Trecho a revisar (substitua SOMENTE este trecho)\n${sentText}` : '',
    '\nRegras: não invente referências; fato sem fonte verificada leva [VERIFICAR].',
    'Preserve os termos do glossário travado exatamente como estão.',
    protectedSpans.length
      ? `Preserve literalmente: ${protectedSpans.map(s => JSON.stringify(s)).join(', ')}` : '',
    `\nResponda SOMENTE entre os marcadores, sem texto fora deles:`,
    `${BATCH_BEGIN} id=${id} checksum=${checksum}>>>`,
    '(seu texto em Markdown aqui)',
    `${BATCH_END} id=${id}>>>`,
  ].filter(Boolean).join('\n');
  return { id, kind, chapterId, range, checksum, protectedSpans,
    sentTextHash: sha256Hex(sentText),
    // hash do capítulo INTEIRO ao compilar: o lote de seção (sem range)
    // também rejeita se o capítulo foi editado depois (homologação 2026-12-17)
    chapterHash: sha256Hex(chapter.markdown),
    contextSlices: slices.map(({ label, truncated }) => ({ label, truncated })),
    prompt, createdAt: new Date().toISOString(), status: 'pendente' };
}

export function validateResponse(batch, responseText) {
  const text = String(responseText || '');
  const begin = new RegExp(
    `${BATCH_BEGIN.replace(/[<]/g, '\\<')} id=([\\w-]+) checksum=([0-9a-f]+)>>>`);
  const m = text.match(begin);
  if (!m) throw new BatchError('resposta sem marcador inicial do lote — rejeitada');
  if (m[1] !== batch.id)
    throw new BatchError(`resposta de outro lote (${m[1]} ≠ ${batch.id}) — rejeitada`);
  if (m[2] !== batch.checksum)
    throw new BatchError('checksum divergente — resposta não corresponde ao lote enviado');
  const endMarker = `${BATCH_END} id=${batch.id}>>>`;
  const endAt = text.indexOf(endMarker);
  if (endAt === -1)
    throw new BatchError('resposta truncada: marcador final ausente — rejeitada');
  const content = text.slice(m.index + m[0].length, endAt).trim();
  if (!content) throw new BatchError('resposta vazia — rejeitada');
  for (const span of batch.protectedSpans || []) {
    if (!content.includes(span))
      throw new BatchError(`trecho protegido alterado/ausente: ${JSON.stringify(span)}`);
  }
  return { content, hash: sha256Hex(content) };
}

// Aplica só após validar; snapshot antes; substitui só o intervalo do lote.
// Se o capítulo foi editado depois de compilar, o hash do trecho atual
// diverge do enviado e a resposta é REJEITADA — nunca aplicada em offsets
// velhos sobre texto novo.
export function applyBatchResponse(project, batch, responseText) {
  // Idempotência: lote já aplicado nunca anexa de novo em silêncio
  // (homologação 2026-12-17: reaplicar duplicou o capítulo 233→474 palavras).
  // O registro vive no projeto e sobrevive a exportar/importar.
  if (batch.status === 'aplicado' ||
      (project.appliedBatchIds || []).includes(batch.id))
    throw new BatchError(`lote ${batch.id} já foi aplicado — reaplicar ` +
      'duplicaria o conteúdo. Nada foi aplicado: compile um lote novo ' +
      'se quiser outra rodada.');
  const { content } = validateResponse(batch, responseText);
  const chapter = project.chapters.find(c => c.id === batch.chapterId);
  if (!chapter) throw new BatchError(`capítulo não encontrado: ${batch.chapterId}`);
  if (!batch.range) {
    // Lote de seção: sem intervalo, a trava é o hash do capítulo inteiro.
    if (!batch.chapterHash || sha256Hex(chapter.markdown) !== batch.chapterHash)
      throw new BatchError('o capítulo foi editado depois de compilar este lote ' +
        '(hash do capítulo diverge do compilado). Nada foi aplicado: ' +
        'recompile o lote sobre o texto atual.');
  }
  if (batch.range) {
    const { start, end } = batch.range;
    const current = chapter.markdown.slice(start, end);
    const expectedHash = batch.sentTextHash ||
      null; // lotes antigos: confere pelo checksum, que cobre o trecho
    const diverged = expectedHash
      ? sha256Hex(current) !== expectedHash
      : sha256Hex(`${batch.id}|${batch.chapterId}|${current}`).slice(0, 16) !== batch.checksum;
    if (start < 0 || end < start || end > chapter.markdown.length || diverged)
      throw new BatchError('o capítulo foi editado depois de compilar este lote ' +
        '(hash do trecho diverge do enviado). Nada foi aplicado: ' +
        'recompile o lote sobre o texto atual.');
  }
  takeSnapshot(project, `antes de aplicar lote ${batch.id}`);
  if (batch.range) {
    const { start, end } = batch.range;
    chapter.markdown = chapter.markdown.slice(0, start) + content +
      chapter.markdown.slice(end); // cauda fora do trecho: intocada
  } else {
    chapter.markdown = chapter.markdown.trim()
      ? `${chapter.markdown.trim()}\n\n${content}` : content;
  }
  chapter.status = 'rascunho';
  batch.status = 'aplicado';
  project.appliedBatchIds = [...(project.appliedBatchIds || []), batch.id];
  return chapter;
}
