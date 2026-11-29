/**
 * Catálogo de conhecimento da Fábrica (M4d): empresa, biblioteca reutilizável e projeto. Cada item tem
 * origem, versão e escopo; o de um cliente só aparece para demandas de projetos desse cliente (AC16).
 * Regras puras: quem pode ver, termos de busca e a conferência do reaproveitamento citado no plano (AC05).
 */
import { z } from 'zod'

export const CAMADAS = ['empresa', 'biblioteca', 'projeto'] as const
// as situações moram em `estados.ts` (K1); o catálogo do M4 usa as mesmas
import { SITUACOES, type Situacao } from './estados'
export { SITUACOES, type Situacao }
export type Camada = (typeof CAMADAS)[number]

export interface EscopoDoItem {
  clienteId: string | null
  projetoId: string | null
}

export interface EscopoDaDemanda {
  projetoId: string
  /** Clientes do projeto da demanda. */
  clientes: string[]
}

/**
 * O item é visível para a demanda? Sem cliente e sem projeto: da empresa, vale para todos. Com projeto: só
 * aquele projeto. Com cliente: só projetos daquele cliente. Os dois juntos precisam valer os dois.
 */
export function visivelPara(item: EscopoDoItem, d: EscopoDaDemanda): boolean {
  if (item.projetoId !== null && item.projetoId !== d.projetoId) return false
  if (item.clienteId !== null && !d.clientes.includes(item.clienteId)) return false
  return true
}

const PALAVRAS_VAZIAS = new Set([
  'para',
  'com',
  'sem',
  'que',
  'uma',
  'dos',
  'das',
  'nos',
  'nas',
  'pela',
  'pelo',
  'quando',
  'como',
  'mais',
  'menos',
  'esta',
  'este',
  'isso',
])

/** Termos de busca a partir do pedido: palavras de 4+ letras, sem repetição, no máximo 8. */
export function termosDaBusca(texto: string): string[] {
  const vistos = new Set<string>()
  for (const p of texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)) {
    if (p.length >= 4 && !PALAVRAS_VAZIAS.has(p)) vistos.add(p)
    if (vistos.size === 8) break
  }
  return [...vistos]
}

/** Problemas do reaproveitamento citado no plano: item que não existe, não é visível ou com outra versão. */
export function conferirReutilizacao(
  citados: { itemId: string; versao: string }[],
  visiveis: ReadonlyMap<string, { versao: string; util: boolean }>,
): string[] {
  const problemas: string[] = []
  for (const c of citados) {
    const item = visiveis.get(c.itemId)
    if (item !== undefined && !item.util) {
      problemas.push(
        `Reaproveitamento cita um item do catálogo desatualizado, vencido ou ainda não revisado: "${c.itemId}".`,
      )
    } else if (item === undefined) {
      problemas.push(
        `Reaproveitamento cita um item do catálogo que esta demanda não pode usar: "${c.itemId}".`,
      )
    } else if (item.versao !== c.versao) {
      problemas.push(
        `Reaproveitamento cita a versão "${c.versao}" do item "${c.itemId}"; a versão no catálogo é "${item.versao}".`,
      )
    }
  }
  return problemas
}

const texto = (max: number) => z.string().trim().min(1).max(max)

/** Um item na importação pelo script; a camada combina com o escopo (empresa sem cliente nem projeto). */
export const itemParaImportarSchema = z
  .strictObject({
    chave: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .max(80),
    camada: z.enum(CAMADAS),
    titulo: texto(200),
    resumo: texto(2000),
    origemUrl: z.string().url().max(500).nullable().default(null),
    versao: texto(100),
    situacao: z.enum(SITUACOES).default('confirmado'),
    validoAte: z.string().datetime({ offset: true }).nullable().default(null),
    cliente: texto(200).nullable().default(null),
    projeto: texto(200).nullable().default(null),
  })
  .superRefine((it, ctx) => {
    if (it.camada === 'empresa' && (it.cliente !== null || it.projeto !== null)) {
      ctx.addIssue({ code: 'custom', message: 'item da empresa não tem cliente nem projeto' })
    }
    if (it.camada === 'projeto' && it.projeto === null) {
      ctx.addIssue({ code: 'custom', message: 'item de projeto precisa do projeto' })
    }
  })

export type ItemParaImportar = z.infer<typeof itemParaImportarSchema>
