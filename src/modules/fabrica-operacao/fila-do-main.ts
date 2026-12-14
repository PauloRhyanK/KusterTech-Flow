/**
 * Fila do main (F2a da esteira): um PR por vez em cada repositório, mergeado só depois de verificado juntado
 * com o main atual. Regras puras; o avaliador lê o GitHub e o banco e aplica a decisão.
 */

export const ESTADOS_DA_FILA = [
  'aguardando',
  'na_vez',
  'mergeado',
  'devolvido',
  'cancelado',
] as const
export type EstadoNaFila = (typeof ESTADOS_DA_FILA)[number]

export type ItemParaPromover = {
  id: string
  repositorioId: string
  estado: string
  entrouEm: Date
}

/** Os ids que passam a `na_vez`: o mais antigo `aguardando` de cada repositório sem item na vez. */
export function promover(itens: readonly ItemParaPromover[]): string[] {
  const comVez = new Set(itens.filter((i) => i.estado === 'na_vez').map((i) => i.repositorioId))
  const primeiro = new Map<string, ItemParaPromover>()
  for (const item of itens) {
    if (item.estado !== 'aguardando' || comVez.has(item.repositorioId)) continue
    const atual = primeiro.get(item.repositorioId)
    if (!atual || item.entrouEm < atual.entrouEm) primeiro.set(item.repositorioId, item)
  }
  return [...primeiro.values()].map((i) => i.id)
}

export type DecisaoNaVez =
  'mergear' | 'reverificar' | 'aguardar' | 'devolver' | 'cancelar' | 'ja_mergeado'

export type EntradaNaVez = {
  /** Head atual do PR no GitHub; null quando o PR sumiu. */
  headDoPr: string | null
  headDoItem: string
  estadoDoPr: 'ABERTO' | 'FECHADO' | 'MERGEADO'
  mainAtual: string
  /** Evidência de verificação do `headDoItem`; sem `shaBase` = worker antigo. */
  verificacao: { codigo: number; shaBase?: string } | null
}

export function decidirNaVez(e: EntradaNaVez): DecisaoNaVez {
  if (e.estadoDoPr === 'MERGEADO') return 'ja_mergeado'
  if (e.estadoDoPr === 'FECHADO' || e.headDoPr === null || e.headDoPr !== e.headDoItem)
    return 'cancelar'
  if (e.verificacao === null) return 'aguardar'
  if (e.verificacao.codigo !== 0) return 'devolver'
  // worker antigo não diz o main usado: segue o caminho de antes (merge direto)
  if (e.verificacao.shaBase === undefined) return 'mergear'
  // D86: o main andou e a verificação continua valendo. Reverificar a cada merge alheio dobrava a espera na fila;
  // o GitHub recusa o merge com conflito (volta ao agente) e a rodada da noite testa tudo junto
  return 'mergear'
}

/** Identifica no plano a autoridade de merge escolhida no momento da admissão. */
export const POLITICA_DA_FILA_MECANICA = 'fila_mecanica'

export function filaMecanicaHabilitada(repo: string): boolean {
  return (process.env.FABRICA_FILA_MECANICA_REPOSITORIOS ?? '')
    .split(',')
    .some((item) => item.trim().toLowerCase() === repo.toLowerCase())
}

export function decidirIntegracaoMecanica(e: {
  aprovado: boolean
  rascunho: boolean
  protegido: boolean
  integracao: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  contemBase: boolean
  ci: 'SUCCESS' | 'PENDING' | 'EXPECTED' | 'FAILURE' | 'ERROR' | null
}): 'aguardar' | 'mergear' | 'atualizar' | 'conflito' | 'protegido' | 'ci_falhou' {
  if (e.rascunho || !e.aprovado) return 'aguardar'
  if (e.protegido) return 'protegido'
  if (e.integracao === 'UNKNOWN') return 'aguardar'
  if (e.integracao === 'CONFLICTING') return 'conflito'
  if (!e.contemBase) return 'atualizar'
  if (e.ci === 'FAILURE' || e.ci === 'ERROR') return 'ci_falhou'
  return e.ci === 'SUCCESS' ? 'mergear' : 'aguardar'
}

/**
 * F2b: o status que a App grava no head logo antes de todo merge seu (pela fila ou pelo dono no Decidir); o ruleset
 * do main exige esse status.
 */
export const SELO_DA_FILA = {
  estado: 'success',
  contexto: 'fabrica/fila',
  descricao: 'Mergeado pela fila da Fábrica',
} as const
