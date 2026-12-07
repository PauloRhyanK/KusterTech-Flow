/**
 * O que o parceiro do Estúdio pode devolver (JSON lido da saída do agente pelo worker) e como a resposta
 * vira mensagem e propostas no painel. Texto do agente é dado: o que não passar aqui é saída inválida, e
 * fonte ou ferramenta que o Flow não entregou neste turno é descartada.
 */
import { z } from 'zod'
import { normalizado } from '@/modules/conhecimento/extracao'
import { cortado, texto } from '@/modules/fabrica-operacao/contrato-do-planejamento'
import { LIMITE_DO_HTML_DA_TELA } from './canvas'
import type { NomeDaFerramenta } from './model'

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const REF = new RegExp(
  `^(?:item:${UUID}@[\\w.-]{1,40}|fonte:${UUID}#(?:\\d{1,9}|[^\\s#][^\\s]{0,300})|demanda:${UUID}|projeto:${UUID}(?::[^\\s:][^\\s]{0,300})?)$`,
)

/** Referências que as ferramentas devolvem: 'item:<uuid>@<versao>' | 'fonte:<uuid>#<seg>' | 'fonte:<uuid>#<caminho do pacote>' | 'demanda:<uuid>' | 'projeto:<uuid>' | 'projeto:<uuid>:<caminho>' */
export const refSchema = z.string().max(400).regex(REF, 'referência fora do formato')

const NOMES_DAS_FERRAMENTAS = [
  'conhecimento',
  'demandas_parecidas',
  'ler_projeto',
  'ler_material',
] as const

export const pedidoDeFerramentaSchema = z.discriminatedUnion('ferramenta', [
  z.strictObject({ ferramenta: z.literal('conhecimento'), consulta: texto(1, 300) }),
  z.strictObject({ ferramenta: z.literal('demandas_parecidas'), consulta: texto(1, 300) }),
  z.strictObject({
    ferramenta: z.literal('ler_projeto'),
    projetoId: z.uuid(),
    caminhos: z.array(texto(1, 300)).max(5).default([]),
  }),
  z.strictObject({
    ferramenta: z.literal('ler_material'),
    caminhos: z
      .array(
        z.strictObject({
          pacoteId: z.uuid(),
          caminho: texto(1, 300),
          secao: texto(1, 200).optional(),
        }),
      )
      .min(1)
      .max(5),
  }),
])
export type PedidoDeFerramenta = z.infer<typeof pedidoDeFerramentaSchema>

/**
 * O worker conta ao Flow o que leu de fato de um projeto autorizado (só os caminhos lidos viram ref). Nunca
 * vem do parceiro: o worker só repassa pedidos com `ferramenta`.
 */
export const leituraDoProjetoSchema = z.strictObject({
  leitura: z.strictObject({
    projetoId: z.uuid(),
    caminhos: z.array(texto(1, 300)).max(5),
    /** Quanto a leitura levou no worker (E21). Número de fora: o Flow limita com `msDaFerramenta`. */
    ms: z.unknown().optional(),
  }),
})

/** Telas e diagramas que o parceiro grava na pasta `saida/` (E9): o worker lê só estes caminhos. */
export const ARQUIVO_DE_TELA = /^saida\/telas\/[a-z0-9-]{1,60}\.html$/
export const ARQUIVO_DE_DIAGRAMA = /^saida\/diagramas\/[a-z0-9-]{1,60}\.html$/
const ARQUIVO_DE_SAIDA = /^saida\/(?:telas|diagramas)\/[a-z0-9-]{1,60}\.html$/
export const MAX_ARQUIVOS_DA_SAIDA = 8

/** O HTML do Archify traz fontes e o visualizador embutidos: um diagrama pode ser bem maior que uma tela. */
export const LIMITE_DO_DIAGRAMA = 1_200_000

/** O que o worker leu de `saida/` (caminho → HTML), só os citados na resposta. HTML é dado de fora. */
export const arquivosDaSaidaSchema = z
  .record(z.string().regex(ARQUIVO_DE_SAIDA), z.string().min(1).max(LIMITE_DO_DIAGRAMA))
  .refine((a) => Object.keys(a).length <= MAX_ARQUIVOS_DA_SAIDA, 'arquivos demais')
  .refine(
    (a) =>
      Object.entries(a).every(
        ([caminho, html]) =>
          !ARQUIVO_DE_TELA.test(caminho) || html.length <= LIMITE_DO_HTML_DA_TELA,
      ),
    'tela grande demais',
  )
export type ArquivosDaSaida = z.infer<typeof arquivosDaSaidaSchema>

const ferramentasUsadasSchema = z
  .array(
    z.object({
      nome: z.enum(NOMES_DAS_FERRAMENTAS),
      resumo: cortado(300),
      fontes: z
        .array(z.object({ rotulo: cortado(200), ref: refSchema }))
        .max(10)
        .default([]),
    }),
  )
  .max(5)
  .default([])

/** Tira as chaves com `null` (o agente escreve `null` para "não tenho"): elas valem como ausentes. */
function semNulos(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(semNulos)
  if (v === null || typeof v !== 'object') return v
  return Object.fromEntries(
    Object.entries(v)
      .filter(([, valor]) => valor !== null)
      .map(([chave, valor]) => [chave, semNulos(valor)]),
  )
}

/**
 * Lista do parceiro: o item fora do formato some sozinho e o que passar de `max` fica de fora, em vez de recusar
 * a resposta inteira (uma tela com caminho errado não pode apagar a conversa). Nada inválido passa.
 */
function lista<T extends z.ZodType>(item: T, max: number) {
  return z
    .array(z.unknown())
    .default([])
    .transform((itens) =>
      itens
        .flatMap((i) => {
          const r = item.safeParse(i)
          return r.success ? [r.data as z.output<T>] : []
        })
        .slice(0, max),
    )
}

/** Objeto opcional do parceiro: fora do formato, vale como ausente. */
const opcional = <T extends z.ZodType>(s: T) => s.optional().catch(undefined)

export const respostaDoParceiroSchema = z.preprocess(
  semNulos,
  z.object({
    mensagem: cortado(6000),
    ferramentasUsadas: ferramentasUsadasSchema.catch([]),
    propostas: z
      .object({
        decisoes: lista(
          z.object({
            texto: cortado(500),
            substitui: z.uuid().optional().catch(undefined),
            ref: refSchema.optional().catch(undefined),
          }),
          5,
        ),
        pendencias: lista(
          z.object({ texto: cortado(500), bloqueia: z.boolean().default(false) }),
          5,
        ),
        materiais: lista(
          z.object({
            titulo: cortado(200),
            tipo: z.enum(['referencia', 'pesquisa', 'diagrama']),
            ref: refSchema.optional().catch(undefined),
            resumo: cortado(500).optional().catch(undefined),
            /** Só para `diagrama`: o HTML que o agente gravou (Archify ou HTML simples). */
            arquivo: z.string().regex(ARQUIVO_DE_DIAGRAMA).optional(),
          }),
          5,
        ),
        telas: lista(
          z.object({
            nome: cortado(80),
            trilha: cortado(60),
            formato: z.enum(['computador', 'celular']).catch('computador').default('computador'),
            arquivo: z.string().regex(ARQUIVO_DE_TELA),
            resumo: cortado(120),
            /** Número da versão (de `canvas.telas[].versao`) sobre a qual esta foi feita. */
            sobre: z.number().int().min(1).optional().catch(undefined),
          }),
          6,
        ),
      })
      .default({ decisoes: [], pendencias: [], materiais: [], telas: [] }),
    pergunta: opcional(
      z.object({
        texto: cortado(1000),
        opcoes: lista(cortado(120), 4),
        bloqueia: z.boolean().default(false),
      }),
    ),
    continuar: z.boolean().catch(false).default(false),
    pedidosDeFerramenta: lista(pedidoDeFerramentaSchema, 3),
    /**
     * O parceiro chama um especialista (no máximo um por turno, com o modelo padrão); o crítico tem chip próprio e
     * não entra aqui.
     */
    especialista: opcional(
      z.object({
        papel: z.enum(['seguranca', 'dados', 'interface', 'segunda_opiniao']),
        pergunta: cortado(500),
      }),
    ),
  }),
)

/** Por que a resposta do parceiro foi recusada (o primeiro campo que quebrou), para gravar no turno; null se vale. */
export function motivoDaRespostaDoParceiro(saida: unknown): string | null {
  const r = respostaDoParceiroSchema.safeParse(saida)
  if (r.success) return null
  const p = r.error.issues[0]
  if (p === undefined || p.path.length === 0) return 'a resposta não está no formato pedido'
  return `${p.path.join('.')}: ${p.message}`.slice(0, 300)
}
export type RespostaDoParceiro = z.infer<typeof respostaDoParceiroSchema>

/**
 * Resposta do turno `especialista` (E12): o especialista só fala e propõe (nunca grava arquivo nem desenha).
 * `achados` só valem para o crítico da conversa (papel 'critico'); nos outros papéis são ignorados.
 */
export const respostaDoEspecialistaSchema = z.object({
  mensagem: cortado(4000),
  ferramentasUsadas: ferramentasUsadasSchema,
  propostas: z
    .object({
      decisoes: z
        .array(z.object({ texto: texto(1, 500), ref: refSchema.optional() }))
        .max(3)
        .default([]),
      pendencias: z
        .array(z.object({ texto: texto(1, 500), bloqueia: z.boolean().default(false) }))
        .max(3)
        .default([]),
    })
    .default({ decisoes: [], pendencias: [] }),
  achados: z
    .array(z.object({ gravidade: z.enum(['alta', 'media', 'baixa']), texto: cortado(1500) }))
    .max(20)
    .default([]),
  pedidosDeFerramenta: z.array(pedidoDeFerramentaSchema).max(3).default([]),
})
export type RespostaDoEspecialista = z.infer<typeof respostaDoEspecialistaSchema>

/** A resposta do especialista na forma da do parceiro, para `aplicarPropostas` (sem materiais, telas e pergunta). */
export function comoRespostaDoParceiro(r: RespostaDoEspecialista): RespostaDoParceiro {
  return {
    mensagem: r.mensagem,
    ferramentasUsadas: r.ferramentasUsadas,
    propostas: {
      decisoes: r.propostas.decisoes,
      pendencias: r.propostas.pendencias,
      materiais: [],
      telas: [],
    },
    continuar: false,
    pedidosDeFerramenta: [],
  }
}

export interface FerramentaNaMensagem {
  nome: NomeDaFerramenta
  resumo: string
  fontes: { rotulo: string; ref: string }[]
  /** Só em `diagramas_e_telas` (E9): o que a resposta entregou, para os cartões da conversa. */
  desenhos?: { telas: number; diagramas: { materialId: string; titulo: string }[] }
}

/**
 * Reunião, áudio ou documento que o Flow levou no pacote deste turno (E16): `trechos` são os `[início, fim]` em
 * segundos dos trechos entregues (os cortados pelo teto ficam fora). Sem minuto (documento), `trechos` é vazio.
 */
export interface FonteEntregue {
  fonteId: string
  duracaoSeg: number | null
  trechos: readonly (readonly [number, number | null])[]
}

const REF_DE_FONTE = /^fonte:([0-9a-fA-F-]{36})#(\d{1,9})$/

/**
 * `fonte:<id>#<seg>` de uma fonte entregue no turno: o segundo cai num trecho entregue (um minuto real da
 * transcrição) e dentro da duração; fonte sem minuto aceita só `#0` (a fonte inteira).
 */
export function refDeFonteEntregue(ref: string, fontes: readonly FonteEntregue[]): boolean {
  const m = REF_DE_FONTE.exec(ref)
  if (!m) return false
  const seg = Number(m[2])
  const f = fontes.find((x) => x.fonteId.toLowerCase() === m[1]!.toLowerCase())
  if (!f) return false
  if (f.duracaoSeg !== null && seg > f.duracaoSeg) return false
  if (f.trechos.length === 0) return seg === 0
  return f.trechos.some(([inicio, fim]) => inicio <= seg && seg <= (fim ?? inicio))
}

type MaterialNovo = {
  titulo: string
  tipo: 'referencia' | 'pesquisa' | 'diagrama'
  ref: string | null
  resumo: string | null
  arquivo: string | null
}

/**
 * Transforma a resposta em mensagem e propostas do painel. Decisão repetida (contra qualquer decisão do
 * painel, inclusive recusada), pendência igual a uma aberta e material com título repetido são
 * descartados; `substitui` só vale para decisão aprovada; ref que o Flow não devolveu neste turno some.
 * Os pedidos de ferramenta não entram: o worker já os executou antes desta resposta.
 */
export function aplicarPropostas(e: {
  resposta: RespostaDoParceiro
  painel: {
    decisoes: { id: string; texto: string; estado: string }[]
    pendencias: { id: string; texto: string; estado: string }[]
    materiais: { titulo: string }[]
  }
  /** Ferramentas que o Flow executou neste turno. */
  chamadas: ReadonlySet<NomeDaFerramenta>
  /** Refs que as ferramentas devolveram neste turno. */
  refsDevolvidas: ReadonlySet<string>
  /** "Diagramas e Canvas" liberada neste turno e não desligada depois (E9). */
  desenhosLiberados?: boolean
  /** Reuniões e fontes da ideia que o pacote deste turno levou (E16): o parceiro cita `fonte:<id>#<seg>`. */
  fontesEntregues?: readonly FonteEntregue[]
}): {
  mensagem: {
    texto: string
    ferramentas: FerramentaNaMensagem[]
    pergunta: { texto: string; opcoes: string[]; bloqueia: boolean } | null
  }
  novasDecisoes: { texto: string; substituiId: string | null; ref: string | null }[]
  novasPendencias: { texto: string; bloqueia: boolean; daPergunta: boolean }[]
  novosMateriais: MaterialNovo[]
  descartes: string[]
} {
  const { resposta: r, painel, chamadas, refsDevolvidas } = e
  const descartes: string[] = []
  const entregues = e.fontesEntregues ?? []
  const devolvida = (ref: string) => refsDevolvidas.has(ref) || refDeFonteEntregue(ref, entregues)
  const refValida = (ref: string | undefined, onde: string): string | null => {
    if (ref === undefined) return null
    if (devolvida(ref)) return ref
    descartes.push(`ref não devolvida (${onde}): ${ref}`)
    return null
  }

  const ferramentas: FerramentaNaMensagem[] = []
  for (const f of r.ferramentasUsadas) {
    if (!chamadas.has(f.nome)) {
      descartes.push(`ferramenta não chamada: ${f.nome}`)
      continue
    }
    const fontes = f.fontes.filter((fonte) => {
      if (devolvida(fonte.ref)) return true
      descartes.push(`fonte não consultada: ${fonte.rotulo} (${fonte.ref})`)
      return false
    })
    ferramentas.push({ nome: f.nome, resumo: f.resumo, fontes })
  }

  const decisoesVistas = new Set(painel.decisoes.map((d) => normalizado(d.texto)))
  const aprovadas = new Set(painel.decisoes.filter((d) => d.estado === 'aprovada').map((d) => d.id))
  const novasDecisoes: { texto: string; substituiId: string | null; ref: string | null }[] = []
  for (const d of r.propostas.decisoes) {
    const chave = normalizado(d.texto)
    if (decisoesVistas.has(chave)) {
      descartes.push(`decisão repetida: ${d.texto}`)
      continue
    }
    decisoesVistas.add(chave)
    novasDecisoes.push({
      texto: d.texto,
      substituiId: d.substitui !== undefined && aprovadas.has(d.substitui) ? d.substitui : null,
      ref: refValida(d.ref, 'decisão'),
    })
  }

  const pendenciasAbertas = new Set(
    painel.pendencias.filter((p) => p.estado === 'aberta').map((p) => normalizado(p.texto)),
  )
  const novasPendencias: { texto: string; bloqueia: boolean; daPergunta: boolean }[] = []
  for (const p of r.propostas.pendencias) {
    const chave = normalizado(p.texto)
    if (pendenciasAbertas.has(chave)) {
      descartes.push(`pendência repetida: ${p.texto}`)
      continue
    }
    pendenciasAbertas.add(chave)
    novasPendencias.push({ texto: p.texto, bloqueia: p.bloqueia, daPergunta: false })
  }
  const pergunta = r.pergunta
    ? { texto: r.pergunta.texto, opcoes: r.pergunta.opcoes, bloqueia: r.pergunta.bloqueia }
    : null
  if (pergunta) {
    novasPendencias.push({ texto: pergunta.texto, bloqueia: pergunta.bloqueia, daPergunta: true })
  }

  const titulos = new Set(painel.materiais.map((m) => normalizado(m.titulo)))
  const novosMateriais: MaterialNovo[] = []
  for (const m of r.propostas.materiais) {
    if (m.tipo === 'diagrama' && !e.desenhosLiberados) {
      descartes.push(`diagrama sem a ferramenta liberada: ${m.titulo}`)
      continue
    }
    if (m.tipo === 'diagrama' && m.arquivo === undefined) {
      descartes.push(`diagrama sem arquivo: ${m.titulo}`)
      continue
    }
    const chave = normalizado(m.titulo)
    if (titulos.has(chave)) {
      descartes.push(`material repetido: ${m.titulo}`)
      continue
    }
    titulos.add(chave)
    novosMateriais.push({
      titulo: m.titulo,
      tipo: m.tipo,
      ref: refValida(m.ref, 'material'),
      resumo: m.resumo ?? null,
      arquivo: m.tipo === 'diagrama' ? (m.arquivo ?? null) : null,
    })
  }

  return {
    mensagem: { texto: r.mensagem, ferramentas, pergunta },
    novasDecisoes,
    novasPendencias,
    novosMateriais,
    descartes,
  }
}

/**
 * As telas que a resposta propõe, com o HTML que o worker leu de `saida/telas/`. Nome igual (normalizado) ao
 * de uma tela do canvas vira versão nova dela; nome repetido na mesma resposta e arquivo citado mas não
 * entregue são descartados. Nada aqui aprova: tudo entra como proposta.
 */
export function telasDaConversa(e: {
  resposta: RespostaDoParceiro
  arquivos: Readonly<Record<string, string>>
  telasExistentes: readonly { id: string; nome: string }[]
}): {
  novas: {
    nome: string
    trilha: string
    formato: 'computador' | 'celular'
    html: string
    resumo: string
  }[]
  versoes: { telaId: string; html: string; resumo: string; sobre?: number }[]
  descartes: string[]
} {
  const existentes = new Map(e.telasExistentes.map((t) => [normalizado(t.nome), t.id]))
  const vistas = new Set<string>()
  const novas: ReturnType<typeof telasDaConversa>['novas'] = []
  const versoes: ReturnType<typeof telasDaConversa>['versoes'] = []
  const descartes: string[] = []
  for (const t of e.resposta.propostas.telas) {
    const html = Object.hasOwn(e.arquivos, t.arquivo) ? e.arquivos[t.arquivo] : undefined
    if (html === undefined || html === '') {
      descartes.push(`arquivo não entregue: ${t.arquivo}`)
      continue
    }
    const chave = normalizado(t.nome)
    if (vistas.has(chave)) {
      descartes.push(`tela repetida: ${t.nome}`)
      continue
    }
    vistas.add(chave)
    const telaId = existentes.get(chave)
    if (telaId !== undefined) {
      versoes.push({
        telaId,
        html,
        resumo: t.resumo,
        ...(t.sobre !== undefined ? { sobre: t.sobre } : {}),
      })
    } else
      novas.push({ nome: t.nome, trilha: t.trilha, formato: t.formato, html, resumo: t.resumo })
  }
  return { novas, versoes, descartes }
}

/**
 * Resposta do turno `desenhar` (E8a): o JSON do agente mais o `html` que o worker leu de `tela.html` (com os
 * limites do desenho). Texto do agente é dado; fora daqui, saída inválida.
 */
export const respostaDoDesenhoSchema = z.object({
  mensagem: cortado(2000),
  resumo: texto(1, 120),
  mudancas: z
    .array(z.object({ sinal: z.enum(['+', '~', '-']), texto: texto(1, 200) }))
    .min(1)
    .max(8),
  html: z.string().min(1).max(LIMITE_DO_HTML_DA_TELA),
})
export type RespostaDoDesenho = z.infer<typeof respostaDoDesenhoSchema>

// ---------------------------------------------------------------- plano mestre (E13a)

/** O que a demanda filha toca: é o "escopo aprovado" que a política das filhas confere (decisão 11). */
export const tocaSchema = z.strictObject({
  dados: z.enum(['nenhum', 'so_leitura', 'escrita', 'migracao']),
  autorizacao: z.boolean(),
  dependencias: z.boolean(),
  infra: z.boolean(),
})

const CHAVE_DA_DEMANDA = /^d[1-8]$/

export const demandaDoPlanoSchema = z.strictObject({
  chave: z.string().regex(CHAVE_DA_DEMANDA),
  titulo: texto(1, 120),
  objetivo: texto(1, 500),
  criterios: z.array(texto(1, 300)).min(1).max(10),
  dependeDe: z.array(z.string().regex(CHAVE_DA_DEMANDA)).max(7).default([]),
  telas: z.array(z.uuid()).max(12).default([]),
  repositorioId: z.uuid(),
  aguarda: z.array(z.uuid()).max(5).default([]),
  toca: tocaSchema,
  foraDoEscopo: z.array(texto(1, 300)).max(10).default([]),
})

// ---------------------------------------------------------------- roteiro de etapas (pacotes grandes)

/** Chave que o agente pode escrever (e1…e12); as guardadas vão além disso quando uma etapa é dividida. */
export const CHAVE_DA_ETAPA = /^e([1-9]|1[0-2])$/

export const etapaDoRoteiroSchema = z.strictObject({
  chave: z.string().regex(CHAVE_DA_ETAPA),
  titulo: texto(1, 120),
  objetivo: texto(1, 500),
  materiais: z.array(texto(1, 300)).max(40).default([]),
  telas: z.array(z.uuid()).max(12).default([]),
  dependeDe: z.array(z.string().regex(CHAVE_DA_ETAPA)).max(11).default([]),
  criteriosDeSaida: z.array(texto(1, 300)).min(1).max(8),
  aguarda: z.array(z.uuid()).max(5).default([]),
  foraDoEscopo: z.array(texto(1, 300)).max(10).default([]),
})
export type EtapaDoRoteiro = z.infer<typeof etapaDoRoteiroSchema>

/** Resposta do turno `consolidar`: uma demanda só (pedido pequeno, como hoje) ou um plano mestre. */
export const respostaDaConsolidacaoSchema = z.discriminatedUnion('tipo', [
  z.strictObject({
    tipo: z.literal('uma'),
    resumo: cortado(600),
    criterios: z.array(texto(1, 300)).min(1).max(10),
  }),
  z.strictObject({
    tipo: z.literal('plano_mestre'),
    resumo: cortado(600),
    demandas: z.array(demandaDoPlanoSchema).min(2).max(8),
  }),
  z.strictObject({
    tipo: z.literal('roteiro'),
    resumo: cortado(600),
    etapas: z.array(etapaDoRoteiroSchema).min(2).max(12),
    arquivosFora: z
      .array(z.strictObject({ caminho: texto(1, 300), motivo: texto(1, 300) }))
      .default([]),
  }),
])
export type RespostaDaConsolidacao = z.infer<typeof respostaDaConsolidacaoSchema>
export type RoteiroProposto = Extract<RespostaDaConsolidacao, { tipo: 'roteiro' }>

/** Resposta do turno `detalhar_etapa`: o que a consolidação já aceita (`uma`, `plano_mestre`) ou dividir a etapa. */
export const respostaDoDetalhamentoSchema = z.discriminatedUnion('tipo', [
  respostaDaConsolidacaoSchema.options[0],
  respostaDaConsolidacaoSchema.options[1],
  z.strictObject({
    tipo: z.literal('dividir'),
    motivo: texto(1, 500),
    etapas: z.array(etapaDoRoteiroSchema).min(2).max(3),
  }),
])
export type RespostaDoDetalhamento = z.infer<typeof respostaDoDetalhamentoSchema>
export type PlanoMestreProposto = Extract<RespostaDaConsolidacao, { tipo: 'plano_mestre' }>
export type DemandaDoPlano = PlanoMestreProposto['demandas'][number]
