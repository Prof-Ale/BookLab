# MVP — o que é, o que não é

## Entregue e testado (núcleo `src/core/`, zero dependências)

- Modelo de projeto `mathlab.book/2` (book.json + capítulos Markdown), round-trip sem descartar campos desconhecidos.
- Importação de `mathlab.book/1` da nave-mãe sem perder texto; pesquisa não verificada entra pendente.
- Compilador de lotes para LLM externa: ID, marcadores, checksum SHA-256, orçamento de contexto com truncamento **declarado**, fontes pendentes como `[VERIFICAR]`, glossário travado e trechos protegidos.
- Validador de importação: rejeita lote errado, truncado, sem marcadores, checksum divergente e trecho protegido alterado — termos travados do glossário presentes no trecho são protegidos por padrão. Aplicação substitui só o intervalo enviado (cauda preservada), guarda snapshot antes e é recusada se o capítulo foi editado depois de compilar (hash do trecho confere antes de aplicar).
- Snapshots com hash e restauração do capítulo inteiro (objetivo e metadados incluídos); esqueleto sobre texto exige confirmação.
- Persistência: salvamento atômico (temporário + rename), erro visível (nunca engolido), trava de escritor único com aquisição atômica (criação exclusiva `wx` em disco) e conflito por hash — adaptador em memória e em disco (`src/node/fs-adapter.js`). Entre máquinas via Drive, a trava vale após a sincronização do arquivo de trava; o conflito por hash é a segunda linha de defesa.
- Adaptador ScriptaLab por arquivo: exporta seção com hash; importa só propostas aprovadas item a item; recusa se o texto mudou.
- Exportação Markdown (YAML seguro) e HTML imprimível (A4/A5/16×23, sumário com links).
- Interface local simples (`npm run serve` → `http://127.0.0.1:4317/app/`, só loopback e só `app/`/`src/`/`examples/` servidos): capítulos, editor, snapshots restauráveis, compilar/aplicar lote, importar/exportar.
- Suíte `npm test` (19 testes): regressões dos 3 P1 da auditoria, dos 5 findings da revisão externa da PR #1 e fluxo de capítulo ponta a ponta com fixture fictícia.

## Limites honestos

- **Sem instalador Tauri compilado** — só scaffold documentado (`docs/TAURI.md`). Nada aqui afirma app desktop pronto.
- A interface do navegador trabalha em memória + importar/exportar arquivo; a pasta do projeto em disco é exercitada pelo adaptador Node e pelos testes, ainda sem seletor de pasta na interface.
- ScriptaLab é ponte por arquivo; o motor dele não foi embutido (procedência/licença a verificar antes de snapshot).
- Sem EPUB/DOCX/KDP, sumário paginado, ABNT completa, MRD, ReelLab/OrbitLab — Fase 2.
- Nível: código em PR, **não homologado**. Homologação exige um capítulo real do autor atravessando o fluxo sem perda, com hash conferido.
