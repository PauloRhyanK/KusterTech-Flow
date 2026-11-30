/**
 * O que o planejador e o crítico podem devolver (JSON lido da saída do agente pelo worker). Texto livre nunca
 * vira estado: o que não passar aqui é saída inválida.
 */
import { z } from 'zod'

const CONTROLE = /[\u0000-\u0008\u000B-\u001F\u007F]/
export const texto = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !CONTROLE.test(v), 'caractere de controle')

/**
 * Texto longo do agente é cortado, não recusado: recusar joga fora uma resposta boa e gasta outro turno.
 * O limite só evita que o texto cresça sem fim.
 */
export const cortado = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .refine((v) => !CONTROLE.test(v), 'caractere de controle')
    .transform((v) => (v.length > max ? `${v.slice(0, max - 1)}…` : v))

export const opcaoSchema = z.object({
  rotulo: texto(1, 120),
  consequencia: texto(0, 400).default(''),
  recomendada: z.boolean().default(false),
})

/**
 * Uma reunião (ou documento) que sustentou um ponto do plano, com o minuto (K2): a tela mostra e toca o trecho.
 * Só ids de fontes do pacote; a tela mostra apenas as que existem e o leitor pode ver.
 */
export const fonteUsadaSchema = z.object({
  fonteId: z.guid(),
  inicioSeg: z.number().int().min(0).max(86_400).nullable().default(null),
  ponto: texto(1, 200),
})
export const fontesUsadasSchema = z.array(fonteUsadaSchema).max(10)

/** O plano como está até aqui, para a tela mostrar se formando enquanto o dono responde. */
export const rascunhoSchema = z.object({
  objetivo: texto(0, 500).optional(),
  entregas: z.array(texto(1, 300)).max(10).optional(),
  foraDoEscopo: z.array(texto(1, 300)).max(10).optional(),
  fontes: fontesUsadasSchema.optional(),
})

export const perguntaSchema = z
  .object({
    tipo: z.literal('pergunta'),
    texto: texto(1, 1000),
    contexto: texto(0, 2000).default(''),
    opcoes: z.array(opcaoSchema).min(2).max(3),
    rascunho: rascunhoSchema.optional(),
  })
  .refine((p) => p.opcoes.filter((o) => o.recomendada).length === 1, {
    message: 'exatamente uma opção recomendada',
  })
  .transform((p) => ({
    ...p,
    // a recomendada sempre primeiro, como no desenho
    opcoes: [...p.opcoes].sort((a, b) => Number(b.recomendada) - Number(a.recomendada)),
  }))

export const propostaDePlanoSchema = z.object({
  tipo: z.literal('plano'),
  /** Uma ou duas frases ao dono sobre o que mudou nesta versão. */
  resumo: texto(0, 600).default(''),
  conteudo: z.unknown(),
  etapas: z.unknown(),
})

export const respostaDoPlanejadorSchema = z.union([perguntaSchema, propostaDePlanoSchema])

export const respostaDoCriticoSchema = z.object({
  veredito: z.enum(['aprovado', 'ajustar']),
  achados: z
    .array(z.object({ gravidade: z.enum(['alta', 'media', 'baixa']), texto: cortado(1500) }))
    .transform((a) => a.slice(0, 20))
    .default([]),
  resumo: z.union([cortado(600), z.literal('')]).default(''),
})

/** O que o worker devolve do teste no navegador (M5b): o mesmo contrato do evento `teste` da demanda. */
export const resultadoDoTesteSchema = z.object({
  resultado: z.enum(['passou', 'falhou']),
  resumo: cortado(2000),
  capturas: z.array(z.uuid()).max(20),
})

export type Pergunta = z.infer<typeof perguntaSchema>
export type RespostaDoPlanejador = z.infer<typeof respostaDoPlanejadorSchema>
export type RespostaDoCritico = z.infer<typeof respostaDoCriticoSchema>

/** Resposta do dono na conversa: texto livre e/ou uma das opções da última pergunta. */
export const respostaDoDonoSchema = z
  .object({
    texto: texto(0, 4000).default(''),
    opcao: texto(1, 120).nullable().default(null),
    /** Reunião anexada na conversa (K2). */
    fonteId: z.guid().nullable().default(null),
  })
  .refine((r) => r.texto !== '' || r.opcao !== null || r.fonteId !== null, {
    message: 'resposta vazia',
  })

/** Versões anteriores que vão no pacote do planejador e do crítico (as mais recentes). */
export const VERSOES_NO_HISTORICO = 6

export interface VersaoAnterior {
  numero: number
  estado: string
  /** Problemas da conferência automática. */
  problemas: string[]
  critica: RespostaDoCritico | null
}

/**
 * O que as versões anteriores à atual receberam (problemas da conferência e crítica), em ordem: o crítico
 * confere primeiro se os apontamentos antigos foram resolvidos e o planejador não desfaz o que já corrigiu.
 */
export function historicoDasVersoes(
  revisoes: { numero: number; estado: string; problemas: unknown; critica: unknown }[],
  numeroAtual: number | null,
): VersaoAnterior[] {
  if (numeroAtual === null) return []
  return revisoes
    .filter((r) => r.numero < numeroAtual)
    .sort((a, b) => a.numero - b.numero)
    .map((r) => {
      const critica = respostaDoCriticoSchema.safeParse(r.critica)
      return {
        numero: r.numero,
        estado: r.estado,
        problemas: Array.isArray(r.problemas)
          ? r.problemas.filter((p): p is string => typeof p === 'string')
          : [],
        critica: r.critica != null && critica.success ? critica.data : null,
      }
    })
    .filter((v) => v.critica !== null || v.problemas.length > 0)
    .slice(-VERSOES_NO_HISTORICO)
}
