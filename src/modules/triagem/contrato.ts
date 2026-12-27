// O contrato C2 com o painel (D102): formato fixo. O painel valida cada resposta por estes mesmos esquemas; mudar
// qualquer campo aqui exige mudar lá também.
import { z } from 'zod'

export const ESTADOS_NO_FIO = ['pendente', 'revisao', 'a_criar', 'vinculado', 'sem_tarefa'] as const
export type EstadoNoFio = (typeof ESTADOS_NO_FIO)[number]

export const VEREDITOS = ['bug', 'duplicado', 'melhoria', 'duvida', 'incerto'] as const
export type Veredito = (typeof VEREDITOS)[number]

const instante = z.iso.datetime()
const pessoa = z.object({ id: z.string().min(1), nome: z.string().min(1) })

export const ticketResumidoSchema = z.object({
  id: z.string().min(1),
  codigo: z.string().min(1),
  sistema: z.object({ id: z.string().min(1), nome: z.string().min(1) }),
  projetoId: z.uuid().nullable(),
  /** null = relato só de consulta (`orientado`). */
  estado: z.enum(ESTADOS_NO_FIO).nullable(),
  resumo: z.string(),
  canal: z.string(),
  recebidoEm: instante,
  veredito: z.enum(VEREDITOS).nullable(),
  tarefa: z
    .object({
      id: z.uuid(),
      status: z.string().nullable(),
      statusLidoEm: instante.nullable(),
    })
    .nullable(),
  /** Quando a pessoa foi avisada de que está no ar; null = ainda não. Vale uma vez só. */
  avisadoEm: instante.nullable(),
  /** Muda com decisão ou mudança de triagem; nova leitura do status da tarefa não a altera. */
  versao: z.number().int().nonnegative(),
})
export type TicketResumido = z.infer<typeof ticketResumidoSchema>

export const ticketDetalhadoSchema = ticketResumidoSchema.extend({
  texto: z.string().nullable(),
  transcricao: z.string().nullable(),
  sinais: z.array(z.object({ tipo: z.string(), texto: z.string().nullable(), em: instante })),
  anexos: z.array(
    z.object({
      id: z.string().min(1),
      nome: z.string().min(1),
      tipo: z.string().min(1),
      tamanho: z.number().int().nonnegative(),
      url: z.url(),
      expiraEm: instante,
    }),
  ),
  sugestao: z
    .object({
      veredito: z.enum(VEREDITOS),
      motivo: z.string(),
      tarefaId: z.uuid().nullable(),
    })
    .nullable(),
  historico: z.array(
    z.object({ em: instante, autor: pessoa.nullable(), acao: z.string(), detalhe: z.string() }),
  ),
})
export type TicketNoFio = z.infer<typeof ticketDetalhadoSchema>
export type SugestaoDeTriagem = NonNullable<TicketNoFio['sugestao']>

export const listaDeTicketsSchema = z.object({
  lidoEm: instante,
  tickets: z.array(ticketResumidoSchema),
  proximoCursor: z.string().nullable(),
})
export const respostaDeTicketSchema = z.object({ lidoEm: instante, ticket: ticketDetalhadoSchema })
export const ticketsDaTarefaSchema = z.object({
  lidoEm: instante,
  tickets: z.array(ticketResumidoSchema),
})

export const LIMITE_DA_MENSAGEM_DA_DECISAO = 2000
const base = {
  versao: z.number().int().nonnegative(),
  autor: pessoa,
  mensagem: z.string().max(LIMITE_DA_MENSAGEM_DA_DECISAO).optional(),
}
export const decisaoSchema = z.discriminatedUnion('acao', [
  z.object({ ...base, acao: z.literal('criar-tarefa') }),
  z.object({ ...base, acao: z.literal('vincular'), tarefaId: z.uuid() }),
  z.object({ ...base, acao: z.literal('sem-tarefa') }),
  z.object({ ...base, acao: z.literal('desfazer') }),
  z.object({ ...base, acao: z.literal('avisar') }),
])
export type DecisaoDaTriagem = z.infer<typeof decisaoSchema>

/** Ações que cabem no estado atual; as outras recebem 409. `a_criar` não aceita nada: o pedido pode já ter saído. */
export function acoesDisponiveis(
  t: Pick<TicketResumido, 'estado' | 'tarefa' | 'avisadoEm'>,
): DecisaoDaTriagem['acao'][] {
  switch (t.estado) {
    case 'pendente':
    case 'revisao':
      return ['criar-tarefa', 'vincular', 'sem-tarefa']
    case 'vinculado':
      return t.tarefa && !t.avisadoEm ? ['desfazer', 'avisar'] : ['desfazer']
    case 'sem_tarefa':
      return ['desfazer']
    case 'a_criar':
    case null:
      return []
  }
}

export const STATUS_DO_ERRO = {
  pedido_invalido: 400,
  nao_autorizado: 401,
  nao_encontrado: 404,
  versao_antiga: 409,
  acao_indisponivel: 409,
  indisponivel: 503,
} as const
export type CodigoDeErro = keyof typeof STATUS_DO_ERRO
export const erroDeTicketsSchema = z.object({
  erro: z.object({
    codigo: z.enum([
      'pedido_invalido',
      'nao_autorizado',
      'nao_encontrado',
      'versao_antiga',
      'acao_indisponivel',
      'indisponivel',
    ]),
    mensagem: z.string(),
  }),
})
