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

const $ = id => document.getElementById(id);
let project = createCleanProject(), currentId = project.chapters[0].id, lastBatch = null;
let store = null, heartbeatTimer = null, lockWaitToken = 0;
// Token de operação: ação de projeto nova cancela abertura/salvamento
// assíncrono anterior; resultado tardio não toca na tela (P2 Codex).
const ops = createOperationGuard();
let candidateSaving = false; // primeira gravação em andamento (store null)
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
  // Edição durante a primeira gravação: marca pendência para gravar
  // assim que a store ligar, em vez de se perder ao recarregar (P2).
  else if (candidateSaving) autosave.markPending();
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
  lockWaitToken++; // cancela contagem regressiva/rechecagem pendente
  clearInterval(heartbeatTimer); heartbeatTimer = null;
  // keepPending: perdeu a trava — a edição continua marcada como não
  // salva para a próxima troca pedir confirmação, nunca some calada.
  if (!keepPending && (!target || target === store)) autosave.cancel();
  target?.releaseLock(target.lockOwner || owner).catch(() => {});
  if (store === target) store = null;
};
// Adquire a trava; trava órfã só é assumida com clique explícito do autor.
// Polimento: trava ainda "viva" (reabertura rápida, <35s) mostra contagem
// regressiva e recheca sozinha com o mesmo handle, sem novo seletor de
// pasta. Se o heartbeat renovar (outra aba viva de verdade), desiste após
// ~40s com a mensagem original. Trocar de projeto/fechar cancela a espera.
async function acquireWithTakeover(candidate, candidateOwner = owner) {
  const token = ++lockWaitToken;
  const deadline = Date.now() + 40_000;
  for (;;) {
    try { return await candidate.acquireLock(candidateOwner); }
    catch (err) {
      if (!(err instanceof LockError)) throw err;
      if (!err.stale && err.retryAfterMs > 0 && Date.now() < deadline) {
        let remaining = err.retryAfterMs;
        while (remaining > 0) {
          if (token !== lockWaitToken)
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
  let candidate = null;
  try {
    const dir = await pickFolder(); if (!dir) return;
    if (!ops.isCurrent(token)) return;
    candidate = new ProjectStore(new FsAccessAdapter(dir));
    if (!await flushBeforeSwitch()) {
      if (ops.isCurrent(token)) status('Abertura cancelada: o projeto atual continua na tela ' +
        'para você salvar as últimas edições.'); return;
    }
    if (!ops.isCurrent(token)) return;
    const editorBefore = $('editor').value;
    detachStore(); // solta a pasta anterior antes de travar a nova
    await acquireWithTakeover(candidate, candidateOwner);
    if (!ops.isCurrent(token)) { await candidate.releaseLock(candidateOwner); return; }
    let loaded;
    try { loaded = await candidate.load(); }
    catch (err) { await candidate.releaseLock(candidateOwner); throw err; }
    if (!ops.isCurrent(token)) { await candidate.releaseLock(candidateOwner); return; }
    // Edição feita enquanto a pasta abria pertence ao projeto anterior
    // (já desligado): nunca descartar calada ao trocar a tela.
    if ($('editor').value !== editorBefore && !window.confirm(
      'Você editou o projeto anterior enquanto a pasta abria e essas ' +
      'edições não foram salvas (a pasta anterior já foi desligada).\n\n' +
      'Abrir a pasta mesmo assim, descartando essas edições? ' +
      'Cancelar mantém o projeto anterior na tela (autosave desligado: ' +
      'reabra a pasta dele para salvar).')) {
      await candidate.releaseLock(candidateOwner);
      status('Abertura cancelada: projeto anterior mantido na tela, ' +
        'autosave desligado — reabra a pasta dele para salvar as edições.');
      return;
    }
    project = loaded; store = candidate; startHeartbeat();
    currentId = project.chapters[0]?.id; lastBatch = null; render();
    status(`Pasta aberta: ${project.title}. Autosave ligado, trava de escritor ativa.`);
  } catch (err) {
    if (ops.isCurrent(token)) status(`Não abriu a pasta: ${err.message}`);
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
      candidateSaving = true;
      try {
        await acquireWithTakeover(candidate, candidateOwner);
        if (!ops.isCurrent(token)) { await candidate.releaseLock(candidateOwner); return; }
        const saved = await hangarSave(true, candidate);
        if (!ops.isCurrent(token)) { detachStore(candidate); return; }
        if (saved) {
          store = candidate; startHeartbeat();
          // Edições feitas durante a primeira gravação ficaram marcadas
          // como pendentes: agenda a gravação delas agora (P2 Codex).
          if (autosave.pending) autosave.schedule();
        } else detachStore(candidate);
      } finally { candidateSaving = false; }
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
