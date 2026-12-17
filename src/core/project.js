// Modelo de projeto mathlab.book/2 + importação mathlab.book/1 (nave-mãe).
// Regras de preservação: campos desconhecidos sobrevivem ao round-trip;
// esqueleto nunca apaga texto sem snapshot e confirmação (P1-2 da auditoria).
import { BOOK_CONTRACT, BOOK_CONTRACT_V1 } from './contract.js';
import { sha256Hex } from './hash.js';

let seq = 0;
export const newId = (prefix = 'id') =>
  `${prefix}-${Date.now().toString(36)}-${(++seq).toString(36)}`;

export function createProject({ title = 'Sem título', author = '' } = {}) {
  return {
    contract: BOOK_CONTRACT, id: newId('livro'), title, author,
    briefing: { kind: '', audience: '', thesis: '', targetPages: 0 },
    voice: { sample: '', metrics: {} }, bible: '', glossary: [],
    research: [], chapters: [], snapshots: [],
  };
}

export function validateProject(p) {
  const errors = [];
  if (!p || typeof p !== 'object') return ['projeto não é um objeto'];
  if (p.contract !== BOOK_CONTRACT) errors.push(`contract deve ser ${BOOK_CONTRACT}`);
  if (!p.id) errors.push('id ausente');
  if (typeof p.title !== 'string') errors.push('title ausente');
  if (!Array.isArray(p.chapters)) errors.push('chapters deve ser lista');
  else for (const c of p.chapters) {
    if (!c.id || typeof c.title !== 'string' || typeof c.markdown !== 'string')
      errors.push(`capítulo inválido: ${c.id || '(sem id)'}`);
  }
  return errors;
}

export const projectHash = p => sha256Hex(JSON.stringify({ ...p, snapshots: undefined }));

export function takeSnapshot(project, reason) {
  const snapshot = {
    id: newId('snap'), createdAt: new Date().toISOString(), reason,
    hash: projectHash(project),
    // capítulo INTEIRO (objetivo, status e campos futuros), cópia profunda:
    // restaurar nunca perde metadado em silêncio
    chapters: project.chapters.map(c => JSON.parse(JSON.stringify(c))),
    bible: project.bible || '',
  };
  project.snapshots = [...(project.snapshots || []), snapshot];
  return snapshot;
}

export function restoreSnapshot(project, snapshotId) {
  const snap = (project.snapshots || []).find(s => s.id === snapshotId);
  if (!snap) throw new Error(`snapshot não encontrado: ${snapshotId}`);
  const current = new Map(project.chapters.map(c => [c.id, c]));
  takeSnapshot(project, `antes de restaurar ${snapshotId}`);
  project.chapters = snap.chapters.map(c => {
    const restored = JSON.parse(JSON.stringify(c));
    // snapshot antigo sem objetivo/status: preserva o atual, nunca apaga
    if (restored.objective === undefined)
      restored.objective = current.get(c.id)?.objective || '';
    if (restored.status === undefined)
      restored.status = current.get(c.id)?.status || 'rascunho';
    return restored;
  });
  project.bible = snap.bible;
  return project;
}

// P1-2 impossível: aplicar esqueleto sobre capítulos com texto exige
// confirmação explícita e sempre guarda snapshot restaurável antes.
export function applyOutline(project, outline, { confirm = false } = {}) {
  if (!Array.isArray(outline) || !outline.length) throw new Error('esqueleto vazio');
  const withText = project.chapters.filter(c => (c.markdown || '').trim());
  if (withText.length && !confirm) {
    throw new Error(
      `esqueleto recusado: ${withText.length} capítulo(s) com texto seriam substituídos. ` +
      'Confirme explicitamente; um snapshot será guardado antes.');
  }
  takeSnapshot(project, 'antes de aplicar esqueleto');
  const previous = new Map(project.chapters.map(c => [c.id, c]));
  project.chapters = outline.map((item, i) => {
    const old = previous.get(item.id);
    return {
      id: item.id || newId('cap'), title: item.title || `Capítulo ${i + 1}`,
      objective: item.objective || '',
      // texto existente do mesmo capítulo é preservado, nunca apagado
      markdown: old ? old.markdown : (item.markdown || ''),
      status: old && old.markdown.trim() ? 'rascunho' : 'esqueleto',
    };
  });
  // capítulos removidos do esqueleto mas com texto sobrevivem no snapshot
  return project;
}

const joinBible = b => !b ? '' : typeof b === 'string' ? b :
  [['Premissa', b.premise], ['Tese/arco', b.thesisOrArc], ['Glossário', b.glossary],
   ['Personagens/conceitos', b.charactersOrConcepts], ['Regras', b.rules],
   ['Continuidade', b.continuity]]
    .filter(([, v]) => v).map(([k, v]) => `## ${k}\n${v}`).join('\n\n');

// Importa mathlab.book/1 (schema da nave-mãe em 6b2d989) sem perder texto:
// seções viram Markdown do capítulo; pesquisa importada entra pendente se
// não estava verificada; campos extras ficam em origin.extra (round-trip).
export function importBook1(v1) {
  if (!v1 || v1.schema !== BOOK_CONTRACT_V1)
    throw new Error(`esperado contrato ${BOOK_CONTRACT_V1}`);
  const meta = v1.meta || {};
  const project = createProject({ title: meta.title || 'Sem título', author: meta.author || '' });
  project.briefing = { kind: meta.type || '', audience: meta.audience || '',
    thesis: (v1.bible || {}).thesisOrArc || '', targetPages: meta.pagesTarget || 0 };
  project.voice = { sample: (v1.voice || {}).sample || '', metrics: {},
    traits: (v1.voice || {}).traits || '', avoid: (v1.voice || {}).avoid || '' };
  project.bible = joinBible(v1.bible);
  project.research = (v1.research || []).map(r => ({
    id: r.id || newId('fonte'),
    label: [r.question, r.source, r.url].filter(Boolean).join(' — ') || r.id || 'fonte',
    status: r.status === 'verificada' ? 'verificada'
      : r.status === 'descartada' ? 'descartada' : 'pendente',
    note: r.notes || '',
  }));
  project.chapters = (v1.chapters || []).map(ch => ({
    id: ch.id || newId('cap'), title: ch.title || 'Capítulo',
    objective: ch.goal || '',
    markdown: (ch.sections || []).map(s =>
      `## ${s.title || 'Seção'}\n\n${s.text || ''}`).join('\n\n'),
    status: (ch.sections || []).some(s => (s.text || '').trim()) ? 'rascunho' : 'esqueleto',
  }));
  project.origin = { contract: BOOK_CONTRACT_V1, importedAt: new Date().toISOString(),
    extra: { layout: v1.layout || null, closing: v1.closing || null,
             batches: (v1.batches || []).length, reviews: (v1.reviews || []).length } };
  const errors = validateProject(project);
  if (errors.length) throw new Error(`importação inválida: ${errors.join('; ')}`);
  return project;
}

export const serializeProject = p => JSON.stringify(p, null, 2);
export function parseProject(json) {
  const p = JSON.parse(json);
  const errors = validateProject(p);
  if (errors.length) throw new Error(`projeto inválido: ${errors.join('; ')}`);
  return p; // campos desconhecidos preservados: nada é descartado aqui
}

// Fase 2 Etapa 1 — projeto novo LIMPO: título, autor e tese do autor;
// glossário, fontes, voz, snapshots e pendências nascem vazios. Nada do
// projeto de exemplo é herdado (achado da homologação de 2026-12-17).
export function createCleanProject({ title = 'Sem título', author = '', thesis = '' } = {}) {
  const project = createProject({ title: title.trim() || 'Sem título', author: author.trim() });
  project.briefing.thesis = thesis.trim();
  project.chapters = [{ id: newId('cap'), title: 'Capítulo 1', objective: '',
    markdown: '', status: 'esqueleto' }];
  return project;
}
