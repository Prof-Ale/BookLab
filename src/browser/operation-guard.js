// Token de operação (P2 Codex, PR #3): abrir/salvar pasta é assíncrono;
// se outra ação de projeto (importar/criar/abrir) acontecer enquanto um
// await está pendente, a operação antiga está cancelada e o resultado
// tardio NÃO pode substituir o projeto novo nem descartar edições.
// Cada ação chama begin() e confere isCurrent(token) após cada await;
// operação cancelada libera a trava candidata e não toca na tela.
export function createOperationGuard() {
  let current = 0;
  return {
    begin() { return ++current; },
    isCurrent(token) { return token === current; },
    invalidate() { current++; },
  };
}
