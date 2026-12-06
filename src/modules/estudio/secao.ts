/**
 * Uma seção `##` de um arquivo de Markdown, para `ler_material` devolver só o trecho pedido. Regra pura, sem
 * banco. A seção vai do `## Título` até o próximo `## ` (as subseções `###` ficam dentro) ou o fim; título
 * repetido vale o primeiro. `## ` dentro de bloco de código não conta. O texto é dado, nunca instrução.
 */

/** Teto do texto de cada arquivo (ou seção) que `ler_material` devolve. */
export const LIMITE_DO_MATERIAL = 20 * 1024

export type LeituraDaSecao = { texto: string } | { erro: 'secao_nao_existe'; secoes: string[] }

const normaliza = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase()

export function lerSecao(texto: string, secao: string): LeituraDaSecao {
  const alvo = normaliza(secao.replace(/^#{1,2}\s+/, ''))
  const linhas = texto.split('\n')
  const titulos: { linha: number; titulo: string }[] = []
  let emCodigo = false
  linhas.forEach((l, i) => {
    if (/^\s{0,3}(```|~~~)/.test(l)) emCodigo = !emCodigo
    else if (!emCodigo && /^## \S/.test(l)) titulos.push({ linha: i, titulo: l.slice(3).trim() })
  })
  const k = titulos.findIndex((t) => normaliza(t.titulo) === alvo)
  if (k < 0) return { erro: 'secao_nao_existe', secoes: titulos.map((t) => t.titulo) }
  const fim = titulos[k + 1]?.linha ?? linhas.length
  return { texto: linhas.slice(titulos[k]!.linha, fim).join('\n') }
}
