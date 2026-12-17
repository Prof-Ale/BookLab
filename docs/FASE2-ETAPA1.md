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

Limites honestos: a trava via Drive vale após o arquivo de trava sincronizar
(conflito por hash é a segunda defesa); rename sem `handle.move()` copia e
remove; instalador Tauri só depois de abrir/salvar pasta provado na máquina
do autor. Sem CI (app Muse sem permissão de Workflows).
