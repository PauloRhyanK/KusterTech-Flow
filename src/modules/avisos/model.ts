export interface AvisoDoPlantao {
  chave: string
  titulo: string
  projeto: string | null
  href: string
}

/**
 * Texto do aviso curto do plantão (D84): só o que aconteceu, o projeto e um link. Nada de trecho de
 * log, código ou dado de cliente. Sem endereço público do Flow, o link é omitido.
 */
export function textoDoAviso(a: AvisoDoPlantao, urlDoFlow: string): string {
  const linhas = [a.titulo]
  if (a.projeto) linhas.push(a.projeto)
  if (urlDoFlow) linhas.push(urlDoFlow.replace(/\/+$/, '') + a.href)
  return linhas.join('\n')
}
