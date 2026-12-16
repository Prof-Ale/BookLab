// Adaptador de sistema de arquivos (Node/Tauri futuro): a pasta do projeto
// é a fonte da verdade. Escrita atômica é responsabilidade do ProjectStore
// (temporário + rename no mesmo diretório).
import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export class FsAdapter {
  constructor(rootDir) { this.root = rootDir; }
  #full = p => join(this.root, p);
  async read(path) { return readFile(this.#full(path), 'utf8'); }
  async write(path, text) {
    await mkdir(dirname(this.#full(path)), { recursive: true });
    await writeFile(this.#full(path), text, 'utf8');
  }
  async rename(from, to) { await rename(this.#full(from), this.#full(to)); }
  async remove(path) { await rm(this.#full(path), { force: true }); }
}
