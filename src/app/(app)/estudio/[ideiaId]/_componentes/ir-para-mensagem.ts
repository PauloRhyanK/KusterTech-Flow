/**
 * Rola a conversa até a mensagem e a destaca. Não depende do `#` do endereço: a conversa se atualiza sozinha
 * (`router.refresh`) enquanto espera o parceiro, e isso apagava o `#` antes da rolagem.
 */
export function irParaMensagem(mensagemId: string): void {
  const alvo = document.getElementById(`mensagem-${mensagemId}`)
  if (alvo === null) return
  for (const outra of document.querySelectorAll('[data-destacada="true"]')) {
    outra.removeAttribute('data-destacada')
  }
  alvo.setAttribute('data-destacada', 'true')
  alvo.scrollIntoView({ block: 'start' })
}
