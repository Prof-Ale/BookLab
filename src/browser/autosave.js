// Autosave com debounce + flush explícito (P2 Codex, PR #3): trocar de
// projeto dentro da janela do debounce cancelava o save pendente e as
// últimas edições se perdiam silenciosamente. Quem troca de projeto
// chama flush() antes e só troca se ele confirmar a gravação (ou se o
// autor confirmar o descarte). Falha mantém `pending` — nada é dado
// como salvo sem ter sido gravado.
export function createAutosave({ delay = 800, save }) {
  let timer = null, dirty = false, inFlight = null;

  async function runSave() {
    dirty = false;
    let ok;
    try { ok = await save(); } catch { ok = false; }
    if (!ok) dirty = true; // não gravou: continua pendente, nunca some
    return ok;
  }

  return {
    get pending() { return dirty || timer !== null || inFlight !== null; },
    schedule() {
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; void this.flush(); }, delay);
    },
    // Grava agora tudo que estiver pendente (inclusive edição feita
    // durante uma gravação em andamento). force: grava mesmo sem
    // pendência (botão "Salvar na pasta"). Retorna true só se gravou.
    async flush({ force = false } = {}) {
      clearTimeout(timer); timer = null;
      if (force) dirty = true;
      while (dirty || inFlight) {
        clearTimeout(timer); timer = null;
        if (!inFlight) inFlight = runSave();
        const ok = await inFlight;
        inFlight = null;
        if (!ok) return false;
      }
      return true;
    },
    // Descarte explícito (autor confirmou, ou a trava foi perdida e
    // gravar é proibido). Nunca chamado silenciosamente numa troca.
    cancel() {
      clearTimeout(timer); timer = null; dirty = false;
    },
  };
}
