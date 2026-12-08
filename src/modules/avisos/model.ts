export interface AvisoDoPlantao {
  chave: string
  titulo: string
  projeto: string | null
  href: string
}

const LIMITE_DO_TITULO = 200

/**
 * Texto do aviso curto do plantão (D84): só o que aconteceu, o projeto e um link. Nada de trecho de log, código ou
 * dado de cliente: do título vale só a primeira linha, até 200 caracteres. O link é sempre um caminho do Flow
 * (`/…`); endereço de fora ou âncora não viram link, e sem endereço público do Flow o link é omitido.
 */
export function textoDoAviso(a: AvisoDoPlantao, urlDoFlow: string): string {
  const titulo = (a.titulo.split(/\r?\n/, 1)[0] ?? '').trim().slice(0, LIMITE_DO_TITULO)
  const linhas = [titulo]
  if (a.projeto) linhas.push(a.projeto)
  const caminhoDoFlow = /^\/(?!\/)/.test(a.href)
  if (urlDoFlow && caminhoDoFlow) linhas.push(urlDoFlow.replace(/\/+$/, '') + a.href)
  return linhas.join('\n')
}
