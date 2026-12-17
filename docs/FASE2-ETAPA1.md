# Fase 2 — Etapa 1: app utilizável diariamente

Liberada por Alê em 2026-12-17 após homologação com ressalvas (main ca5e37d).

1. **Projeto novo limpo** — título/autor/tese do autor; glossário, fontes,
   voz, snapshots e pendências nascem vazios. O exemplo fictício só carrega
   pelo botão explícito; não é mais o padrão.
2. **Hangar diário** — abrir/salvar a pasta do projeto (Google Drive) via
   File System Access (Chrome/Edge), com autosave atômico visível, trava de
   escritor único e conflito por hash do núcleo ligados à interface.
   Navegador sem File System Access: fallback importar/exportar JSON, com
   aviso claro na tela.

## Achado e correção: trava órfã (2026-12-17)

No primeiro uso real, Alê abriu a pasta, fechou a aba, reabriu e a trava de
escritor único o trancou para fora do próprio hangar, sem caminho de
recuperação. Correção na mesma PR #3, sem merge:

- **Heartbeat**: a sessão aberta renova a trava a cada 10s
  (`heartbeatAt` no arquivo `.booklab-lock`); sem renovação por mais de
  35s, a trava é órfã.
- **Liberação ao fechar**: `pagehide`/`beforeunload` tentam soltar a trava
  (best-effort); trocar de projeto também solta a trava anterior.
- **Assumir com confirmação**: trava órfã → a interface pergunta e só
  assume com clique explícito do autor, registrando a troca na trava
  (`takeover: { from, previousAt, at }`). Trava viva (heartbeat recente)
  continua bloqueando, mesmo com confirmação.
- Regressões em `tests/lock-orphan.test.js` com o caso exato reproduzido.

## P1 corrigido: "Salvar na pasta" sobre projeto existente (2026-12-17)

Revisão externa (Codex) apontou: se a pasta escolhida em "Salvar na pasta"
já tinha `book.json`, o `saveInitial` recusava, mas a store continuava
ativa com `lastKnownHash=null` e o autosave seguinte sobrescrevia o
projeto existente. Correção na mesma PR #3, sem merge, autorizada por Alê:

- A pasta candidata só vira store ativa após a primeira gravação aceita;
  na recusa, trava, heartbeat e autosave são desligados dela e o erro
  orienta usar "Abrir pasta do projeto" ou escolher pasta vazia.
- No núcleo, `save()` sobre `book.json` existente nunca carregado nesta
  sessão recusa com conflito visível — nenhum caminho de autosave
  sobrescreve projeto não carregado.
- Regressões em `tests/save-initial-p1.test.js`: recusa + edição +
  autosave deixam o arquivo original byte a byte intacto (hash conferido).

## Pendência registrada: polimento da mensagem de trava (decisão de Alê, 2026-12-17)

Alê provou a Etapa 1 na máquina dele (projeto limpo aberto no hangar do
Drive, autosave e trava ativos, fechar/reabrir com sucesso) e autorizou o
merge da PR #3 como está, com este polimento registrado para depois:
quando a reabertura encontra a trava ainda "viva" (sessão anterior fechou
há menos de 35s e o heartbeat não envelheceu), a mensagem "sessão ativa"
deve dizer quanto tempo falta e se resolver sozinha — contagem regressiva
e rechecagem automática, sem exigir novo clique no seletor de pasta.
Segurança atual está correta; falta só a comunicação. Fazer em PR própria,
com regressão do caso (fechar e reabrir rápido).

Limites honestos: a trava via Drive vale após o arquivo de trava sincronizar
— heartbeat e órfã também só valem após a sincronização entre máquinas
(conflito por hash segue a segunda defesa); reabrir em menos de 35s após
fechar sem liberação ainda encontra a trava "viva" e bloqueia até ela
envelhecer; rename sem `handle.move()` copia e remove; instalador Tauri só
depois de abrir/salvar pasta provado na máquina do autor. Sem CI (app
Muse sem permissão de Workflows).
