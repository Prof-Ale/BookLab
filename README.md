# MathLab BookLab — Escritor Inteligente de Livros

App local do ecossistema MathLab para escrever **livros completos** na máquina do autor, com a produção salva na pasta do projeto (hangar: Google Drive do autor).

## Princípios inegociáveis

- **Sem API paga.** O BookLab compila pacotes de pedido autossuficientes para a LLM externa que o autor escolher e **valida** a resposta importada. Nenhum custo por token, nenhuma chamada de rede do núcleo.
- **Manuscrito nunca se perde em silêncio.** Fonte da verdade é a pasta do projeto em texto puro (`book.json` + capítulos Markdown). Snapshot com hash antes de qualquer substituição; erro de salvamento é visível, nunca engolido; nenhuma revisão substitui além do trecho enviado.
- **Soberania humana.** Nada entra no manuscrito sem validação e aprovação do autor. Verificação factual é só humana (`[VERIFICAR]`); referência inventada é proibida nos lotes.
- **Assimilação tecnológica governada.** Cada tecnologia capturada da frota (ScriptaLab, Biblioteca/MRD, IsoLab, Motion Lab, ReelLab, OrbitLab…) entra como módulo adaptador com contrato, versão, hash, testes e botão de desligar. Não somos Borg: nada é assimilado à força.
- **Offline total.** O núcleo funciona sem rede; para a LLM externa vai só o lote que o autor aprovar colar.

## Estado

Fundação (este commit): identidade, arquitetura, contrato `mathlab.book/2` em rascunho e suíte inicial. O MVP local-first entra em PR própria, sem merge sem autorização do autor. Acoplado ≠ acessível ≠ homologado.

## Como rodar os testes

```sh
npm test
```

Node ≥ 20, zero dependências, zero build.

## Estrutura

```text
docs/       arquitetura, assimilação, limites honestos
schema/     contrato mathlab.book/2 (JSON Schema, rascunho)
src/core/   núcleo determinístico (projeto, lotes, versões, exportação)
app/        interface local simples (MVP)
adapters/   registro de capacidades assimiladas
examples/   projeto fictício de exemplo (nenhum manuscrito real)
tests/      suíte node:test
```

Manuscritos reais **nunca** entram neste repositório: vivem na pasta do projeto do autor.
