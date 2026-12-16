// Exportações do MVP: Markdown (Pandoc) e HTML imprimível autocontido.
// Escape sempre; YAML com aspas seguras (título com quebra de linha não quebra).
export const escapeHtml = s => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');
const yamlString = s => JSON.stringify(String(s ?? '').replace(/\s*\n\s*/g, ' '));

export function exportMarkdown(project) {
  const head = ['---', `title: ${yamlString(project.title)}`,
    project.author ? `author: ${yamlString(project.author)}` : '',
    'lang: pt-BR', '---', ''].filter(Boolean).join('\n');
  const body = project.chapters.map(c =>
    `# ${c.title}\n\n${c.markdown.trim()}`).join('\n\n');
  const refs = (project.research || []).filter(r => r.status !== 'descartada');
  const tail = refs.length
    ? `\n\n# Referências\n\n${refs.map(r =>
        `- ${r.label}${r.status === 'pendente' ? ' [VERIFICAR]' : ''}`).join('\n')}` : '';
  return `${head}\n${body}${tail}\n`;
}

// Markdown mínimo e seguro: títulos, negrito, itálico, listas, citação, parágrafos.
export function markdownToHtml(md) {
  const inline = s => escapeHtml(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return String(md || '').split(/\n{2,}/).map(block => {
    const lines = block.split('\n');
    if (/^#{1,3} /.test(lines[0])) {
      const level = lines[0].match(/^#+/)[0].length;
      return `<h${level + 1}>${inline(lines[0].replace(/^#+\s*/, ''))}</h${level + 1}>` +
        (lines.length > 1 ? `<p>${inline(lines.slice(1).join(' '))}</p>` : '');
    }
    if (lines.every(l => /^[-*] /.test(l)))
      return `<ul>${lines.map(l => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
    if (lines.every(l => /^> /.test(l)))
      return `<blockquote>${inline(lines.map(l => l.slice(2)).join(' '))}</blockquote>`;
    return `<p>${inline(lines.join(' '))}</p>`;
  }).join('\n');
}

const PAPER = { a4: 'A4', a5: 'A5', '16x23': '16cm 23cm' };
export function exportHtmlPrint(project, { paper = '16x23' } = {}) {
  const size = PAPER[paper] || PAPER['16x23'];
  const toc = project.chapters.map((c, i) =>
    `<li><a href="#cap-${i + 1}">${escapeHtml(c.title)}</a></li>`).join('');
  const chapters = project.chapters.map((c, i) =>
    `<section class="capitulo" id="cap-${i + 1}"><h1>${escapeHtml(c.title)}</h1>` +
    `${markdownToHtml(c.markdown)}</section>`).join('\n');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">` +
    `<title>${escapeHtml(project.title)}</title><style>` +
    `@page{size:${size};margin:2cm}body{font-family:Georgia,serif;line-height:1.6}` +
    `.capa{text-align:center;margin-top:35%}.capitulo{page-break-before:always}` +
    `h1{font-size:1.6em}</style></head><body>` +
    `<div class="capa"><h1>${escapeHtml(project.title)}</h1>` +
    (project.author ? `<p>${escapeHtml(project.author)}</p>` : '') + `</div>` +
    `<nav><h1>Sumário</h1><ol>${toc}</ol></nav>${chapters}</body></html>`;
}
