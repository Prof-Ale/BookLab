// Interface local mínima do MVP. Estado em memória + importar/exportar
// arquivo: a fonte da verdade é a pasta do projeto (ver docs/MVP.md).
import { parseProject, importBook1, serializeProject, takeSnapshot,
  restoreSnapshot, createCleanProject } from '../src/core/project.js';
import { ProjectStore, LockError, LOCK_HEARTBEAT_MS } from '../src/core/store.js';
import { FsAccessAdapter, fsAccessSupported }
  from '../src/browser/fs-access-adapter.js';
import { compileBatch, applyBatchResponse } from '../src/core/batches.js';
import { exportSectionForReview } from '../src/core/scriptalab.js';
import { exportMarkdown, exportHtmlPrint } from '../src/core/export.js';
import { continuityReport } from '../src/core/continuity.js';
import { createAutosave } from '../src/browser/autosave.js';
import { createOperationGuard } from '../src/browser/operation-guard.js';
import { restorePreviousStore as restorePrevious } from '../src/browser/previous-store.js';

const $ = id => document.getElementById(id);
let project = createCleanProject(), currentId = project.chapters[0].id, lastBatch = null;
let store = null, heartbeatTimer = null, lockWaitToken = 0;
// Token de operação: ação de projeto nova cancela abertura/salvamento
// assíncrono anterior; resultado tardio não toca na tela (P2 Codex).
const ops = createOperationGuard();
const owner = `booklab-${Math.random().toString(36).slice(2, 8)}`;
const status = msg => { $('status').textContent = msg; };
const chapter = () => project.chapters.find(c => c.id === currentId);
const download = (name, text, type = 'text/plain') => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
};

function render() {
  $('titulo-livro').textContent = project.title;
  $('capitulos').innerHTML = '';
  for (const c of project.chapters) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = c.title;
    b.setAttribute('aria-current', String(c.id === currentId));
    b.onclick = () => { saveEditor(); currentId = c.id; render(); };
    li.append(b); $('capitulos').append(li);
  }
  $('editor').value = chapter()?.markdown || '';
  $('snapshots').innerHTML = '';
  for (const s of [...(project.snapshots || [])].reverse()) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `Restaurar: ${s.reason} (${s.hash.slice(0, 8)})`;
    b.onclick = () => { restoreSnapshot(project, s.id);
      currentId = project.chapters[0]?.id; render(); scheduleSave(); status('Snapshot restaurado.'); };
    li.append(b); $('snapshots').append(li);
  }
  const r = continuityReport(project);
  $('pendencias').textContent = [
    ...r.pendingVerify.map(v => `[VERIFICAR] ×${v.count} em “${v.title}”`),
    ...r.pendingResearch.map(f => `Fonte pendente: ${f}`),
    ...r.chaptersWithoutText.map(t => `Capítulo sem texto: ${t}`),
  ].join(' · ') || 'Nenhuma pendência.';
}
const saveEditor = () => { if (chapter()) chapter().markdown = $('editor').value; };
async function hangarSave(initial = false, target = store) {
  if (!target) return false;
  saveEditor();
  try {
    status('Salvando na pasta…');
    const hash = initial ? await target.saveInitial(project) : await target.save(project);
    status(`Salvo na pasta às ${new Date().toLocaleTimeString('pt-BR')} (hash ${hash.slice(0, 8)}).`);
    return true;
  } catch (err) { status(`NÃO SALVOU: ${err.message}`); return false; }
}
const autosave = createAutosave({ delay: 800, save: () => hangarSave() });
const scheduleSave = () => {
  if (store) autosave.schedule();
  // Edição sem store ligada (primeira gravação em andamento, abertura
  // de pasta falhou, trava perdida, projeto importado/novo ainda sem
  // pasta): marca pendência — trocar de projeto pede confirmação de
  // descarte e, ao religar uma store, a gravação é agendada. Edição
  // nunca fica invisível para o autosave (família P2 Codex, PR #3).
  else autosave.markPending();
};
// P2 (Codex, PR #3): trocar de projeto dentro do debounce cancelava o
// autosave pendente e as últimas edições se perdiam. Antes de qualquer
// troca, flush aguardando a gravação; se falhar, o projeto fica na tela
// e só troca com confirmação explícita de descarte do autor.
async function flushBeforeSwitch() {
  saveEditor();
  if (!autosave.pending) return true;
  if (!store) { // perdeu a trava: edição pendente sem pasta para gravar
    const discard = window.confirm(
      'Há edições não salvas (a trava foi perdida e o autosave está ' +
      'desligado).\n\nTrocar de projeto mesmo assim, descartando ' +
      'essas edições? Cancelar mantém o projeto atual na tela.');
    if (discard) autosave.cancel();
    return discard;
  }
  status('Salvando as últimas edições antes de trocar de projeto…');
  if (await autosave.flush()) return true;
  const discard = window.confirm(
    'NÃO SALVOU as últimas edições na pasta atual (veja a mensagem de ' +
    'erro).\n\nTrocar de projeto mesmo assim, descartando essas ' +
    'edições? Cancelar mantém o projeto atual na tela.');
  if (discard) autosave.cancel();
  return discard;
}
// Heartbeat: enquanto a aba vive, a trava é renovada; aba fechada para de
// renovar e a trava vira órfã assumível com confirmação (nunca tranca o autor).
const startHeartbeat = () => {
  clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    const current = store; if (!current) return;
    current.heartbeatLock(current.lockOwner || owner).catch(err => {
      // Perdeu a trava (aba suspensa, outra assumiu): autosave e heartbeat
      // desligam na hora — nenhuma gravação sem ser dona (P2 Codex).
      if (err instanceof LockError) {
        detachStore(current, { keepPending: true });
        status(`ATENÇÃO: ${err.message} Autosave desligado; ` +
          'reabra a pasta para voltar a editar com segurança.');
      } else status(`ATENÇÃO: ${err.message}`);
    });
  }, LOCK_HEARTBEAT_MS);
};
const detachStore = (target = store, { keepPending = false } = {}) => {
  // Desligar uma candidata tardia (operação cancelada) não pode matar
  // heartbeat/contagem da store que venceu a corrida (irmão P2, PR #3).
  const isCurrentStore = !target || target === store;
  if (isCurrentStore) {
    lockWaitToken++; // cancela contagem regressiva/rechecagem pendente
    clearInterval(heartbeatTimer); heartbeatTimer = null;
    // keepPending: perdeu a trava — a edição continua marcada como não
    // salva para a próxima troca pedir confirmação, nunca some calada.
    if (!keepPending) autosave.cancel();
  }
  if (store === target) store = null;
  // Retorna a liberação para quem precisa aguardá-la (reabrir a mesma
  // pasta: a candidata só adquire depois que a anterior soltou).
  return target?.releaseLock(target.lockOwner || owner).catch(() => {});
};
// Restaura a store anterior após abertura que falhou/cancelou/foi
// superada com ela já desligada (reabertura da mesma pasta): readquire
// a trava, religa heartbeat/autosave e agenda pendências — o projeto
// da tela nunca fica sem autosave em silêncio, e a restauração nunca
// rouba a store nem se religa ao projeto de uma ação vencedora
// (P2 Codex, PR #3; lógica em src/browser/previous-store.js).
async function restorePreviousStore(previous, previousOwner, expectedProject = null) {
  const { restored } = await restorePrevious({
    previous, previousOwner, expectedProject,
    getStore: () => store, setStore: s => { store = s; },
    getProject: () => project,
    onRestored: () => {
      startHeartbeat();
      if (autosave.pending) autosave.schedule();
    },
  });
  return restored;
}
// Adquire a trava; trava órfã só é assumida com clique explícito do autor.
// Polimento: trava ainda "viva" (reabertura rápida, <35s) mostra contagem
// regressiva e recheca sozinha com o mesmo handle, sem novo seletor de
// pasta. Se o heartbeat renovar (outra aba viva de verdade), desiste após
// ~40s com a mensagem original. Trocar de projeto/fechar cancela a espera.
async function acquireWithTakeover(candidate, candidateOwner = owner,
  { ownLockOwner = null, isCurrent = () => true } = {}) {
  const token = ++lockWaitToken;
  const deadline = Date.now() + 40_000;
  for (;;) {
    try { return await candidate.acquireLock(candidateOwner); }
    catch (err) {
      if (!(err instanceof LockError)) throw err;
      // Trava viva é da própria store anterior (reabrir a mesma pasta):
      // não é outra sessão nem espera contagem — quem chamou desliga a
      // anterior e tenta de novo (P2 Codex, PR #3).
      if (ownLockOwner && err.lock?.owner === ownLockOwner) {
        err.ownLock = true; throw err;
      }
      if (!err.stale && err.retryAfterMs > 0 && Date.now() < deadline) {
        let remaining = err.retryAfterMs;
        while (remaining > 0) {
          if (token !== lockWaitToken || !isCurrent())
            throw new Error('espera pela trava cancelada (troca de projeto).');
          status(`Sessão anterior ainda encerrando: a trava libera em ` +
            `${Math.ceil(remaining / 1000)}s — aguardando e rechecando ` +
            'automaticamente, sem precisar escolher a pasta de novo…');
          const step = Math.min(1000, remaining);
          await new Promise(r => setTimeout(r, step));
          remaining -= step;
        }
        continue; // recheca: órfã -> confirmação; viva -> nova contagem
      }
      if (!err.stale) throw err;
      const ok = window.confirm(
        `A sessão anterior (${err.lock?.owner || 'desconhecida'}) parece ` +
        'encerrada e deixou a trava do projeto.\n\n' +
        'Assumir o projeto nesta aba? A troca fica registrada na trava. ' +
        'Se outra aba estiver aberta editando, cancele e feche lá primeiro.');
      if (!ok) throw new Error('trava órfã não assumida (cancelado pelo autor).');
      const r = await candidate.acquireLock(candidateOwner, { confirmTakeover: true });
      status(`Trava órfã assumida de ${r.takeover.from}; troca registrada.`);
      return r;
    }
  }
}

$('editor').addEventListener('input', () => { saveEditor(); scheduleSave(); });
$('snapshot').onclick = () => { saveEditor();
  takeSnapshot(project, 'manual'); render(); scheduleSave(); status('Snapshot guardado com hash.'); };
$('compilar').onclick = () => { saveEditor();
  lastBatch = compileBatch(project, { chapterId: currentId,
    objective: chapter().objective || `escrever/revisar “${chapter().title}”` });
  $('lote').value = lastBatch.prompt;
  status(`Lote ${lastBatch.id} compilado. Copie para a LLM e cole a resposta aqui.`); };
$('aplicar').onclick = () => {
  if (!lastBatch) return status('Compile um lote antes de aplicar resposta.');
  try { applyBatchResponse(project, lastBatch, $('lote').value); render(); scheduleSave();
    status('Resposta validada e aplicada; snapshot anterior guardado.'); }
  catch (err) { status(`Resposta rejeitada: ${err.message}`); } };
$('scriptalab').onclick = () => { saveEditor();
  download(`scriptalab-${currentId}.json`,
    JSON.stringify(exportSectionForReview(project, currentId), null, 2),
    'application/json');
  status('Seção exportada para revisão no ScriptaLab (contrato de arquivo).'); };
$('exportar-json').onclick = () => { saveEditor();
  download('book.json', serializeProject(project), 'application/json'); };
$('exportar-md').onclick = () => { saveEditor();
  download('livro.md', exportMarkdown(project), 'text/markdown'); };
$('exportar-html').onclick = () => { saveEditor();
  download('livro.html', exportHtmlPrint(project), 'text/html'); };
$('importar').addEventListener('change', async ev => {
  const file = ev.target.files[0]; if (!file) return;
  const token = ops.begin();
  try {
    const data = JSON.parse(await file.text());
    if (!ops.isCurrent(token)) return; // outra ação venceu a corrida
    const imported = data.schema === 'mathlab.book/1' ? importBook1(data)
      : parseProject(JSON.stringify(data));
    // P1 (Codex, PR #3): importar troca o projeto da tela — a pasta
    // anterior precisa desligar ANTES, senão o autosave gravaria o
    // projeto importado sobre ela. Só desliga após parse válido e
    // após o flush das últimas edições (P2 do debounce).
    if (!await flushBeforeSwitch()) {
      if (!ops.isCurrent(token)) return;
      status('Importação cancelada: o projeto atual continua na tela ' +
        'para você salvar as últimas edições.'); return;
    }
    // Reconferir o token após o flush (P2 Codex, PR #3): se outra ação
    // começou durante a gravação, esta importação está velha e NÃO
    // troca o projeto — a ação nova é dona da tela.
    if (!ops.isCurrent(token)) return;
    detachStore();
    project = imported;
    currentId = project.chapters[0]?.id; lastBatch = null; render();
    status(`Projeto importado: ${project.title}. Autosave desligado: ` +
      'ele ainda não está salvo em pasta — use "Salvar na pasta".');
  } catch (err) { if (ops.isCurrent(token)) status(`Importação recusada: ${err.message}`); }
});

$('novo-projeto').onclick = async () => {
  const token = ops.begin();
  if (!await flushBeforeSwitch()) {
    if (!ops.isCurrent(token)) return;
    status('Projeto atual mantido: salve as últimas edições antes de criar outro.'); return;
  }
  if (!ops.isCurrent(token)) return;
  project = createCleanProject({ title: $('novo-titulo').value,
    author: $('novo-autor').value, thesis: $('nova-tese').value });
  currentId = project.chapters[0].id; lastBatch = null; detachStore(); render();
  status(`Projeto limpo criado: ${project.title}. Sem metadados do exemplo. Salve na pasta para guardar.`);
};
$('exemplo').onclick = () => { const token = ops.begin();
  return fetch('../examples/projeto-exemplo/book.json')
  .then(r => r.text()).then(async text => {
    if (!ops.isCurrent(token)) return;
    const exemplo = parseProject(text);
    if (!await flushBeforeSwitch()) {
      if (!ops.isCurrent(token)) return;
      status('Projeto atual mantido: salve as últimas edições antes de carregar o exemplo.'); return;
    }
    if (!ops.isCurrent(token)) return;
    project = exemplo; currentId = project.chapters[0].id;
    lastBatch = null; detachStore(); render();
    status('Exemplo fictício carregado (não é o seu livro).');
  }).catch(err => { if (ops.isCurrent(token)) status(`Erro ao carregar exemplo: ${err.message}`); }); };
const pickFolder = async () => {
  if (!fsAccessSupported()) {
    status('Este navegador não abre pastas (File System Access). Use Chrome/Edge, ou o fallback importar/exportar JSON.');
    return null;
  }
  return window.showDirectoryPicker();
};
$('abrir-pasta').onclick = async () => {
  const token = ops.begin();
  // Dono único por candidata: liberação tardia de uma abertura cancelada
  // nunca derruba a trava da sessão que venceu a corrida.
  const candidateOwner = `${owner}-${token}`;
  let candidate = null, candidateAcquired = false;
  let previous = null, previousOwner = null, previousDetached = false;
  let projectBefore = null;
  // Toda saída após desligar a anterior (falha, cancelamento ou
  // operação superada por outra ação) restaura a store dela — ou
  // confirma que a vencedora assumiu — antes de retornar. Retornar
  // sem restaurar deixava o projeto sem autosave em silêncio quando
  // a ação nova também falhava (P2 Codex, PR #3).
  const restoreDetached = async () => {
    if (!previousDetached || !previous) return true;
    const restored = await restorePreviousStore(previous, previousOwner, projectBefore);
    if (restored) previousDetached = false;
    return restored;
  };
  try {
    const dir = await pickFolder(); if (!dir) return;
    if (!ops.isCurrent(token)) return;
    candidate = new ProjectStore(new FsAccessAdapter(dir));
    if (!await flushBeforeSwitch()) {
      if (ops.isCurrent(token)) status('Abertura cancelada: o projeto atual continua na tela ' +
        'para você salvar as últimas edições.'); return;
    }
    if (!ops.isCurrent(token)) return;
    // Transacional (P2 Codex, PR #3): a store anterior CONTINUA ligada
    // (heartbeat + autosave) até a candidata estar adquirida e carregada.
    // Se a abertura falhar, o projeto da tela segue com autosave — nunca
    // fica órfão em silêncio. Só reabrir a MESMA pasta desliga a anterior
    // antes (a trava viva é dela), e falha depois disso a restaura.
    previous = store; previousOwner = previous?.lockOwner || owner;
    saveEditor();
    projectBefore = project;
    const stateBefore = serializeProject(project);
    const acquireOpts = { ownLockOwner: previous ? previousOwner : null,
      isCurrent: () => ops.isCurrent(token) };
    try { await acquireWithTakeover(candidate, candidateOwner, acquireOpts); }
    catch (err) {
      if (!err.ownLock || !previous || !ops.isCurrent(token)) throw err;
      previousDetached = true;
      await detachStore(previous);
      if (!ops.isCurrent(token)) { await restoreDetached(); return; }
      await acquireWithTakeover(candidate, candidateOwner,
        { isCurrent: () => ops.isCurrent(token) });
    }
    candidateAcquired = true;
    if (!ops.isCurrent(token)) {
      await candidate.releaseLock(candidateOwner); candidateAcquired = false;
      await restoreDetached(); return;
    }
    const loaded = await candidate.load();
    if (!ops.isCurrent(token)) {
      await candidate.releaseLock(candidateOwner); candidateAcquired = false;
      await restoreDetached(); return;
    }
    // Mudança feita enquanto a pasta abria (edição, snapshot, lote)
    // pertence ao projeto anterior: com a store anterior ainda ligada,
    // grava nela; só pede descarte se não der para gravar. Nunca some
    // calada ao trocar a tela (família P2 Codex, PR #3).
    saveEditor();
    let changed = project !== projectBefore ||
      serializeProject(project) !== stateBefore;
    if (changed && previous && !previousDetached && store === previous)
      changed = !await autosave.flush();
    if (!ops.isCurrent(token)) {
      await candidate.releaseLock(candidateOwner); candidateAcquired = false;
      await restoreDetached(); return;
    }
    if (changed && !window.confirm(
      'Você alterou o projeto anterior enquanto a pasta abria e essas ' +
      'alterações não foram salvas.\n\n' +
      'Abrir a pasta mesmo assim, descartando essas alterações? ' +
      'Cancelar mantém o projeto anterior na tela, com o autosave dele.')) {
      await candidate.releaseLock(candidateOwner); candidateAcquired = false;
      const restored = await restoreDetached();
      status(restored
        ? 'Abertura cancelada: projeto anterior mantido na tela, ' +
          'autosave ligado — as alterações pendentes serão gravadas.'
        : 'Abertura cancelada: projeto anterior mantido na tela, mas ' +
          'NÃO foi possível religar o autosave dele — reabra a pasta ' +
          'dele para salvar as alterações pendentes.');
      return;
    }
    if (changed) autosave.cancel(); // descarte confirmado pelo autor
    // Desliga quem estiver ligada (anterior, ou anterior restaurada por
    // uma operação superada) antes de a candidata assumir — nenhuma
    // trava/heartbeat fica órfã atrás da troca.
    if (store && store !== candidate) detachStore(store);
    project = loaded; store = candidate; startHeartbeat();
    currentId = project.chapters[0]?.id; lastBatch = null; render();
    status(`Pasta aberta: ${project.title}. Autosave ligado, trava de escritor ativa.`);
  } catch (err) {
    if (candidateAcquired && candidate)
      await candidate.releaseLock(candidateOwner).catch(() => {});
    // Falha com a anterior já desligada (mesma pasta): restaura store,
    // heartbeat e pendências mesmo se esta operação foi superada —
    // nada fica sem autosave em silêncio (P2 Codex, PR #3).
    const restored = await restoreDetached();
    if (!ops.isCurrent(token)) return;
    let aviso = '';
    if (previousDetached && previous)
      aviso = ' ATENÇÃO: projeto anterior mantido na tela, mas NÃO foi ' +
        'possível religar o autosave dele — reabra a pasta dele ' +
        'para salvar as alterações pendentes.';
    else if (restored && previous)
      aviso = ' Projeto anterior mantido na tela, autosave ligado.';
    else if (!store)
      aviso = ' ATENÇÃO: o projeto da tela está SEM autosave — ' +
        'abra ou salve numa pasta para guardar as alterações.';
    status(`Não abriu a pasta: ${err.message}${aviso}`);
  }
};
$('salvar-pasta').onclick = async () => {
  const token = ops.begin();
  try {
    if (!store) {
      const dir = await pickFolder(); if (!dir) return;
      if (!ops.isCurrent(token)) return;
      // candidata só vira store ativa após a primeira gravação aceita:
      // se saveInitial recusar (book.json existente), nada fica ligado
      // a esta pasta — sem trava, sem heartbeat, sem autosave (P1 Codex).
      const candidate = new ProjectStore(new FsAccessAdapter(dir));
      const candidateOwner = `${owner}-${token}`;
      try {
        await acquireWithTakeover(candidate, candidateOwner,
          { isCurrent: () => ops.isCurrent(token) });
        if (!ops.isCurrent(token)) { await candidate.releaseLock(candidateOwner); return; }
        const saved = await hangarSave(true, candidate);
        if (!ops.isCurrent(token)) { detachStore(candidate); return; }
        if (saved) {
          // Uma store pode ter sido religada durante a gravação
          // (restauração de operação superada): desliga antes de a
          // candidata assumir, sem deixar trava/heartbeat órfãos.
          if (store && store !== candidate) detachStore(store);
          store = candidate; startHeartbeat();
          // Edições feitas durante a primeira gravação ficaram marcadas
          // como pendentes: agenda a gravação delas agora (P2 Codex).
          if (autosave.pending) autosave.schedule();
        } else detachStore(candidate);
      } catch (err) { detachStore(candidate); throw err; }
    } else await autosave.flush({ force: true });
  } catch (err) {
    if (ops.isCurrent(token)) status(`NÃO SALVOU: ${err.message}`);
  }
};
// Liberação ao fechar (best-effort): se não der tempo, o heartbeat para e
// a trava vira órfã assumível com confirmação na próxima abertura.
const releaseOnClose = () => {
  lockWaitToken++;
  // Best-effort: tenta gravar o pendente antes de soltar a trava. O
  // navegador pode encerrar antes — limite declarado; a trava órfã
  // continua assumível com confirmação na próxima abertura.
  if (store && autosave.pending)
    void autosave.flush().finally(() => store?.releaseLock(store.lockOwner || owner).catch(() => {}));
  else store?.releaseLock(store.lockOwner || owner).catch(() => {});
};
window.addEventListener('pagehide', releaseOnClose);
window.addEventListener('beforeunload', releaseOnClose);
render();
