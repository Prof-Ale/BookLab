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

## Findings da revisão final + polimento (2026-12-17)

Alê provou a Etapa 1 na máquina dele e autorizou o merge; a revisão
externa (Codex) no head final achou dois defeitos reais e o merge foi
pausado. Alê decidiu: "Corrigir os 2 e já faça o polimento".

- **P1 — importar sobre pasta aberta**: importar outro `book.json` com
  uma pasta aberta mantinha o autosave ligado na pasta anterior, que
  receberia o projeto importado na próxima edição. Correção: importar
  (após parse válido) desliga store/trava/heartbeat/autosave da pasta
  anterior antes de trocar o projeto, com aviso de que o importado
  ainda não está salvo em pasta.
- **P2 — aba que perdeu a trava**: aba suspensa por mais de 35s podia
  perder a trava para outra e continuar com autosave ativo. Correção:
  heartbeat recusado desliga autosave e heartbeat com erro visível
  orientando reabrir a pasta; no núcleo, `save()` de sessão que não é
  mais dona da trava recusa sem gravar.
- **Polimento da contagem regressiva** (antes adiado, agora feito):
  reabertura rápida que encontra a trava ainda "viva" mostra quanto
  falta para ela virar órfã e recheca automaticamente com o mesmo
  handle, sem novo seletor de pasta; ao virar órfã, assumir continua
  exigindo confirmação explícita. Se o heartbeat renovar (outra aba
  viva de verdade), a espera desiste após ~40s com a mensagem original.
  Trocar de projeto ou fechar a aba cancela a espera.
- Regressões em `tests/import-lock-polish.test.js` (4 testes): pasta
  anterior byte a byte intacta após importar/editar, sessão sem trava
  não grava, `retryAfterMs` da contagem e rechecagem encontrando a
  órfã sem assumir sem confirmação.

## P2 corrigido: flush do autosave ao trocar de projeto (2026-12-17)

A revisão externa no head seguinte achou: editar e, dentro dos 800ms
do debounce do autosave, importar/criar projeto ou abrir outra pasta
cancelava o save pendente sem flush — as últimas edições se perdiam
silenciosamente. Alê decidiu corrigir e depois mergear. Correção:

- Autosave virou controlador testável (`src/browser/autosave.js`):
  debounce de 800ms, `flush()` que aguarda a gravação (inclusive
  edição feita durante uma gravação) e só confirma se gravou; falha
  mantém a pendência marcada, nunca some.
- Antes de qualquer troca de projeto (importar, novo limpo, exemplo,
  abrir outra pasta), a interface faz flush das últimas edições na
  pasta atual. Se o flush falhar (conflito, perda de trava, erro), o
  projeto fica na tela e a troca só acontece com confirmação explícita
  de descarte do autor. Edição pendente após perder a trava também
  pede confirmação antes de trocar.
- Fechar a aba tenta gravar o pendente antes de soltar a trava
  (best-effort: o navegador pode encerrar antes — limite declarado).
- Regressões em `tests/autosave-flush.test.js` (4 testes): trocar
  dentro do debounce grava a edição na pasta anterior (conteúdo
  conferido), flush falhando mantém pendência e edição, edição
  durante a gravação é gravada, debounce/force normais.

Limites honestos: a trava via Drive vale após o arquivo de trava sincronizar
— heartbeat e órfã também só valem após a sincronização entre máquinas
(conflito por hash segue a segunda defesa); reabrir em menos de 35s após
fechar sem liberação encontra a trava "viva" e aguarda a contagem
regressiva (até ~35s) antes de pedir confirmação para assumir; rename sem `handle.move()` copia e remove; instalador Tauri só
depois de abrir/salvar pasta provado na máquina do autor. Sem CI (app
Muse sem permissão de Workflows).

## 3 P2 corrigidos: corridas assíncronas (2026-12-17)

Revisão do Codex sobre `3e5b326` achou três perdas silenciosas em
corridas assíncronas; merge pausado e Alê autorizou corrigir os três:

- **Load tardio substituindo projeto novo**: abrir pasta é assíncrono e
  outra ação de projeto durante o `load()` pendente era sobrescrita
  pelo resultado tardio. Agora cada ação de projeto (importar, criar,
  exemplo, abrir, salvar) recebe um token de operação
  (`src/browser/operation-guard.js`) conferido após cada `await`;
  operação cancelada libera a trava candidata e não toca na tela. A
  trava candidata tem dono único por operação, para a liberação tardia
  não derrubar a sessão vencedora. Edição feita enquanto a pasta abre
  (projeto anterior já desligado) pede confirmação antes de descartar.
- **Edição durante a primeira gravação**: com `store` ainda null,
  editar não marcava pendência e a edição se perdia ao recarregar.
  Agora marca pendência (`markPending`) e, ao ligar a store, o autosave
  agenda a gravação dessas edições.
- **Flushes concorrentes desencontrados**: dois `flush()` podiam se
  desencontrar e um retornar `true` antes da última edição gravada.
  Agora compartilham um único loop/promise que só resolve após a
  última edição gravada; detach nunca solta a pasta no meio da escrita.

Regressões determinísticas em `tests/async-races.test.js` (4 testes,
incl. o irmão da liberação tardia). Suíte: 45/45.

## 2 P2 corrigidos: troca de projeto transacional (2026-12-17)

Revisão do Codex sobre `fe7453e` achou mais duas perdas silenciosas da
mesma família; merge pausado e Alê autorizou corrigir os dois, com
auditoria preventiva de todos os caminhos assíncronos de troca
(importar, criar limpo, exemplo, abrir pasta, salvar na pasta):

- **Importação velha após o flush**: o token de operação só era
  reconferido quando o flush falhava; no sucesso, uma importação
  iniciada antes de outra ação ainda trocava o projeto. Agora o token
  é reconferido após o flush, antes de desligar/aplicar — como já
  faziam criar/exemplo. A espera da trava (contagem regressiva) também
  cancela quando o token da operação vence.
- **Abertura que falha deixava o anterior sem autosave**: a pasta
  anterior era desligada antes de adquirir/carregar a nova. Agora a
  abertura é transacional: a store anterior continua ligada
  (heartbeat + autosave) até a candidata estar adquirida e carregada;
  mudança feita durante a abertura (edição, snapshot, lote) é gravada
  na pasta anterior, e só pede descarte se não der para gravar.
  Reabrir a mesma pasta desliga a anterior só após detectar que a
  trava viva é dela, e qualquer falha/cancelamento depois disso
  restaura store, heartbeat e pendências, com aviso visível.
- **Irmãos da auditoria**: edição sem store ligada (projeto
  importado/novo sem pasta, trava perdida, abertura falha) agora marca
  pendência sempre — trocar de projeto pede confirmação de descarte;
  desligar uma candidata tardia não mata heartbeat/contagem da store
  vencedora.

Regressões determinísticas em `tests/switch-transaction.test.js`
(5 testes). Suíte: 50/50.

## P2 corrigido: operação superada restaura a anterior (2026-12-17)

Revisão do Codex sobre `12a10c5` achou o último irmão da família:
reabrir a mesma pasta desligava a store anterior e, se outra ação
começasse durante a liberação, a operação superada retornava sem
restaurá-la — se a ação nova também falhasse, o projeto ficava na
tela sem autosave, em silêncio. Agora toda saída após o detach
(falha, cancelamento ou operação superada, em qualquer etapa)
restaura a store anterior antes de retornar, via
`src/browser/previous-store.js`: a restauração nunca rouba a store
de uma ação vencedora nem se religa ao projeto novo dela (o autosave
gravaria o projeto novo sobre a pasta antiga); se não der para
religar, o aviso diz explicitamente que o projeto está sem autosave.
Irmãos da auditoria: abertura/salvamento que assumem desligam antes
qualquer store religada por operação superada, sem trava/heartbeat
órfãos. Regressões determinísticas em
`tests/previous-store-restore.test.js` (4 testes). Suíte: 54/54.
