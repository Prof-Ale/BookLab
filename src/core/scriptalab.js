// Adaptador ScriptaLab por contrato de arquivo. O motor do ScriptaLab NÃO
// é copiado aqui (procedência/licença não verificadas para embutir): o
// BookLab exporta a seção, o autor revisa no ScriptaLab e importa as
// propostas aprovadas item a item, com trava de hash de preservação.
import { SCRIPTALAB_SOURCE_CONTRACT, SCRIPTALAB_REVIEW_CONTRACT } from './contract.js';
import { sha256Hex } from './hash.js';
import { takeSnapshot } from './project.js';

export class ReviewError extends Error {}

export function exportSectionForReview(project, chapterId) {
  const chapter = project.chapters.find(c => c.id === chapterId);
  if (!chapter) throw new ReviewError(`capítulo não encontrado: ${chapterId}`);
  return {
    contract: SCRIPTALAB_SOURCE_CONTRACT, projectId: project.id,
    chapterId, title: chapter.title, text: chapter.markdown,
    baseHash: sha256Hex(chapter.markdown),
    glossary: (project.glossary || []).filter(g => g.locked).map(g => g.term),
    exportedAt: new Date().toISOString(),
  };
}

// review: {contract: scriptalab.review/1, chapterId, baseHash,
//          proposals: [{id, find, replace, reason}]}
// Só propostas com id em approvedIds entram; hash divergente = texto mudou
// desde a exportação, importação recusada (nunca aplicar sobre texto novo).
export function importApprovedReview(project, review, approvedIds = []) {
  if (!review || review.contract !== SCRIPTALAB_REVIEW_CONTRACT)
    throw new ReviewError(`esperado contrato ${SCRIPTALAB_REVIEW_CONTRACT}`);
  const chapter = project.chapters.find(c => c.id === review.chapterId);
  if (!chapter) throw new ReviewError(`capítulo não encontrado: ${review.chapterId}`);
  if (sha256Hex(chapter.markdown) !== review.baseHash)
    throw new ReviewError('o capítulo mudou desde a exportação para revisão; ' +
      'reexporte antes de importar propostas (trava de preservação).');
  const approved = new Set(approvedIds);
  const toApply = (review.proposals || []).filter(p => approved.has(p.id));
  takeSnapshot(project, `antes de importar revisão ScriptaLab (${toApply.length} item(ns))`);
  const applied = [], skipped = [];
  for (const p of toApply) {
    if (!p.find || !chapter.markdown.includes(p.find)) { skipped.push(p.id); continue; }
    chapter.markdown = chapter.markdown.replace(p.find, p.replace ?? '');
    applied.push(p.id);
  }
  return { applied, skipped,
    notApproved: (review.proposals || []).filter(p => !approved.has(p.id)).map(p => p.id) };
}
