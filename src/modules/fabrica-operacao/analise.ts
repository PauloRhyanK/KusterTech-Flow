/**
 * F4 da esteira (decisão E2): o turno `analisar_pedido`. A Fábrica lê o pedido de um usuário (demanda do motor v2
 * em `triagem`) e devolve a classe e uma recomendação ao dono. Regras puras: o formato da saída e o que fica
 * gravado em `Demanda.analiseDoPedido`. A oferta e a gravação ficam em `analise-service.ts`.
 */
import { z } from 'zod'

export const FINALIDADE_DA_ANALISE = 'analisar_pedido'

/** Na terceira falha seguida a demanda vai ao Decidir sem a análise (nunca fica presa na triagem). */
export const MAX_FALHAS_DA_ANALISE = 3

export const LIMITE_DA_ANALISE = 800
export const LIMITE_DO_TEXTO_AJUSTADO = 4000
export const LIMITE_DA_RESPOSTA_AO_USUARIO = 1000

export type Recomendacao = 'aceitar' | 'ajustar' | 'recusar'

export interface AnaliseDoPedido {
  classe: 'bug_claro' | 'pedido'
  analise: string
  recomendacao: Recomendacao
  textoAjustado?: string
  respostaAoUsuario?: string
}

/** O que a demanda guarda: a análise, ou a falha (três turnos seguidos sem resposta válida). */
export type AnaliseGravada = AnaliseDoPedido | { falhou: true }

/** O pacote que o analista lê (`_FABRICA_PLANEJAMENTO.json`); nunca leva o nome de quem pediu. */
export interface PacoteDaAnalise {
  titulo: string
  descricao: string | null
  /** Só os anexos: o texto do relato já entra limpo de nomes na `descricao`. */
  relato: { anexos: string[] } | null
  projeto: string
  regrasConhecidas: { titulo: string; texto: string }[]
}

const textoAte = (max: number) => z.string().trim().min(1).max(max)

const analiseSchema = z
  .object({
    classe: z.enum(['bug_claro', 'pedido']),
    analise: textoAte(LIMITE_DA_ANALISE),
    recomendacao: z.enum(['aceitar', 'ajustar', 'recusar']),
    textoAjustado: z.string().max(LIMITE_DO_TEXTO_AJUSTADO).optional(),
    respostaAoUsuario: z.string().max(LIMITE_DA_RESPOSTA_AO_USUARIO).optional(),
  })
  .transform((a, ctx) => {
    const texto = a.textoAjustado?.trim() ?? ''
    const resposta = a.respostaAoUsuario?.trim() ?? ''
    if (a.recomendacao === 'ajustar' && texto === '') {
      ctx.addIssue({ code: 'custom', message: 'ajustar exige textoAjustado' })
      return z.NEVER
    }
    if (a.recomendacao === 'recusar' && resposta === '') {
      ctx.addIssue({ code: 'custom', message: 'recusar exige respostaAoUsuario' })
      return z.NEVER
    }
    const lida: AnaliseDoPedido = {
      // bug claro que não recomenda aceitar não pula o dono: vai como pedido
      classe: a.classe === 'bug_claro' && a.recomendacao !== 'aceitar' ? 'pedido' : a.classe,
      analise: a.analise,
      recomendacao: a.recomendacao,
    }
    if (a.recomendacao === 'ajustar') lida.textoAjustado = texto
    if (a.recomendacao === 'recusar') lida.respostaAoUsuario = resposta
    return lida
  })

/** A saída do turno, ou `null` (saída fora do formato: conta como falha do turno). */
export function lerAnalise(saida: unknown): AnaliseDoPedido | null {
  const r = analiseSchema.safeParse(saida)
  return r.success ? r.data : null
}

/** O que está gravado em `Demanda.analiseDoPedido` (o `em` fica de fora); nada válido, `null`. */
export function lerAnaliseGravada(valor: unknown): AnaliseGravada | null {
  if (
    typeof valor === 'object' &&
    valor !== null &&
    (valor as { falhou?: unknown }).falhou === true
  ) {
    return { falhou: true }
  }
  return lerAnalise(valor)
}
