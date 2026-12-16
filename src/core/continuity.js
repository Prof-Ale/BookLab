// Livro de continuidade mínimo: pendências visíveis antes de fechar capítulo.
export function continuityReport(project) {
  const pendingVerify = [], glossaryMissing = [];
  for (const c of project.chapters) {
    const hits = (c.markdown.match(/\[VERIFICAR\]/g) || []).length;
    if (hits) pendingVerify.push({ chapterId: c.id, title: c.title, count: hits });
  }
  const fullText = project.chapters.map(c => c.markdown).join('\n');
  for (const g of project.glossary || []) {
    if (g.locked && !fullText.includes(g.term)) glossaryMissing.push(g.term);
  }
  return { pendingVerify,
    pendingResearch: (project.research || []).filter(r => r.status === 'pendente')
      .map(r => r.label),
    glossaryMissing,
    chaptersWithoutText: project.chapters.filter(c => !c.markdown.trim())
      .map(c => c.title) };
}
