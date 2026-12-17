// Autosave com debounce + flush explícito (P2 Codex, PR #3): trocar de
// projeto dentro da janela do debounce cancelava o save pendente e as
// últimas edições se perdiam silenciosamente. Quem troca de projeto
// chama flush() antes e só troca se ele confirmar a gravação (ou se o
// autor confirmar o descarte). Falha mantém `pending` — nada é dado
// como salvo sem ter sido gravado.
//
// Flushes concorrentes (debounce + troca de projeto) compartilham um
// único loop/promise: nenhum flush retorna true antes da última edição
// estar gravada, e detach nunca solta a pasta no meio da escrita (P2
// Codex no head 3e5b326).
export function createAutosave({ delay = 800, save }) {
  let timer = null, dirty = false, inFlight = null, flushing = null;

  async function runSave() {
    dirty = false;
    let ok;
    try { ok = await save(); } catch { ok = false; }
    if (!ok) dirty = true; // não gravou: continua pendente, nunca some
    return ok;
  }

  async function flushLoop() {
    while (dirty || inFlight) {
      clearTimeout(timer); timer = null;
      if (!inFlight) inFlight = runSave();
      const ok = await inFlight;
      inFlight = null;
      if (!ok) return false;
    }
    return true;
  }

  return {
    get pending() { return dirty || timer !== null || inFlight !== null; },
    schedule() {
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; void this.flush(); }, delay);
    },
    // Marca pendência sem armar o debounce: edição durante a primeira
    // gravação ("Salvar na pasta"), quando ainda não há store para o
    // autosave gravar. Ao ligar a store, schedule() agenda a gravação
    // dessas edições — nada se perde ao recarregar (P2 Codex).
    markPending() { dirty = true; },
    // Grava agora tudo que estiver pendente (inclusive edição feita
    // durante uma gravação em andamento). force: grava mesmo sem
    // pendência (botão "Salvar na pasta"). Retorna true só se gravou.
    // Chamadas concorrentes unem-se ao mesmo loop e só resolvem quando
    // ele termina — nunca antes da última edição gravada.
    flush({ force = false } = {}) {
      clearTimeout(timer); timer = null;
      if (force) dirty = true;
      if (flushing) return flushing;
      if (!dirty && !inFlight) return Promise.resolve(true);
      const p = (async () => {
        try { return await flushLoop(); }
        finally { if (flushing === p) flushing = null; }
      })();
      flushing = p;
      return p;
    },
    // Descarte explícito (autor confirmou, ou a trava foi perdida e
    // gravar é proibido). Nunca chamado silenciosamente numa troca.
    cancel() {
      clearTimeout(timer); timer = null; dirty = false;
    },
  };
}
