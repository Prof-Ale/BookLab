# Arquitetura — BookLab local-first

Base: proposta aprovada por Alê em 2026-12-16 e auditoria independente do BookLab da nave-mãe (PR #116, contrato `mathlab.book/1`, aprovado com ressalvas). Os três defeitos P1 da auditoria são requisitos de desenho aqui — devem ser **impossíveis**, com teste de regressão para cada um:

| P1 da auditoria | Como o desenho o torna impossível |
|---|---|
| Um livro só em `localStorage`, erro de cota engolido em silêncio | Fonte da verdade é a pasta do projeto em texto puro; salvamento atômico (temporário + renomear); qualquer erro de escrita **lança e aparece** — proibido `catch` vazio |
| Aplicar esqueleto novo apaga capítulos escritos | Aplicar esqueleto exige snapshot prévio com hash e, havendo texto, confirmação explícita; capítulos com texto nunca são descartados sem versão restaurável |
| Revisão de seção longa trunca e substitui a seção inteira | Lote declara o intervalo enviado; a resposta só pode substituir **esse intervalo** — a cauda fora do trecho é preservada por construção |

## Fonte da verdade: pasta do projeto

```text
MeuLivro/
  book.json      briefing, voz, esqueleto, estado (contrato mathlab.book/2)
  bible.md       tese, glossário travado, conceitos, "não repetir"
  chapters/      um arquivo Markdown por capítulo
  evidence/      pesquisa e referências (metadados; nunca PDF integral de obra)
  prompts/       lotes gerados e respostas importadas, com hash
  versions/      snapshots automáticos antes de qualquer substituição
  exports/       Markdown, HTML imprimível e futuras saídas
```

Banco de dados, se um dia existir, é só índice/cache — nunca o único lugar do texto.

## Hangar Google Drive

A produção mora na pasta sincronizada do autor, com salvaguardas: trava de escritor único (máquina + horário), detecção de conflito por hash (cópia divergente gera diff para o autor decidir, nunca merge automático de prosa), cache/temporários fora da pasta sincronizada e restauração de snapshot testada.

## Inteligência sem API paga

O orquestrador determinístico compila o pedido certo e valida a resposta:

1. **Compilador de lotes** com orçamento de contexto explícito: fatias relevantes da bíblia, glossário, resumo anterior, evidências autorizadas e proibições; cada lote tem ID, marcadores de contrato e checksum SHA-256. Truncamento de contexto, se houver, é **declarado no lote**, nunca silencioso.
2. **Validador de importação**: rejeita resposta de lote errado, sem marcadores, truncada (sem marcador final), com checksum divergente ou que alterou trecho protegido.
3. **Livro de continuidade**: termos do glossário, `[VERIFICAR]` pendentes e promessas ao leitor conferidos localmente.
4. **Portões por capítulo**: esqueleto aprovado → rascunho → verificação humana → ScriptaLab → voz → fechamento nominal.

## Camadas

- `src/core/` — núcleo puro, sem rede e sem dependências; roda em Node (testes) e no navegador (interface).
- `src/node/` — adaptador de sistema de arquivos (salvamento atômico, trava, snapshots em disco).
- `app/` — interface local simples; não é fonte da verdade.
- `adapters/` — registro de capacidades assimiladas (ver `ASSIMILACAO.md`).
- Tauri 2 é a casca desktop planejada; até haver instalador compilado e verificado, isso é scaffold documentado, não produto (ver `TAURI.md` no MVP).
