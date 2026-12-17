// Servidor local mínimo para a interface (sem dependências).
// Uso: npm run serve  →  http://127.0.0.1:4317/app/
// Segurança: escuta SÓ em loopback e serve apenas app/, src/ e examples/.
// Dotfiles (.git etc.), traversal e qualquer outro caminho: 404.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED_PREFIXES = ['app/', 'src/', 'examples/'];
const types = { '.html': 'text/html', '.js': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.md': 'text/plain' };

// Resolve a URL para um arquivo dentro da allowlist, ou null se proibido.
export function resolveRequestPath(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(String(urlPath || '/').split('?')[0]); }
  catch { return null; }
  const clean = decoded.replace(/\\/g, '/').replace(/^\/+/, '');
  const rel = clean === '' ? 'app/index.html'
    : clean.endsWith('/') ? `${clean}index.html` : clean;
  const segments = rel.split('/');
  if (segments.some(s => s === '' || s === '.' || s === '..' || s.startsWith('.')))
    return null; // traversal e dotfiles (.git, .env...) nunca são servidos
  if (!ALLOWED_PREFIXES.some(p => rel.startsWith(p))) return null;
  const file = resolve(join(root, rel));
  if (!file.startsWith(resolve(root) + sep)) return null;
  return file;
}

export function createBookLabServer() {
  return createServer(async (req, res) => {
    const file = resolveRequestPath(req.url);
    if (!file) { res.writeHead(404); res.end('não encontrado'); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)] || 'text/plain' });
      res.end(body);
    } catch { res.writeHead(404); res.end('não encontrado'); }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createBookLabServer().listen(4317, '127.0.0.1',
    () => console.log('BookLab em http://127.0.0.1:4317/app/ (só nesta máquina)'));
}
