/**
 * Quem executa cada tarefa (M5a): regra fixa sobre o tipo da tarefa, o perfil e o risco da triagem.
 * A matriz é versionada aqui; a primeira linha que casa vence. Cada execução registra o executor, a conta
 * e o modelo escolhidos, e nada troca sozinho: cota esgotada faz a tarefa esperar (a alternativa
 * autorizada fica desligada até o dono confirmar os termos das assinaturas, P3).
 */

export type TipoDeTarefa =
  'implementacao' | 'leitura' | 'desenho' | 'verificar' | 'revisar' | 'planejar' | 'criticar'

export type Risco = 'baixo' | 'medio' | 'alto'

export interface Escolha {
  executor: 'claude' | 'conteiner'
  conta: string | null
  modelo: string | null
}

interface Linha {
  tarefa: TipoDeTarefa
  /** Sem risco: vale para qualquer risco. */
  risco?: readonly Risco[]
  escolha: Escolha
}

const CLAUDE = (modelo: 'opus' | 'sonnet'): Escolha => ({
  executor: 'claude',
  conta: 'fabrica',
  modelo,
})

export const MATRIZ: readonly Linha[] = [
  { tarefa: 'verificar', escolha: { executor: 'conteiner', conta: null, modelo: null } },
  { tarefa: 'planejar', escolha: CLAUDE('opus') },
  { tarefa: 'criticar', escolha: CLAUDE('sonnet') },
  { tarefa: 'revisar', escolha: CLAUDE('opus') },
  { tarefa: 'implementacao', risco: ['alto'], escolha: CLAUDE('opus') },
  { tarefa: 'implementacao', escolha: CLAUDE('sonnet') },
  { tarefa: 'desenho', escolha: CLAUDE('sonnet') },
  { tarefa: 'leitura', escolha: CLAUDE('sonnet') },
]

/** Alternativa quando a conta da escolha está sem cota: desligada até a P3 (troca nunca é silenciosa). */
export const ALTERNATIVA_AUTORIZADA: Escolha | null = null

export function lerRisco(triagem: unknown): Risco {
  const r = (triagem as { risco?: unknown } | null)?.risco
  // sem risco declarado, o mais cuidadoso dos comuns
  return r === 'baixo' || r === 'medio' || r === 'alto' ? r : 'medio'
}

export function escolher(tarefa: TipoDeTarefa, risco: Risco): Escolha {
  const linha = MATRIZ.find((l) => l.tarefa === tarefa && (!l.risco || l.risco.includes(risco)))
  return linha ? linha.escolha : CLAUDE('sonnet')
}

/**
 * A conta está disponível agora? `semCotaAte`: até quando a última execução avisou que a cota acabou.
 * Contêiner não usa cota. Sem conta disponível, a tarefa espera (devolve null).
 */
export function disponivel(
  e: Escolha,
  semCotaAte: ReadonlyMap<string, Date>,
  agora: Date,
): Escolha | null {
  if (e.conta === null) return e
  const ate = semCotaAte.get(e.conta)
  if (ate === undefined || ate <= agora) return e
  return ALTERNATIVA_AUTORIZADA
}
