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
    .transform((v) => {
      if (v.length <= max) return v
      // sem deixar meio emoji no fim: o jsonb do Postgres recusa caractere partido
      const corte = v.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')
      return `${corte}…`
    })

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

// ---------------------------------------------------------------- comparação visual (E20)

/** HTML aprovado acima disto não vai ao teste: a comparação fica "Sem comparação" com o motivo. */
export const LIMITE_DO_HTML_COMPARADO = 200 * 1024
/** Espaço livre mínimo na cota das imagens da comparação (20 MB) para pedir comparações no teste. */
export const ESPACO_MINIMO_DAS_COMPARACOES = 4 * 1024 * 1024
/** Telas comparadas por teste (uma captura a mais por tela, no Chromium que o teste já abre). */
export const MAX_TELAS_COMPARADAS = 6

/** A versão aprovada vigente de uma tela, lida na hora do teste. */
export interface AprovadaVigente {
  telaId: string
  versaoId: string
  html: string
}

/** O que vai ao worker: a rota `indice` do `qa` comparada com esta versão aprovada. */
export interface AprovadaNoTeste extends AprovadaVigente {
  indice: number
}

/** O que a tarefa pediu (sem o HTML), guardado no turno; com `motivo`, ficou de fora e vira "falhou". */
export interface ComparacaoPedida {
  indice: number
  telaId: string
  versaoId: string | null
  /** A rota do `qa` (o turno guarda junto: o plano pode mudar até o resultado chegar). */
  rota?: string
  motivo?: string
}

/**
 * Para cada rota do `qa` com `tela`: a versão aprovada vigente (se a tela ainda é da demanda), até 6 telas e
 * até 200 KB de HTML cada. Pura: quem chama lê as versões na hora e conhece as telas da demanda.
 */
export function aprovadasParaOTeste(
  rotas: readonly { rota?: string; conferir?: string; tela?: string }[],
  vigentes: ReadonlyMap<string, AprovadaVigente>,
  telasDaDemanda: ReadonlySet<string>,
  /** Sem espaço na cota das imagens da comparação: nenhuma tela vai, todas ficam com o motivo. */
  opcoes: { semEspaco?: boolean } = {},
): { enviadas: AprovadaNoTeste[]; pedidas: ComparacaoPedida[] } {
  const enviadas: AprovadaNoTeste[] = []
  const pedidas: ComparacaoPedida[] = []
  rotas.forEach((r, indice) => {
    if (r.tela === undefined) return
    const telaId = r.tela
    if (!telasDaDemanda.has(telaId)) {
      pedidas.push({ indice, telaId, versaoId: null, motivo: 'a tela não é mais da demanda' })
      return
    }
    const v = vigentes.get(telaId)
    if (v === undefined) {
      pedidas.push({ indice, telaId, versaoId: null, motivo: 'a tela não tem versão aprovada' })
      return
    }
    const pedida = { indice, telaId, versaoId: v.versaoId }
    if (opcoes.semEspaco) {
      pedidas.push({ ...pedida, motivo: 'sem espaço para as imagens da comparação' })
    } else if (new TextEncoder().encode(v.html).length > LIMITE_DO_HTML_COMPARADO) {
      pedidas.push({ ...pedida, motivo: 'tela grande demais para comparar' })
    } else if (enviadas.length >= MAX_TELAS_COMPARADAS) {
      pedidas.push({ ...pedida, motivo: `mais de ${MAX_TELAS_COMPARADAS} telas no teste` })
    } else {
      enviadas.push({ indice, ...v })
      pedidas.push(pedida)
    }
  })
  return { enviadas, pedidas }
}

const indiceDaRota = z.number().int().min(0).max(9)
const altura = z.number().int().min(0).max(1_000_000).nullable()

/** Uma comparação do resultado do teste (o worker monta; o Flow confere contra o que a tarefa pediu). */
export const comparacaoDoTesteSchema = z.discriminatedUnion('estado', [
  z.strictObject({
    indice: indiceDaRota,
    telaId: z.uuid(),
    versaoId: z.uuid(),
    estado: z.literal('pronta'),
    percentual: z.number().min(0).max(100),
    regioes: z
      .array(
        z.strictObject({
          x: z.number().int().min(0),
          y: z.number().int().min(0),
          largura: z.number().int().min(1),
          altura: z.number().int().min(1),
        }),
      )
      .max(20),
    alturaAprovada: altura,
    alturaImplementada: altura,
    /** Até onde a comparação foi (a menor das duas alturas, no máximo 6000 px): "comparado até 6000 px". */
    alturaComparada: z.number().int().min(1).max(6000),
    /** Largura do trecho comparado (as regiões estão nesta escala); opcional: o worker antigo não manda. */
    larguraComparada: z.number().int().min(1).max(1280).optional(),
    /** Largura real da captura implementada (a página pode passar de 1280). */
    larguraImplementada: z.number().int().min(1).max(100_000).optional(),
    implementadaId: z.uuid(),
    aprovadaId: z.uuid(),
    diferencaId: z.uuid(),
  }),
  z.strictObject({
    indice: indiceDaRota,
    telaId: z.uuid(),
    versaoId: z.uuid().nullable(),
    estado: z.literal('falhou'),
    motivo: cortado(300),
  }),
])
export type ComparacaoDoTeste = z.infer<typeof comparacaoDoTesteSchema>

/** Uma linha de `ComparacaoVisual` a gravar (o Flow ainda confere os arquivos da pronta). */
export type LinhaDaComparacao =
  | (Extract<ComparacaoDoTeste, { estado: 'pronta' }> & { rota: string; motivo: null })
  | {
      indice: number
      telaId: string
      versaoId: string | null
      rota: string
      estado: 'falhou'
      motivo: string
    }

export const SEM_COMPARACAO_DEVOLVIDA = 'o teste não devolveu a comparação'

/**
 * As comparações do resultado do `testar` que batem com o que a tarefa pediu (mesmo índice, tela e versão), uma
 * linha por pedida: a que ficou de fora na tarefa e a que não voltou viram `falhou` com o motivo (nunca "0%").
 * Item fora do contrato, repetido ou que não bate é descartado (conta em `descartadas`, para o log).
 */
export function comparacoesDoResultado(
  saida: unknown,
  pedidas: readonly ComparacaoPedida[],
): { linhas: LinhaDaComparacao[]; descartadas: number } {
  const vindas = (saida as { comparacoes?: unknown } | null)?.comparacoes
  const lista = Array.isArray(vindas) ? vindas.slice(0, 50) : []
  const porIndice = new Map<number, ComparacaoDoTeste>()
  let descartadas = 0
  for (const bruto of lista) {
    const lida = comparacaoDoTesteSchema.safeParse(bruto)
    const pedida = lida.success ? pedidas.find((p) => p.indice === lida.data.indice) : undefined
    if (
      !lida.success ||
      pedida === undefined ||
      pedida.motivo !== undefined ||
      porIndice.has(lida.data.indice) ||
      lida.data.telaId !== pedida.telaId ||
      lida.data.versaoId !== pedida.versaoId
    ) {
      descartadas++
      continue
    }
    porIndice.set(lida.data.indice, lida.data)
  }
  const linhas = pedidas.map((p): LinhaDaComparacao => {
    const rota = p.rota ?? ''
    const falhou = (motivo: string): LinhaDaComparacao => ({
      indice: p.indice,
      telaId: p.telaId,
      versaoId: p.versaoId,
      rota,
      estado: 'falhou',
      motivo,
    })
    if (p.motivo !== undefined) return falhou(p.motivo)
    const c = porIndice.get(p.indice)
    if (c === undefined) return falhou(SEM_COMPARACAO_DEVOLVIDA)
    return c.estado === 'pronta' ? { ...c, rota, motivo: null } : { ...c, rota }
  })
  return { linhas, descartadas }
}

/** O nome do arquivo COMPARACAO de uma rota: `desktop-<indice>-aprovada.png` ou `-diferenca.png`. */
export const nomeDaImagemDaComparacao = (indice: number, papel: 'aprovada' | 'diferenca') =>
  `desktop-${indice}-${papel}.png`

const ABRE_LINK = /<link(?=[\s/>])/gi

/** Fim de uma tag aberta em `de` (depois do `>`); aspas só contam depois de `=`, como no navegador. */
function fimDaTag(html: string, de: number): number {
  for (let j = de; j < html.length; j++) {
    if (html[j] === '>') return j + 1
    if (html[j] !== '=') continue
    j++
    while (j < html.length && /\s/.test(html[j]!)) j++
    const aspa = html[j]
    if (aspa === '"' || aspa === "'") {
      const fecha = html.indexOf(aspa, j + 1)
      if (fecha < 0) return html.length
      j = fecha
    } else {
      j--
    }
  }
  return html.length
}

/**
 * Tira todo `<link>` do HTML aprovado antes do teste (E20): no navegador sem rede nenhum deles carrega, e
 * `preconnect`/`dns-prefetch` poderiam resolver um nome fora da rota bloqueada. Repete até estabilizar,
 * porque tirar uma tag pode emendar outra.
 */
export function semLinks(html: string): string {
  let atual = html
  for (;;) {
    let saida = ''
    let desde = 0
    for (const m of atual.matchAll(ABRE_LINK)) {
      if (m.index < desde) continue
      saida += atual.slice(desde, m.index)
      desde = fimDaTag(atual, m.index + m[0].length)
    }
    saida += atual.slice(desde)
    if (saida === atual) return saida
    atual = saida
  }
}
