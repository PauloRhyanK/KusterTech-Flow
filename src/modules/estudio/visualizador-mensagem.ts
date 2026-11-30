/**
 * O que o visualizador próprio (iframe sandbox, origem opaca) pode postar à página do Canvas. Sem dependência de
 * servidor: a página-mãe valida cada mensagem com este esquema (e só as do próprio iframe).
 */
import { z } from 'zod'

export const MODOS_DO_VISUALIZADOR = ['ver', 'selecionar', 'navegar'] as const
export type ModoDoVisualizador = (typeof MODOS_DO_VISUALIZADOR)[number]

/** Modo da URL; qualquer outro valor vira `ver` (sem script). */
export function modoDoVisualizador(v: string | null | undefined): ModoDoVisualizador {
  return (MODOS_DO_VISUALIZADOR as readonly string[]).includes(v ?? '')
    ? (v as ModoDoVisualizador)
    : 'ver'
}

/** Token aleatório de cada quadro (na `src` do iframe e em toda mensagem do script do Flow). */
export const TOKEN_DO_QUADRO = /^[A-Za-z0-9_-]{16,64}$/
const TOKEN = z.string().regex(TOKEN_DO_QUADRO)

const ID = z.string().regex(/^[A-Za-z0-9_:-]{1,120}$/)
const cortado = (max: number) => z.string().transform((s) => s.slice(0, max))

export const mensagemDoVisualizadorSchema = z.discriminatedUnion('tipo', [
  z.strictObject({
    tipo: z.literal('selecionado'),
    doopId: ID.nullable(),
    seletor: cortado(500),
    nome: cortado(60),
    texto: cortado(120),
    token: TOKEN,
  }),
  z
    .strictObject({
      tipo: z.literal('navegar'),
      telaId: ID.optional(),
      frameId: ID.optional(),
      token: TOKEN,
    })
    .refine((m) => (m.telaId === undefined) !== (m.frameId === undefined)),
])
export type MensagemDoVisualizador = z.infer<typeof mensagemDoVisualizadorSchema>
