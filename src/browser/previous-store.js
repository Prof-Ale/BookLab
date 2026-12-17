// Restauração da store anterior após abertura de pasta que falhou ou foi
// superada por outra ação (P2 Codex, PR #3): reabrir a MESMA pasta desliga
// a store anterior antes de a candidata adquirir a trava; se a operação
// for superada durante essa liberação, ela não pode simplesmente retornar
// e deixar o projeto da tela sem autosave em silêncio.
//
// Regras:
// - vencedora já assumiu uma store: não rouba nem desliga nada dela;
// - vencedora já trocou o projeto da tela: não religa a pasta antiga ao
//   projeto novo (o autosave gravaria o projeto novo sobre a pasta antiga);
// - projeto da tela é o mesmo e nenhuma store está ligada: readquire a
//   trava da anterior (órfã em nome da própria sessão pode ser reassumida)
//   e religa via onRestored (heartbeat + pendências);
// - corrida durante a readquisição: se a vencedora assumir no meio,
//   solta a trava readquirida e não toca na store dela.
import { LockError } from '../core/store.js';

export async function restorePreviousStore({
  previous, previousOwner, getStore, setStore, getProject,
  expectedProject = null, onRestored = null,
}) {
  if (!previous) return { restored: true, reason: 'sem-anterior' };
  if (getStore() === previous) return { restored: true, reason: 'ja-ligada' };
  if (getStore()) return { restored: true, reason: 'vencedora-assumiu' };
  if (expectedProject && getProject() !== expectedProject)
    return { restored: true, reason: 'vencedora-trocou-projeto' };
  try { await previous.acquireLock(previousOwner); }
  catch (err) {
    // Trava órfã ainda em nome da sessão anterior: reassumir é seguro.
    if (!(err instanceof LockError) || !err.stale ||
        err.lock?.owner !== previousOwner)
      return { restored: false, reason: 'trava-nao-readquirida' };
    try { await previous.acquireLock(previousOwner, { confirmTakeover: true }); }
    catch { return { restored: false, reason: 'trava-nao-readquirida' }; }
  }
  // A vencedora pode ter assumido enquanto a trava era readquirida.
  if ((getStore() && getStore() !== previous) ||
      (expectedProject && getProject() !== expectedProject)) {
    await previous.releaseLock(previousOwner).catch(() => {});
    return { restored: true, reason: 'vencedora-assumiu' };
  }
  setStore(previous);
  onRestored?.();
  return { restored: true, reason: 'religada' };
}
