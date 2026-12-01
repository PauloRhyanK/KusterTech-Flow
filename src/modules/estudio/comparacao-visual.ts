/**
 * Comparação visual da tela aprovada com a implementada (E20), como o dono a lê na página da demanda.
 * É informação, nunca veredito: sem "aprovado"/"reprovado", e a falha diz "Sem comparação" (invariante 9).
 */

export interface RegiaoDaComparacao {
  x: number
  y: number
  largura: number
  altura: number
}

/** Uma comparação como a página da demanda mostra (ids de arquivo nulos quando a imagem foi apagada). */
export interface ComparacaoMostrada {
  id: string
  estado: 'pronta' | 'falhou'
  percentual: number | null
  regioes: RegiaoDaComparacao[]
  alturaAprovada: number | null
  alturaImplementada: number | null
  alturaComparada: number | null
  /** Largura do trecho comparado (escala das regiões); null nas comparações antigas. */
  larguraComparada: number | null
  /** Largura real da captura implementada. */
  larguraImplementada: number | null
  motivo: string | null
  /** Número da versão aprovada comparada (vN); null quando a tela não tinha versão aprovada. */
  versao: number | null
  rota: string
  aprovadaId: string | null
  implementadaId: string | null
  diferencaId: string | null
  criadaEm: Date
}

/** Por tela: a comparação mais nova e as anteriores (histórico, invariante 4), da mais nova à mais velha. */
export interface ComparacoesDaTela {
  telaId: string
  /** O número da tela no Canvas ("Tela N"); null quando a tela saiu das aprovadas da demanda. */
  n: number | null
  nome: string
  atual: ComparacaoMostrada
  anteriores: ComparacaoMostrada[]
}

const PERCENTUAL = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 })

/** "3,2% diferente · 4 regiões" | "Sem diferença visível" | "Sem comparação: <motivo>". */
export function resumoDaComparacao(c: {
  estado: string
  percentual: number | null
  regioes: unknown[]
  alturaAprovada: number | null
  alturaImplementada: number | null
  motivo: string | null
}): string {
  if (c.estado !== 'pronta') return `Sem comparação: ${c.motivo?.trim() || 'motivo não informado'}`
  if (c.percentual === null) return 'Sem comparação: resultado sem medida'
  const n = c.regioes.length
  const base =
    n === 0
      ? 'Sem diferença visível'
      : `${PERCENTUAL.format(c.percentual)}% diferente · ${n} ${n === 1 ? 'região' : 'regiões'}`
  const a = c.alturaAprovada
  const b = c.alturaImplementada
  if (a !== null && b !== null && a > 0 && b > 0 && Math.abs(a - b) / Math.min(a, b) > 0.1) {
    return `${base} · alturas diferentes (${a} × ${b} px)`
  }
  return base
}

/**
 * A altura em que a comparação parou, sempre que ela não chegou ao fim da implementada (a aprovada mais curta ou
 * o limite de 6000 px): "comparado até N px". Com a implementada inteira comparada, null.
 */
export function alturaCortada(c: {
  alturaAprovada: number | null
  alturaImplementada: number | null
  alturaComparada: number | null
}): number | null {
  if (c.alturaComparada === null || c.alturaImplementada === null) return null
  return c.alturaComparada < c.alturaImplementada ? c.alturaComparada : null
}

/** As regiões gravadas (JSON) que têm a forma esperada; o resto fica de fora. */
export function lerRegioes(valor: unknown): RegiaoDaComparacao[] {
  if (!Array.isArray(valor)) return []
  return valor.flatMap((r) => {
    if (typeof r !== 'object' || r === null) return []
    const { x, y, largura, altura } = r as Record<string, unknown>
    return [x, y, largura, altura].every((v) => typeof v === 'number' && Number.isFinite(v))
      ? [{ x, y, largura, altura } as RegiaoDaComparacao]
      : []
  })
}
