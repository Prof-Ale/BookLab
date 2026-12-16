// Servidor local mínimo para a interface (sem dependências).
// Uso: npm run serve  →  http://localhost:4317/app/
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const root = new URL('..', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.md': 'text/plain' };
createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(req.url.split('?')[0]))
    .replace(/^(\.\.[/\\])+/, '');
  try {
    const file = join(root, path.endsWith('/') ? `${path}index.html` : path);
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'text/plain' });
    res.end(body);
  } catch { res.writeHead(404); res.end('não encontrado'); }
}).listen(4317, () => console.log('BookLab em http://localhost:4317/app/'));
