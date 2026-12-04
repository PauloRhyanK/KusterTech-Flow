/**
 * Os avisos que param o planejamento até o dono responder (decidirTurno). Outros avisos da conversa (como o
 * de tela aprovada sem rota no teste) só informam: a Fábrica segue sozinha. O Decidir mostra só estes.
 */
export const AVISO_DAS_FALHAS =
  'Não consegui continuar o planejamento: o agente falhou três vezes seguidas. Responda aqui para eu tentar de novo.'
export const AVISO_DO_PLANO_INVALIDO =
  'Não consegui fechar um plano válido em três tentativas. Veja os problemas e me diga como seguir.'
export const AVISO_DO_CRITICO =
  'O crítico ainda vê problemas depois de três versões. Veja os apontamentos e me diga como seguir.'

export type AvisoQuePara = 'falhas' | 'invalido' | 'critico'

export function avisoQuePara(texto: string | null): AvisoQuePara | null {
  if (texto === AVISO_DAS_FALHAS) return 'falhas'
  if (texto === AVISO_DO_PLANO_INVALIDO) return 'invalido'
  if (texto === AVISO_DO_CRITICO) return 'critico'
  return null
}
