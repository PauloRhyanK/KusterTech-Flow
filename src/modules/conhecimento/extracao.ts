/**
 * Regras puras do processamento das fontes (K2): o corpo que o worker devolve e a chave estável das
 * propostas extraídas (reprocessar não duplica, AC21). O texto da fonte e a saída do modelo são dado: tudo
 * passa por este esquema antes de virar fragmento ou item `proposta`.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { DIMENSOES } from './estados'

export const TIPOS_DA_TAREFA = ['transcrever', 'extrair'] as const
export type TipoDaTarefa = (typeof TIPOS_DA_TAREFA)[number]
/**
 * O que o worker pode pedir: `transcrever_curto` é a transcrição fora da janela noturna, só de áudio de ideia do
 * Estúdio com até 180 s e 3 MiB (decisão 5); a tarefa entregue continua `transcrever`.
 */
export const TIPOS_DO_PEDIDO = ['transcrever', 'transcrever_curto', 'extrair'] as const
export type TipoDoPedido = (typeof TIPOS_DO_PEDIDO)[number]
/** Áudio curto (decisão 5 do Estúdio): até 3 minutos e 3 MiB. */
export const DURACAO_DO_CURTO_S = 180
export const TAMANHO_DO_CURTO = 3 * 1024 * 1024
/** O que a extração pode propor (sem conceito e solução, que vêm da curadoria). */
export const TIPOS_EXTRAIDOS = [
  'regra',
  'decisao',
  'requisito',
  'processo',
  'problema',
  'ideia',
  'hipotese',
] as const
export const MAX_FRAGMENTOS = 5000
export const MAX_ITENS = 40

export const PREFIXO_DA_PROPOSTA = (fonteId: string) => `fonte-${fonteId}-`

/** Sem acento, caixa ou espaços repetidos: para comparar textos. */
export const normalizado = (t: string) =>
  t
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

/** Mesma fonte, mesmo tipo e mesmo título (sem acento, caixa ou espaços) → mesma chave. */
export function chaveDaProposta(fonteId: string, tipo: string, titulo: string): string {
  const h = createHash('sha256')
    .update(`${tipo}|${normalizado(titulo)}`)
    .digest('hex')
  return `${PREFIXO_DA_PROPOSTA(fonteId)}${h.slice(0, 12)}`
}

const tentativa = z.number().int().min(1)

const fragmentoSchema = z.strictObject({
  ordem: z.number().int().min(0),
  inicioSeg: z.number().int().min(0),
  fimSeg: z.number().int().min(0),
  texto: z.string().trim().min(1).max(4000),
})

export const transcricaoSchema = z
  .strictObject({
    tentativa,
    fragmentos: z.array(fragmentoSchema).min(1).max(MAX_FRAGMENTOS),
  })
  .refine((t) => t.fragmentos.every((f, i) => f.ordem === i && f.inicioSeg <= f.fimSeg), {
    message: 'fragmentos fora de ordem ou com fim antes do início',
  })

export const extracaoSchema = z.strictObject({
  tentativa,
  itens: z
    .array(
      z.strictObject({
        tipo: z.enum(TIPOS_EXTRAIDOS),
        dimensao: z.enum(DIMENSOES),
        titulo: z.string().trim().min(1).max(200),
        resumo: z.string().trim().min(1).max(4000),
        fragmentos: z.array(z.number().int().min(0)).min(1).max(5),
        /** Itens já registrados no projeto (os do pacote) com que este discorda (AC22). */
        contradiz: z.array(z.guid()).max(3).optional(),
      }),
    )
    .max(MAX_ITENS),
  modelo: z.string().trim().min(1).max(80),
  custoUsd: z.number().min(0),
})

export const falhaSchema = z.strictObject({
  tentativa,
  falha: z.string().trim().min(1).max(300),
  /** Duração real que o worker mediu (áudio curto que passou do limite): o áudio vai para a janela. */
  duracaoSeg: z.number().int().min(0).max(86_400).optional(),
})

export const resultadoDoWorkerSchema = z.union([falhaSchema, transcricaoSchema, extracaoSchema])
export type ResultadoDoWorker = z.infer<typeof resultadoDoWorkerSchema>
