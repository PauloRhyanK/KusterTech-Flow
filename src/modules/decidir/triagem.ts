/**
 * O item `triagem` do Decidir (F4 da esteira, decisão E2): o pedido de um usuário com a análise da Fábrica e as
 * três respostas do dono. A recomendada vem primeiro (o botão principal, como no cartão da trava).
 */
import type { AnaliseGravada, Recomendacao } from '@/modules/fabrica-operacao/analise'

export type ChaveDaTriagem = 'aceitar_pedido' | 'ajustar_pedido' | 'recusar_pedido'

export interface CartaoDaTriagem {
  /** A análise da Fábrica; `null` quando ela falhou. */
  analise: string | null
  falhou: boolean
  /** Só quando a análise falhou: o aviso de que o dono decide sem a recomendação. */
  aviso?: string
  recomendacao: string | null
  acoes: { chave: ChaveDaTriagem; rotulo: string }[]
  /** O texto que a Fábrica propõe no ajuste (vem no campo do "Ajustar e aceitar"). */
  textoAjustado: string | null
  /** A resposta que a Fábrica propõe ao usuário na recusa (vem no campo do "Recusar", editável). */
  respostaAoUsuario: string | null
}

export const AVISO_DA_ANALISE_QUE_FALHOU =
  'A análise falhou: a Fábrica não conseguiu analisar este pedido. Decida sem a recomendação.'

const ACOES: Record<Recomendacao, CartaoDaTriagem['acoes'][number]> = {
  aceitar: { chave: 'aceitar_pedido', rotulo: 'Aceitar' },
  ajustar: { chave: 'ajustar_pedido', rotulo: 'Ajustar e aceitar' },
  recusar: { chave: 'recusar_pedido', rotulo: 'Recusar' },
}
const ORDEM: readonly Recomendacao[] = ['aceitar', 'ajustar', 'recusar']

const RECOMENDACAO: Record<Recomendacao, string> = {
  aceitar: 'Recomendo aceitar o pedido como veio.',
  ajustar: 'Recomendo ajustar o texto do pedido e aceitar.',
  recusar: 'Recomendo recusar o pedido.',
}

export function cartaoDaTriagem(a: AnaliseGravada): CartaoDaTriagem {
  if ('falhou' in a) {
    return {
      analise: null,
      falhou: true,
      aviso: AVISO_DA_ANALISE_QUE_FALHOU,
      recomendacao: null,
      acoes: ORDEM.map((r) => ACOES[r]),
      textoAjustado: null,
      respostaAoUsuario: null,
    }
  }
  return {
    analise: a.analise,
    falhou: false,
    recomendacao: RECOMENDACAO[a.recomendacao],
    acoes: [a.recomendacao, ...ORDEM.filter((r) => r !== a.recomendacao)].map((r) => ACOES[r]),
    textoAjustado: a.textoAjustado ?? null,
    respostaAoUsuario: a.respostaAoUsuario ?? null,
  }
}
