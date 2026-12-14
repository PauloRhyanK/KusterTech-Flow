/**
 * Situações de um item de conhecimento (K1) e as mudanças permitidas. "Proposta" nunca vale como regra:
 * só "confirmado" é vigente, e confirmar exige fonte e quem cura o conhecimento.
 */
export const SITUACOES = [
  'proposta',
  'em_revisao',
  'confirmado',
  'contestado',
  'substituido',
  'arquivado',
  'rejeitado',
  'hipotese',
  'desatualizado',
] as const
export type Situacao = (typeof SITUACOES)[number]

export const SITUACOES_VIGENTES: readonly Situacao[] = ['confirmado']

const PODE_IR: Record<Situacao, readonly Situacao[]> = {
  proposta: ['em_revisao', 'confirmado', 'rejeitado', 'hipotese', 'contestado'],
  em_revisao: ['confirmado', 'rejeitado', 'proposta', 'contestado'],
  hipotese: ['confirmado', 'rejeitado', 'em_revisao', 'arquivado', 'contestado'],
  confirmado: ['contestado', 'substituido', 'arquivado', 'desatualizado'],
  contestado: ['confirmado', 'arquivado', 'rejeitado', 'substituido'],
  desatualizado: ['confirmado', 'arquivado', 'contestado'],
  substituido: ['arquivado'],
  arquivado: [],
  rejeitado: [],
}

/** Motivo da recusa, em português; `null` quando a mudança vale. */
export function podeMudar(
  de: Situacao,
  para: Situacao,
  e: { temFonte: boolean; podeCurar: boolean },
): string | null {
  if (de === para) return 'O item já está nessa situação.'
  if (!e.podeCurar) return 'Só quem cura o conhecimento muda a situação de um item.'
  if (!PODE_IR[de].includes(para)) return `Não dá para passar de "${de}" para "${para}".`
  if (para === 'confirmado' && !e.temFonte) return 'Para confirmar, o item precisa de uma fonte.'
  return null
}

export const TIPOS_DE_ITEM = [
  'regra',
  'decisao',
  'requisito',
  'processo',
  'problema',
  'hipotese',
  'ideia',
  'conceito',
  'solucao',
  'capacidade',
] as const
export const DIMENSOES = ['negocio', 'produto', 'engenharia', 'compartilhada'] as const
