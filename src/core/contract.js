// Contratos do BookLab. Procedência: mathlab.book/1 é o contrato do módulo
// da nave-mãe (js/escritor-livro.js, PR #116); /2 é a evolução local-first.
export const BOOK_CONTRACT = 'mathlab.book/2';
export const BOOK_CONTRACT_V1 = 'mathlab.book/1';
// Ponte ScriptaLab por arquivo (contratos já usados na frota; o motor do
// ScriptaLab NÃO é copiado aqui — ver adapters/REGISTRO.md).
export const SCRIPTALAB_SOURCE_CONTRACT = 'mathlab.scriptalab-source/1';
export const SCRIPTALAB_REVIEW_CONTRACT = 'scriptalab.review/1';
export const BATCH_BEGIN = '<<<BOOKLAB_LOTE';
export const BATCH_END = '<<<FIM_BOOKLAB_LOTE';
