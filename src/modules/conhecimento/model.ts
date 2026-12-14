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
    tipo: z.literal('capacidade').optional(),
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

// ---------------------------------------------------------------------------------------------
// Reuniões na curadoria (K2, telas): o que vai ao Decidir, conflitos (AC22) e o trecho para ouvir.

/** Decisões e regras (ou qualquer proposta em conflito) vão ao Decidir; o resto é fato simples da curadoria. */
export function vaiAoDecidir(p: { tipo: string; emConflito: boolean }): boolean {
  return p.emConflito || p.tipo === 'decisao' || p.tipo === 'regra'
}

/** Motivo da recusa para confirmar direto (sem escolher lado num conflito); `null` quando pode. */
export function podeConfirmarSozinho(p: {
  situacao: string
  emConflito: boolean
  temFonte: boolean
}): string | null {
  if (p.situacao !== 'proposta') return 'Esta proposta já foi decidida.'
  if (p.emConflito) return 'Outra reunião discorda desta. Escolha qual das duas vale.'
  if (!p.temFonte) return 'Para confirmar, a proposta precisa de uma fonte.'
  return null
}

export type EscolhaDoConflito = 'nova' | 'existente' | 'propria'

/** Como sai quem perdeu: confirmado vira substituído; proposta é rejeitada; o que já saiu fica. */
function situacaoDoPerdedor(s: string): Situacao | null {
  if (s === 'confirmado' || s === 'contestado') return 'substituido'
  if (s === 'proposta' || s === 'em_revisao' || s === 'hipotese') return 'rejeitado'
  if (s === 'desatualizado') return 'arquivado'
  return null
}

/**
 * Duas reuniões discordam (AC22): nenhuma revoga a outra sozinha; só a escolha do dono decide. A escolhida
 * fica confirmada (vigente) e a outra sai para o histórico. `null`: o lado não muda.
 */
export function desfechoDoConflito(
  escolha: EscolhaDoConflito,
  atual: { nova: string; existente: string },
): { nova: Situacao | null; existente: Situacao | null } {
  const confirmar = (s: string): Situacao | null => (s === 'confirmado' ? null : 'confirmado')
  if (escolha === 'existente') {
    return { nova: situacaoDoPerdedor(atual.nova), existente: confirmar(atual.existente) }
  }
  return { nova: confirmar(atual.nova), existente: situacaoDoPerdedor(atual.existente) }
}

export const LIMITE_DA_CONTESTACAO = 300

/** Contestar pede sempre uma frase do que está errado (escolha 2 do desenho do K2). */
export function motivoDaContestacao(bruto: string): { texto: string } | { erro: string } {
  const texto = bruto.trim().replace(/\s+/g, ' ')
  if (texto === '') return { erro: 'Diga em uma frase o que está errado.' }
  if (texto.length > LIMITE_DA_CONTESTACAO) {
    return { erro: `Escreva em até ${LIMITE_DA_CONTESTACAO} caracteres.` }
  }
  return { texto }
}

const dois = (n: number) => String(n).padStart(2, '0')

/** 760 → "12:40"; 3850 → "1:04:10". */
export function minuto(seg: number): string {
  const s = Math.max(0, Math.floor(seg))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${dois(m)}:${dois(s % 60)}` : `${dois(m)}:${dois(s % 60)}`
}

export interface TrechoCitado {
  inicioSeg: number | null
  fimSeg: number | null
  texto: string
}

/** O trecho que a tela mostra: o mais cedo com minuto; sem minuto, o primeiro. */
export function trechoPrincipal<T extends TrechoCitado>(trechos: readonly T[]): T | null {
  const comMinuto = trechos.filter((t) => t.inicioSeg !== null)
  if (comMinuto.length > 0) {
    return comMinuto.reduce((a, b) => (b.inicioSeg! < a.inicioSeg! ? b : a))
  }
  return trechos[0] ?? null
}

/** O pedaço do arquivo pedido no cabeçalho `Range` (um intervalo só); `null` quando não dá para atender. */
export function intervaloPedido(
  range: string | null,
  tamanho: number,
): { inicio: number; fim: number; parcial: boolean } | null {
  if (tamanho <= 0) return null
  if (range === null) return { inicio: 0, fim: tamanho - 1, parcial: false }
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
  if (!m || (m[1] === '' && m[2] === '')) return null
  let inicio: number
  let fim: number
  if (m[1] === '') {
    inicio = Math.max(0, tamanho - Number(m[2]))
    fim = tamanho - 1
  } else {
    inicio = Number(m[1])
    fim = m[2] === '' ? tamanho - 1 : Math.min(Number(m[2]), tamanho - 1)
  }
  if (inicio >= tamanho || fim < inicio) return null
  return { inicio, fim, parcial: true }
}
