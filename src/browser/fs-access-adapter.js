// Adaptador File System Access (Chrome/Edge) para o ProjectStore:
// a pasta do projeto no disco do autor (ex.: Google Drive) vira o hangar.
// Limites honestos: createExclusive é checar-e-criar sobre o handle (não é
// atômico entre máquinas; via Drive a trava vale após sincronizar, e o
// conflito por hash é a segunda defesa). rename usa FileSystemFileHandle
// .move() quando existe; sem move(), copia e remove (não atômico).
export class FsAccessAdapter {
  constructor(dirHandle) { this.dir = dirHandle; }
  async #handle(path, create = false) {
    return this.dir.getFileHandle(path, { create });
  }
  async read(path) {
    const file = await (await this.#handle(path)).getFile();
    return file.text();
  }
  async write(path, text) {
    const writable = await (await this.#handle(path, true)).createWritable();
    await writable.write(text);
    await writable.close();
  }
  async createExclusive(path, text) {
    try { await this.#handle(path); return false; }
    catch { /* não existe: cria abaixo */ }
    await this.write(path, text);
    return true;
  }
  async rename(from, to) {
    const handle = await this.#handle(from);
    if (typeof handle.move === 'function') { await handle.move(to); return; }
    await this.write(to, await this.read(from));
    await this.remove(from);
  }
  async remove(path) { await this.dir.removeEntry(path).catch(() => {}); }
}
export const fsAccessSupported = () =>
  typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
