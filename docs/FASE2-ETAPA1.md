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

Limites honestos: a trava via Drive vale após o arquivo de trava sincronizar
— heartbeat e órfã também só valem após a sincronização entre máquinas
(conflito por hash segue a segunda defesa); reabrir em menos de 35s após
fechar sem liberação ainda encontra a trava "viva" e bloqueia até ela
envelhecer; rename sem `handle.move()` copia e remove; instalador Tauri só
depois de abrir/salvar pasta provado na máquina do autor. Sem CI (app
Muse sem permissão de Workflows).
