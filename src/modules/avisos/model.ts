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

/** Acima disto, os avisos novos de um ciclo viram um resumo só (D84: avisos curtos, sem rajada no Telegram). */
export const MAXIMO_DE_AVISOS_SEPARADOS = 3

/**
 * As mensagens de um ciclo: até 3 avisos novos, uma mensagem por aviso; mais que isso, um resumo só com o
 * número e o link do Início (o Telegram segura rajadas e o que ele recusa não volta).
 */
export function mensagensDosAvisos(novos: readonly AvisoDoPlantao[], urlDoFlow: string): string[] {
  if (novos.length <= MAXIMO_DE_AVISOS_SEPARADOS)
    return novos.map((a) => textoDoAviso(a, urlDoFlow))
  const resumo = `${novos.length} avisos novos do plantão — veja o Início`
  return [urlDoFlow ? `${resumo}\n${urlDoFlow.replace(/\/+$/, '')}/` : resumo]
}
