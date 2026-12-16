# MVP — o que é, o que não é

## Entregue e testado (núcleo `src/core/`, zero dependências)

- Modelo de projeto `mathlab.book/2` (book.json + capítulos Markdown), round-trip sem descartar campos desconhecidos.
- Importação de `mathlab.book/1` da nave-mãe sem perder texto; pesquisa não verificada entra pendente.
- Compilador de lotes para LLM externa: ID, marcadores, checksum SHA-256, orçamento de contexto com truncamento **declarado**, fontes pendentes como `[VERIFICAR]`, glossário travado e trechos protegidos.
- Validador de importação: rejeita lote errado, truncado, sem marcadores, checksum divergente e trecho protegido alterado. Aplicação substitui só o intervalo enviado (cauda preservada) e guarda snapshot antes.
- Snapshots com hash e restauração; esqueleto sobre texto exige confirmação.
- Persistência: salvamento atômico (temporário + rename), erro visível (nunca engolido), trava de escritor único e conflito por hash — adaptador em memória e em disco (`src/node/fs-adapter.js`).
- Adaptador ScriptaLab por arquivo: exporta seção com hash; importa só propostas aprovadas item a item; recusa se o texto mudou.
- Exportação Markdown (YAML seguro) e HTML imprimível (A4/A5/16×23, sumário com links).
- Interface local simples (`npm run serve` → `/app/`): capítulos, editor, snapshots restauráveis, compilar/aplicar lote, importar/exportar.
- Suíte `npm test`: regressões dos 3 P1 da auditoria + fluxo de capítulo ponta a ponta com fixture fictícia.

## Limites honestos

- **Sem instalador Tauri compilado** — só scaffold documentado (`docs/TAURI.md`). Nada aqui afirma app desktop pronto.
- A interface do navegador trabalha em memória + importar/exportar arquivo; a pasta do projeto em disco é exercitada pelo adaptador Node e pelos testes, ainda sem seletor de pasta na interface.
- ScriptaLab é ponte por arquivo; o motor dele não foi embutido (procedência/licença a verificar antes de snapshot).
- Sem EPUB/DOCX/KDP, sumário paginado, ABNT completa, MRD, ReelLab/OrbitLab — Fase 2.
- Nível: código em PR, **não homologado**. Homologação exige um capítulo real do autor atravessando o fluxo sem perda, com hash conferido.
