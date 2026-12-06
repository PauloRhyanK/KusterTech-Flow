/**
 * Regras puras do plano mestre (P2, E13a): a conferência determinística do que o turno `consolidar` propõe, o
 * hash do conteúdo exato que o dono aprova, a base do painel que deixa uma revisão desatualizada e a vez dos
 * turnos do plano mestre. O agente só propõe; o service lê, decide aqui e grava. A crítica (E15a): achados por
 * classe (bloqueador, importante, sugestão = `alta`, `media`, `baixa`), rodadas e quando o dono pode aprovar.
 */
import { createHash } from 'node:crypto'
import { normalizado } from '@/modules/conhecimento/extracao'
import { jsonCanonico } from '@/modules/demandas/transicoes'
import { respostaDoCriticoSchema } from '@/modules/fabrica-operacao/contrato-do-planejamento'
import { MAX_FALHAS_SEGUIDAS, vereditoDaCritica } from '@/modules/fabrica-operacao/turnos'
import type { PlanoMestreProposto, RespostaDaConsolidacao, tocaSchema } from './contrato'
import { descricaoDaIdeia, MAX_DESCRICAO, type FotoDaIdeia } from './model'
import type { z } from 'zod'

export const ESTADOS_DO_PLANO_MESTRE = [
  'consolidando',
  'em_critica',
  'espera_o_dono',
  'pronto',
  'aprovado',
  'uma_demanda',
  'cancelado',
] as const
export type EstadoDoPlanoMestre = (typeof ESTADOS_DO_PLANO_MESTRE)[number]

export const ESTADOS_DA_REVISAO_DO_PLANO_MESTRE = [
  'invalida',
  'validada',
  'criticada',
  'aprovada',
  'substituida',
] as const
export type EstadoDaRevisaoDoPlanoMestre = (typeof ESTADOS_DA_REVISAO_DO_PLANO_MESTRE)[number]

export const MOTIVOS_DA_CONSOLIDACAO = [
  'inicio',
  'ajuste_do_critico',
  'pedido_do_dono',
  'plano_invalido',
] as const
export type MotivoDaConsolidacao = (typeof MOTIVOS_DA_CONSOLIDACAO)[number]

export const ehEstadoDoPlanoMestre = (v: string): v is EstadoDoPlanoMestre =>
  (ESTADOS_DO_PLANO_MESTRE as readonly string[]).includes(v)

// ---------------------------------------------------------------- base do painel

/** O painel sobre o qual a revisão foi feita (ids ordenados): mudou depois, a revisão está desatualizada. */
export interface BaseDoPainel {
  decisoes: string[]
  telas: string[]
  pendencias: string[]
}

const ordenados = (ids: readonly string[]) => [...new Set(ids)].sort()

export function baseDoPainel(e: {
  decisoesAprovadas: readonly string[]
  versoesAprovadas: readonly string[]
  pendenciasAbertas: readonly string[]
}): BaseDoPainel {
  return {
    decisoes: ordenados(e.decisoesAprovadas),
    telas: ordenados(e.versoesAprovadas),
    pendencias: ordenados(e.pendenciasAbertas),
  }
}

const mesmosIds = (a: readonly string[], b: readonly string[]) =>
  jsonCanonico(ordenados(a)) === jsonCanonico(ordenados(b))

export const mesmaBase = (a: BaseDoPainel, b: BaseDoPainel): boolean =>
  mesmosIds(a.decisoes, b.decisoes) &&
  mesmosIds(a.telas, b.telas) &&
  mesmosIds(a.pendencias, b.pendencias)

/** A base guardada (JSON), lida de novo; o que não for lista de texto vira lista vazia. */
export function lerBaseDoPainel(v: unknown): BaseDoPainel {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  const ids = (x: unknown) =>
    Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string') : []
  return baseDoPainel({
    decisoesAprovadas: ids(o.decisoes),
    versoesAprovadas: ids(o.telas),
    pendenciasAbertas: ids(o.pendencias),
  })
}

// ---------------------------------------------------------------- conferência

export interface ContextoDoPlanoMestre {
  /** Repositórios do projeto escolhido. */
  repositorios: string[]
  /** telaId → versão aprovada, só das telas sem proposta mais nova (`telaParaADemanda`). */
  telasAprovadas: Map<string, string>
  pendenciasAbertas: { id: string; bloqueia: boolean; texto?: string }[]
}

export const MOTIVO_DA_UMA_COM_PENDENCIA = 'Responda o que está esperando você antes de consolidar.'

/** As telas das demandas sem desenho aprovado no contexto (ou com versão nova esperando o dono), ordenadas. */
export function telasSemDesenho(
  p: Pick<PlanoMestreProposto, 'demandas'>,
  ctx: Pick<ContextoDoPlanoMestre, 'telasAprovadas'>,
): string[] {
  const sem = p.demandas.flatMap((d) => d.telas).filter((t) => !ctx.telasAprovadas.has(t))
  return [...new Set(sem)].sort()
}

/** Problemas em português; [] = válido. */
export function validarPlanoMestre(p: PlanoMestreProposto, ctx: ContextoDoPlanoMestre): string[] {
  const problemas: string[] = []
  const chaves = p.demandas.map((d) => d.chave)
  const vistas = new Set<string>()
  for (const c of chaves) {
    if (vistas.has(c)) problemas.push(`A chave ${c} aparece mais de uma vez.`)
    vistas.add(c)
  }
  const esperadas = p.demandas.map((_, i) => `d${i + 1}`)
  if (esperadas.some((c) => !vistas.has(c))) {
    problemas.push(`As demandas têm de ser numeradas de d1 a d${p.demandas.length}, sem pular.`)
  }
  const titulos = new Set<string>()
  for (const d of p.demandas) {
    const t = normalizado(d.titulo)
    if (titulos.has(t)) problemas.push(`Duas demandas têm o mesmo título: "${d.titulo}".`)
    titulos.add(t)
  }

  for (const d of p.demandas) {
    for (const dep of new Set(d.dependeDe)) {
      if (dep === d.chave) problemas.push(`A demanda ${d.chave} depende dela mesma.`)
      else if (!vistas.has(dep)) {
        problemas.push(`A demanda ${d.chave} depende de ${dep}, que não existe no plano.`)
      }
    }
  }
  if (p.demandas.every((d) => d.dependeDe.length > 0)) {
    problemas.push('Nenhuma demanda pode começar: todas dependem de outra.')
  }
  if (temCiclo(p.demandas)) {
    problemas.push('As dependências entre as demandas formam um ciclo.')
  }

  const telasUsadas = new Set<string>()
  let telaRepetida = false
  for (const d of p.demandas) {
    if (telasSemDesenho({ demandas: [d] }, ctx).length > 0) {
      problemas.push(
        `A demanda ${d.chave} usa uma tela sem desenho aprovado (ou com versão nova esperando você).`,
      )
    }
    for (const t of new Set(d.telas)) {
      if (telasUsadas.has(t)) telaRepetida = true
      telasUsadas.add(t)
    }
    if (!ctx.repositorios.includes(d.repositorioId)) {
      problemas.push(`A demanda ${d.chave} aponta um repositório que não é do projeto.`)
    }
  }
  if (telaRepetida) problemas.push('A mesma tela está em mais de uma demanda.')

  const abertas = new Set(ctx.pendenciasAbertas.map((p) => p.id))
  const aguardadas = new Set<string>()
  for (const d of p.demandas) {
    for (const a of d.aguarda) {
      aguardadas.add(a)
      if (!abertas.has(a)) {
        problemas.push(`A demanda ${d.chave} espera uma pendência que não está aberta.`)
        break
      }
    }
  }
  for (const pend of ctx.pendenciasAbertas) {
    if (pend.bloqueia && !aguardadas.has(pend.id)) {
      const nome = pend.texto !== undefined ? `"${pend.texto}"` : 'que bloqueia'
      problemas.push(`A pendência ${nome} bloqueia e nenhuma demanda espera por ela.`)
    }
  }
  return problemas
}

function temCiclo(demandas: readonly { chave: string; dependeDe: readonly string[] }[]): boolean {
  const deps = new Map(demandas.map((d) => [d.chave, d.dependeDe]))
  const estado = new Map<string, 'visitando' | 'feito'>()
  const visitar = (c: string): boolean => {
    const e = estado.get(c)
    if (e === 'visitando') return true
    if (e === 'feito') return false
    estado.set(c, 'visitando')
    for (const d of deps.get(c) ?? []) {
      // a própria (`d1` → `d1`) já tem o problema dela; dependência inexistente também
      if (d !== c && deps.has(d) && visitar(d)) return true
    }
    estado.set(c, 'feito')
    return false
  }
  return [...deps.keys()].some(visitar)
}

/** `uma` demanda com pendência que bloqueia: o dono responde antes (como no consolidar de hoje). */
export function problemaDaUma(ctx: ContextoDoPlanoMestre): string | null {
  return ctx.pendenciasAbertas.some((p) => p.bloqueia) ? MOTIVO_DA_UMA_COM_PENDENCIA : null
}

/** sha256 do JSON canônico da resposta (plano mestre ou `uma`) com a base do painel (como `hashDoPlano`): o dono aprova isto. */
export function hashDoPlanoMestre(p: RespostaDaConsolidacao, base: BaseDoPainel): string {
  return createHash('sha256')
    .update(
      jsonCanonico({
        plano: p,
        base: baseDoPainel({
          decisoesAprovadas: base.decisoes,
          versoesAprovadas: base.telas,
          pendenciasAbertas: base.pendencias,
        }),
      }),
    )
    .digest('hex')
}

const porChave = (a: string, b: string) =>
  Number(a.slice(1)) - Number(b.slice(1)) || a.localeCompare(b)

/** Kahn estável pela chave (d1 < d2 < …); o que sobrar num ciclo vai no fim, em ordem. */
export function ordemTopologica(
  demandas: readonly { chave: string; dependeDe: readonly string[] }[],
): string[] {
  const chaves = demandas.map((d) => d.chave).sort(porChave)
  const conhecidas = new Set(chaves)
  const faltam = new Map(
    demandas.map((d) => [
      d.chave,
      new Set(d.dependeDe.filter((x) => x !== d.chave && conhecidas.has(x))),
    ]),
  )
  const ordem: string[] = []
  const feitas = new Set<string>()
  for (;;) {
    const proxima = chaves.find(
      (c) => !feitas.has(c) && [...(faltam.get(c) ?? [])].every((d) => feitas.has(d)),
    )
    if (proxima === undefined) break
    ordem.push(proxima)
    feitas.add(proxima)
  }
  return [...ordem, ...chaves.filter((c) => !feitas.has(c))]
}

export interface ResumoDoPlanoMestre {
  decisoes: number
  desenhos: number
  criterios: number
  materiais: number
}

/** "O que vai para a Fábrica" da tela 6. */
export function resumoDoPlanoMestre(
  p: PlanoMestreProposto,
  painel: { decisoes: number; materiais: number },
): ResumoDoPlanoMestre {
  return {
    decisoes: painel.decisoes,
    desenhos: new Set(p.demandas.flatMap((d) => d.telas)).size,
    criterios: p.demandas.reduce((n, d) => n + d.criterios.length, 0),
    materiais: painel.materiais,
  }
}

/** "Começa quando você aprovar" | "Depois da 1 no ar" | "Depois da 2 e da 3 no ar". */
export function rotuloDaLiberacao(d: { dependeDe: readonly number[] }): string {
  const ns = [...new Set(d.dependeDe)].sort((a, b) => a - b).map((n) => `da ${n}`)
  if (ns.length === 0) return 'Começa quando você aprovar'
  const lista = ns.length === 1 ? ns[0] : `${ns.slice(0, -1).join(', ')} e ${ns.at(-1)}`
  return `Depois ${lista} no ar`
}

// ---------------------------------------------------------------- crítica (E15a)

/** Rodadas do crítico desde o último pedido do dono; na terceira com bloqueador, o dono decide. */
export const MAX_RODADAS_DO_CRITICO = 3
/** Gravidade do contrato do crítico (#341) → como a tela 7 chama. */
export const CLASSE_DO_ACHADO = {
  alta: 'bloqueador',
  media: 'importante',
  baixa: 'sugestao',
} as const
export type Gravidade = keyof typeof CLASSE_DO_ACHADO
export type ClasseDoAchado = (typeof CLASSE_DO_ACHADO)[Gravidade]
export const ACOES_NO_ACHADO = ['aceitar_risco', 'corrigir', 'discordar'] as const
export type AcaoNoAchado = (typeof ACOES_NO_ACHADO)[number]
export const ehAcaoNoAchado = (v: unknown): v is AcaoNoAchado =>
  typeof v === 'string' && (ACOES_NO_ACHADO as readonly string[]).includes(v)

const ACOES: Record<ClasseDoAchado, AcaoNoAchado[]> = {
  bloqueador: ['corrigir', 'discordar'],
  importante: ['corrigir', 'aceitar_risco'],
  sugestao: [],
}

export interface DecisaoNoAchado {
  acao: AcaoNoAchado
  nota: string | null
  por: string
  em: Date
}

export interface AchadoNaTela {
  indice: number
  classe: ClasseDoAchado
  gravidade: Gravidade
  titulo: string
  detalhe: string
  /** O texto do achado como o crítico escreveu (o que a decisão guarda). */
  texto: string
  decisao: DecisaoNoAchado | null
  /** bloqueador: corrigir, discordar; importante: corrigir, aceitar_risco; sugestão: nenhuma. */
  acoes: AcaoNoAchado[]
}

/** A crítica guardada, lida de novo pelo contrato; fora dele, nenhuma. */
export function lerCritica(critica: unknown) {
  if (critica === null || critica === undefined) return null
  const lida = respostaDoCriticoSchema.safeParse(critica)
  return lida.success ? lida.data : null
}

/** O veredito da política (#341: só `alta` bloqueia) da crítica guardada; sem crítica, null. */
export function vereditoGuardado(critica: unknown): 'aprovado' | 'ajustar' | null {
  const c = lerCritica(critica)
  return c === null ? null : vereditoDaCritica(c)
}

/** "Novo: X. Y." → título "X.", detalhe "Y." (o "Novo:"/"Persiste:" do histórico sai da tela). */
function dividir(texto: string): { titulo: string; detalhe: string } {
  const limpo = texto.replace(/^\s*(novo|persiste)\s*:\s*/i, '').trim()
  const m = /^(.+?[.!?])(?:\s+([\s\S]*))?$/.exec(limpo)
  if (!m) return { titulo: limpo, detalhe: '' }
  return { titulo: m[1]!.trim(), detalhe: (m[2] ?? '').trim() }
}

export function achadosDaRevisao(
  critica: unknown,
  decisoes: readonly ({ indice: number } & DecisaoNoAchado)[],
): AchadoNaTela[] {
  const c = lerCritica(critica)
  if (c === null) return []
  return c.achados.map((a, indice) => {
    const classe = CLASSE_DO_ACHADO[a.gravidade]
    const d = decisoes.find((x) => x.indice === indice)
    return {
      indice,
      classe,
      gravidade: a.gravidade,
      ...dividir(a.texto),
      texto: a.texto,
      decisao: d ? { acao: d.acao, nota: d.nota, por: d.por, em: d.em } : null,
      acoes: [...ACOES[classe]],
    }
  })
}

export function placar(a: readonly AchadoNaTela[]): {
  bloqueadores: number
  importantes: number
  sugestoes: number
} {
  return {
    bloqueadores: a.filter((x) => x.classe === 'bloqueador').length,
    importantes: a.filter((x) => x.classe === 'importante').length,
    sugestoes: a.filter((x) => x.classe === 'sugestao').length,
  }
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** "O crítico revisou o plano: 1 bloqueador, 2 importantes, 3 sugestões." */
export function mensagemDaCritica(p: ReturnType<typeof placar>): string {
  const partes = [
    p.bloqueadores === 0
      ? 'nenhum bloqueador'
      : plural(p.bloqueadores, 'bloqueador', 'bloqueadores'),
  ]
  if (p.importantes > 0) partes.push(plural(p.importantes, 'importante', 'importantes'))
  if (p.sugestoes > 0) partes.push(plural(p.sugestoes, 'sugestão', 'sugestões'))
  if (partes.length === 1 && p.bloqueadores === 0) partes.push('nada para você decidir')
  return `O crítico revisou o plano: ${partes.join(', ')}.`
}

/** Chave do achado entre versões: o título (sem "Novo:"/"Persiste:"), sem caixa, acento e pontuação. */
export function chaveDoAchado(texto: string): string {
  return normalizado(dividir(texto).titulo)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** As demandas que o achado cita: `d3` ou "demanda 3" → `d3` (ordenadas, sem repetir). */
export function demandasCitadas(texto: string): string[] {
  const achadas = new Set<string>()
  for (const m of normalizado(texto).matchAll(/\b(?:d|demanda\s+)([1-8])\b/g))
    achadas.add(`d${m[1]}`)
  return [...achadas].sort()
}

const PESO: Record<Gravidade, number> = { baixa: 0, media: 1, alta: 2 }

function demandaDoConteudo(conteudo: unknown, chave: string): string | null {
  const ds = (conteudo as { demandas?: unknown } | null)?.demandas
  if (!Array.isArray(ds)) return null
  const d = ds.find((x) => (x as { chave?: unknown } | null)?.chave === chave)
  return d === undefined ? null : jsonCanonico(d)
}

/**
 * Decisões do dono que valem de novo na versão nova (D8, convergência): o achado com a mesma chave que ele aceitou
 * como risco ou de que discordou, com gravidade igual ou menor, e sem mudança nas demandas que o achado cita
 * entre a versão da decisão e a nova. A ação tem de valer para a classe nova; vale a decisão mais nova.
 * `corrigir` nunca é herdado (a correção é conferida pelo crítico).
 */
export function decisoesHerdadas(e: {
  achados: readonly AchadoNaTela[]
  anteriores: readonly {
    revisao: number
    texto: string
    gravidade: Gravidade
    acao: AcaoNoAchado
    conteudo: unknown
  }[]
  conteudoNovo: unknown
}): { indice: number; acao: AcaoNoAchado; nota: string }[] {
  const validas = [...e.anteriores]
    .filter((d) => d.acao === 'aceitar_risco' || d.acao === 'discordar')
    .sort((a, b) => b.revisao - a.revisao)
  const herdadas: { indice: number; acao: AcaoNoAchado; nota: string }[] = []
  for (const a of e.achados) {
    if (a.decisao !== null) continue
    const chave = chaveDoAchado(a.texto)
    const d = validas.find((x) => chaveDoAchado(x.texto) === chave)
    if (!d || PESO[a.gravidade] > PESO[d.gravidade] || !a.acoes.includes(d.acao)) continue
    const citadas = [...new Set([...demandasCitadas(d.texto), ...demandasCitadas(a.texto)])]
    const mudou = citadas.some((c) => {
      const antes = demandaDoConteudo(d.conteudo, c)
      return antes === null || antes !== demandaDoConteudo(e.conteudoNovo, c)
    })
    if (mudou) continue
    herdadas.push({
      indice: a.indice,
      acao: d.acao,
      nota: `Decisão mantida da versão ${d.revisao}.`,
    })
  }
  return herdadas
}

/** Bloqueador fica aberto até o dono discordar ('corrigir' só vale quando a revisão nova chega). */
const bloqueadorAberto = (a: AchadoNaTela) =>
  a.classe === 'bloqueador' && a.decisao?.acao !== 'discordar'
/** Importante fica sem decisão até o dono aceitar como risco ('corrigir' idem). */
const importanteAberto = (a: AchadoNaTela) =>
  a.classe === 'importante' && a.decisao?.acao !== 'aceitar_risco'

export const AVISO_DO_BLOQUEADOR_NA_TERCEIRA =
  'O crítico ainda vê um bloqueador depois de três rodadas. Veja e decida como seguir.'

/**
 * O estado do plano depois da crítica (ou de uma decisão do dono sobre ela): bloqueador aberto antes da 3ª
 * rodada, o `consolidar` refaz sozinho (`em_critica`); na 3ª, o dono decide (com o aviso único); importante sem
 * decisão espera o dono; o resto está pronto para aprovar. Sugestão nunca trava.
 */
export function estadoDepoisDaCritica(e: {
  achados: readonly AchadoNaTela[]
  /** Rodadas já criticadas desde o último pedido do dono, contando esta. */
  rodadasSemODono: number
}): { estado: 'em_critica' | 'espera_o_dono' | 'pronto'; aviso: string | null } {
  if (e.achados.some(bloqueadorAberto)) {
    return e.rodadasSemODono < MAX_RODADAS_DO_CRITICO
      ? { estado: 'em_critica', aviso: null }
      : { estado: 'espera_o_dono', aviso: AVISO_DO_BLOQUEADOR_NA_TERCEIRA }
  }
  if (e.achados.some(importanteAberto)) return { estado: 'espera_o_dono', aviso: null }
  return { estado: 'pronto', aviso: null }
}

/**
 * As rodadas da tela 7 (desde o último pedido do dono: a revisão `inicio` ou `pedido_do_dono` mais nova). Por
 * rodada, vale a revisão mais nova dela (uma inválida refeita fica na mesma rodada).
 */
export function rodadasDoPlano(
  revisoes: readonly {
    numero: number
    rodada: number
    motivo: string
    critica: unknown
    estado: string
  }[],
): { rodada: number; texto: string; atual: boolean }[] {
  const ordem = [...revisoes].sort((a, b) => a.numero - b.numero)
  let inicio = 0
  ordem.forEach((r, i) => {
    if (r.motivo === 'inicio' || r.motivo === 'pedido_do_dono') inicio = i
  })
  const ciclo = ordem.slice(inicio)
  const ultima = ciclo.at(-1)
  return Array.from({ length: MAX_RODADAS_DO_CRITICO }, (_, i) => {
    const rodada = i + 1
    const daRodada = ciclo.filter((r) => r.rodada === rodada).at(-1)
    const atual = daRodada !== undefined && daRodada === ultima
    if (daRodada === undefined) {
      return {
        rodada,
        texto: rodada === MAX_RODADAS_DO_CRITICO ? 'última antes de você' : 'se precisar',
        atual,
      }
    }
    const c = lerCritica(daRodada.critica)
    if (c === null) return { rodada, texto: 'o crítico está revisando', atual }
    const b = c.achados.filter((a) => a.gravidade === 'alta').length
    if (b === 0) return { rodada, texto: 'nenhum bloqueador', atual }
    const nome = plural(b, 'bloqueador', 'bloqueadores')
    return {
      rodada,
      texto: atual
        ? `${nome} ${b === 1 ? 'novo' : 'novos'}`
        : `${nome} · ${b === 1 ? 'resolvido' : 'resolvidos'}`,
      atual,
    }
  })
}

export const PODE_APROVAR = {
  semCritica: 'O crítico ainda não revisou esta versão.',
  bloqueador: 'Há um bloqueador aberto.',
  importantes: 'Decida os importantes: corrigir ou aceitar como risco.',
  painel: 'O painel mudou depois desta versão; consolide de novo.',
  turno: 'Espere o parceiro terminar.',
  aprovado: 'Este plano já foi aprovado.',
  fabrica: 'Ligue a Fábrica 2.0 neste projeto para aprovar.',
  refazendo: 'O parceiro ainda vai refazer o plano.',
  naoPronto: 'Este plano não está pronto para aprovar.',
} as const

/**
 * O dono pode aprovar a revisão? Ela tem de ser a última, criticada (sem crítica, ou só com o bloqueador do
 * crítico, ainda não), sem bloqueador aberto (discordar conta como decidido), com cada importante aceito como
 * risco, sobre o mesmo painel de agora e com o plano `pronto`. Quem aprova confere tudo de novo dentro da transação.
 */
export function podeAprovarPlanoMestre(e: {
  plano: { estado: EstadoDoPlanoMestre }
  revisao: { estado: string; hash: string; base: BaseDoPainel } | null
  ultima: boolean
  baseAgora: BaseDoPainel
  achados: readonly AchadoNaTela[]
  turnoEmCurso: boolean
  moduloFabrica: boolean
  motorV2: boolean
}): { ok: true } | { ok: false; motivo: string } {
  const nao = (motivo: string) => ({ ok: false as const, motivo })
  if (e.plano.estado === 'aprovado') return nao(PODE_APROVAR.aprovado)
  if (!e.moduloFabrica || !e.motorV2) return nao(PODE_APROVAR.fabrica)
  if (e.turnoEmCurso) return nao(PODE_APROVAR.turno)
  const r = e.revisao
  const criticada =
    r !== null &&
    e.ultima &&
    (r.estado === 'criticada' ||
      (r.estado === 'validada' && e.achados.some((a) => a.classe === 'bloqueador')))
  if (!criticada) return nao(PODE_APROVAR.semCritica)
  if (e.achados.some(bloqueadorAberto)) return nao(PODE_APROVAR.bloqueador)
  if (e.achados.some(importanteAberto)) return nao(PODE_APROVAR.importantes)
  if (!mesmaBase(r.base, e.baseAgora)) return nao(PODE_APROVAR.painel)
  // só o plano `pronto`: em crítica há rodada (ou pedido de correção) pendente; os outros não vão à Fábrica
  if (e.plano.estado === 'em_critica' || e.plano.estado === 'consolidando') {
    return nao(PODE_APROVAR.refazendo)
  }
  if (e.plano.estado !== 'pronto') return nao(PODE_APROVAR.naoPronto)
  return { ok: true }
}

// ---------------------------------------------------------------- vez do plano mestre

/** Plano inválido seguido: na terceira, o parceiro para e o dono decide. */
export const MAX_INVALIDAS_SEGUIDAS = 3
export const AVISO_DAS_INVALIDAS =
  'Não consegui fechar um plano válido em três tentativas. Veja os problemas e me diga como seguir.'
export const AVISO_DAS_FALHAS_DO_PLANO =
  'Não consegui montar o plano: o parceiro falhou três vezes seguidas. Peça de novo quando quiser.'
export const AVISO_DAS_FALHAS_DO_CRITICO =
  'O crítico falhou três vezes seguidas ao revisar o plano. Peça a revisão de novo quando quiser.'

export type VezDoPlanoMestre =
  | { tipo: 'consolidar'; motivo: MotivoDaConsolidacao }
  | { tipo: 'criticar_plano'; revisaoId: string }
  | { tipo: 'avisar_dono'; texto: string }

/**
 * A vez do plano mestre da ideia (um turno do Estúdio por ideia por vez). `consolidando` = o dono pediu (ou pediu
 * de novo) e o turno ainda não respondeu; `em_critica` = há uma revisão desta rodada: inválida, o parceiro refaz
 * até 3 seguidas; válida, a vez é do crítico (E15a), e o bloqueador dele faz o parceiro refazer até a 3ª rodada. Falha recente espera o recuo; 3 falhas seguidas (ou 3
 * inválidas) avisam o dono uma vez, e quem chama deixa o plano esperando o dono.
 */
export function vezDoPlanoMestre(
  f: {
    estado: EstadoDoPlanoMestre
    turnoEmCurso: boolean
    revisao: { id: string; estado: string; critica: 'aprovado' | 'ajustar' | null } | null
    pedidoDoDono: boolean
    /** Revisões inválidas seguidas desde o pedido do dono (ou desde o último aviso). */
    invalidasSeguidas: number
    rodadasSemODono: number
    ultimoTurno: FotoDaIdeia['ultimoTurno']
    /** Turnos `consolidar` que falharam seguidos desde o último aviso ou fala do dono. */
    falhasSeguidas: number
    ultimoAvisoEm: Date | null
    /** O último turno do plano foi do crítico (`criticar_plano`): o aviso das falhas fala dele. */
    falhouOCritico?: boolean
  },
  agora: Date,
): VezDoPlanoMestre | null {
  if (f.estado !== 'consolidando' && f.estado !== 'em_critica') return null
  if (f.turnoEmCurso) return null
  // avisa uma vez: já houve aviso depois do último turno
  const avisar = (texto: string): VezDoPlanoMestre | null =>
    f.ultimoAvisoEm !== null && f.ultimoAvisoEm.getTime() >= (f.ultimoTurno?.em.getTime() ?? 0)
      ? null
      : { tipo: 'avisar_dono', texto }
  const t = f.ultimoTurno
  if (f.falhasSeguidas >= MAX_FALHAS_SEGUIDAS) {
    return avisar(f.falhouOCritico ? AVISO_DAS_FALHAS_DO_CRITICO : AVISO_DAS_FALHAS_DO_PLANO)
  }
  if (t?.falhou && t.tentarDepoisDe !== null && t.tentarDepoisDe > agora) return null
  if (f.pedidoDoDono) return { tipo: 'consolidar', motivo: 'pedido_do_dono' }
  if (f.estado === 'consolidando') return { tipo: 'consolidar', motivo: 'inicio' }
  if (f.revisao?.estado === 'invalida') {
    if (f.invalidasSeguidas >= MAX_INVALIDAS_SEGUIDAS) return avisar(AVISO_DAS_INVALIDAS)
    return { tipo: 'consolidar', motivo: 'plano_invalido' }
  }
  // revisão válida: sem crítica, a vez é do crítico; com bloqueador (só `alta`, #341), o parceiro refaz até a 3ª
  // rodada e depois o dono decide; criticada (sem bloqueador aberto), nada sozinho
  if (f.revisao?.estado === 'validada') {
    if (f.revisao.critica === null) return { tipo: 'criticar_plano', revisaoId: f.revisao.id }
    if (f.revisao.critica === 'ajustar') {
      if (f.rodadasSemODono < MAX_RODADAS_DO_CRITICO) {
        return { tipo: 'consolidar', motivo: 'ajuste_do_critico' }
      }
      return avisar(AVISO_DO_BLOQUEADOR_NA_TERCEIRA)
    }
  }
  return null
}

// ---------------------------------------------------------------- aprovação e liberação (E14a)

export type TocaDoPlano = z.infer<typeof tocaSchema>

/** Uma filha do plano mestre como a aprovação a abre (`abrirDemanda`), em ordem topológica. */
export interface FilhaParaAbrir {
  chave: string
  /** 1, 2, 3…: a posição na ordem topológica ("Parte N de M"). */
  ordem: number
  titulo: string
  descricao: string
  nivel: 'vai_sozinho' | 'aprovar_desenho'
  repositorioId: string
  temTela: boolean
  /** Ids de `TelaDoCanvas`. */
  telas: string[]
  /** Chaves de outras filhas. */
  dependeDe: string[]
  /** Ids das pendências da ideia que a seguram. */
  aguarda: string[]
  criterios: string[]
  foraDoEscopo: string[]
  /** O escopo aprovado que a política das filhas confere (`aprovavelPeloPlanoMestre`). */
  escopo: { repositorios: string[]; toca: TocaDoPlano }
  liberadaNaAprovacao: boolean
}

const itens = (titulo: string, lista: readonly string[]) =>
  `${titulo}:\n${lista.map((t) => `- ${t}`).join('\n')}`

/** Cabeça + meio + pé, cortando o meio (o painel da ideia) para caber em MAX_DESCRICAO. */
function caber(cabeca: string, meio: string, pe: string): string {
  const total = `${cabeca}${meio}${pe}`
  if (total.length <= MAX_DESCRICAO) return total
  const espaco = MAX_DESCRICAO - cabeca.length - pe.length - 1
  if (espaco <= 0) return `${total.slice(0, MAX_DESCRICAO - 1)}…`
  return `${cabeca}${meio.slice(0, espaco)}…${pe}`
}

/**
 * As filhas que a aprovação do plano mestre abre (decisão 9): em ordem topológica; nível `vai_sozinho` (decisão 3)
 * ou, pedido de cliente, o nível da ideia; a descrição com o objetivo, os critérios, o fora do escopo, o painel da
 * ideia (só as pendências desta filha) e os riscos aceitos pelo dono. Nasce liberada quem não depende de nenhuma
 * outra e não espera nenhuma pendência aberta.
 */
export function filhasDaAprovacao(e: {
  plano: PlanoMestreProposto
  tituloDaIdeia: string
  pedidoDoCliente: boolean
  nivelDaIdeia: 'vai_sozinho' | 'aprovar_desenho'
  decisoesAprovadas: string[]
  materiais: string[]
  /** Textos dos importantes aceitos como risco. */
  riscosAceitos: string[]
  pendenciasAbertas: { id: string; texto: string }[]
}): FilhaParaAbrir[] {
  const ordem = ordemTopologica(e.plano.demandas)
  const porChave = new Map(e.plano.demandas.map((d) => [d.chave, d]))
  const abertas = new Map(e.pendenciasAbertas.map((p) => [p.id, p.texto]))
  const total = ordem.length
  return ordem.map((chave, i) => {
    const d = porChave.get(chave)!
    const n = i + 1
    const blocos = [
      `Parte ${n} de ${total} do plano mestre "${e.tituloDaIdeia}".`,
      `Objetivo: ${d.objetivo}`,
      itens('Critérios de aceite', d.criterios),
    ]
    if (d.foraDoEscopo.length > 0) blocos.push(itens('Fora do escopo', d.foraDoEscopo))
    const meio = descricaoDaIdeia({
      decisoes: e.decisoesAprovadas,
      pendencias: d.aguarda.map((a) => abertas.get(a)).filter((t): t is string => t !== undefined),
      materiais: e.materiais,
    })
    const pe =
      e.riscosAceitos.length > 0 ? `\n\n${itens('Riscos aceitos pelo dono', e.riscosAceitos)}` : ''
    return {
      chave,
      ordem: n,
      titulo: d.titulo,
      descricao: caber(`${blocos.join('\n\n')}\n\n`, meio, pe),
      nivel: e.pedidoDoCliente ? e.nivelDaIdeia : 'vai_sozinho',
      repositorioId: d.repositorioId,
      temTela: d.telas.length > 0,
      telas: [...d.telas],
      dependeDe: [...d.dependeDe],
      aguarda: [...d.aguarda],
      criterios: [...d.criterios],
      foraDoEscopo: [...d.foraDoEscopo],
      escopo: { repositorios: [d.repositorioId], toca: { ...d.toca } },
      liberadaNaAprovacao: d.dependeDe.length === 0 && !d.aguarda.some((a) => abertas.has(a)),
    }
  })
}

/** Uma filha de plano mestre aprovado, como a liberação a vê. */
export interface FilhaNaFoto {
  id: string
  ordem: number
  liberadaEm: Date | null
  encerrada: string | null
  noArEm: Date | null
  /** Ids de demandas do mesmo plano. */
  dependeDe: string[]
  /** Ids de pendências da ideia. */
  aguardaDecisao: string[]
}

export interface Liberacao {
  id: string
  dependencias: { demandaId: string; noArEm: Date }[]
  pendencias: string[]
  /** Dependências encerradas sem ir ao ar que o dono deixou para trás ao retomar a etapa (Ruling 24). */
  seguiuSem?: string[]
}

/**
 * Liberação condicionada (decisão 10, D77): a filha ainda não liberada e não encerrada é liberada quando cada
 * dependência está no ar (`noArEm`) e nenhuma pendência que ela aguarda está aberta. De mão única: quem já foi
 * liberada nunca volta, e quem chama só grava as que esta regra devolve. `descontadas`: as filhas encerradas sem ir
 * ao ar que o dono deixou para trás ao retomar a etapa do roteiro (Ruling 24); como dependência, contam cumpridas.
 */
export function liberacoes(
  filhas: readonly FilhaNaFoto[],
  pendenciasAbertas: ReadonlySet<string>,
  descontadas: ReadonlySet<string> = new Set(),
): Liberacao[] {
  const porId = new Map(filhas.map((f) => [f.id, f]))
  const r: Liberacao[] = []
  for (const f of [...filhas].sort((a, b) => a.ordem - b.ordem)) {
    if (f.liberadaEm !== null || f.encerrada !== null) continue
    const deps = f.dependeDe.map((id) => porId.get(id))
    const cumprida = (d: FilhaNaFoto | undefined) =>
      d !== undefined && (d.noArEm !== null || descontadas.has(d.id))
    if (!deps.every(cumprida)) continue
    if (f.aguardaDecisao.some((p) => pendenciasAbertas.has(p))) continue
    const seguiuSem = deps.filter((d) => d!.noArEm === null).map((d) => d!.id)
    r.push({
      id: f.id,
      dependencias: deps
        .filter((d) => d!.noArEm !== null)
        .map((d) => ({ demandaId: d!.id, noArEm: d!.noArEm! })),
      pendencias: [...f.aguardaDecisao],
      ...(seguiuSem.length > 0 ? { seguiuSem } : {}),
    })
  }
  return r
}

export type Seguranca =
  | { tipo: 'dependencia'; ordem: number[] }
  | { tipo: 'pendencia'; ids: string[] }
  | { tipo: 'encerrada_sem_ar'; ordem: number }

/**
 * O que segura a filha ainda não liberada (tela 6 e o cartão do Decidir): uma anterior encerrada sem ir ao ar
 * (Pergunta 7: espera o dono, nada libera sozinho), as anteriores que ainda não estão no ar ou as pendências
 * abertas. Liberada, encerrada ou pronta para o próximo ciclo: null.
 */
export function seguradaPor(
  f: FilhaNaFoto,
  filhas: readonly FilhaNaFoto[],
  pendenciasAbertas: ReadonlySet<string>,
): Seguranca | null {
  if (f.liberadaEm !== null || f.encerrada !== null) return null
  const porId = new Map(filhas.map((x) => [x.id, x]))
  const deps = f.dependeDe
    .map((id) => porId.get(id))
    .filter((d): d is FilhaNaFoto => d !== undefined)
    .sort((a, b) => a.ordem - b.ordem)
  const morta = deps.find((d) => d.encerrada !== null && d.noArEm === null)
  if (morta) return { tipo: 'encerrada_sem_ar', ordem: morta.ordem }
  const faltam = deps.filter((d) => d.noArEm === null).map((d) => d.ordem)
  if (faltam.length > 0 || deps.length < f.dependeDe.length) {
    return { tipo: 'dependencia', ordem: faltam }
  }
  const ids = f.aguardaDecisao.filter((p) => pendenciasAbertas.has(p))
  if (ids.length > 0) return { tipo: 'pendencia', ids }
  return null
}

// ---------------------------------------------------------------- andamento das filhas (E14b, tela 6 depois de aprovado)

export type AndamentoDaFilha =
  | { tipo: 'no_ar'; rotulo: 'No ar' }
  | { tipo: 'na_fabrica'; rotulo: 'Na Fábrica' }
  | { tipo: 'encerrada'; rotulo: 'Encerrada sem ir ao ar' }
  | { tipo: 'esperando' | 'espera_pendencia' | 'espera_voce'; rotulo: string }

/**
 * O estado vivo de uma filha no lugar do rótulo da liberação: "No ar", "Na Fábrica", "Depois da 1 no ar",
 * "Espera: <pendência>" ou "Espera você: a demanda 1 foi encerrada sem ir ao ar" (Pergunta 7).
 */
export function andamentoDaFilha(
  f: FilhaNaFoto,
  filhas: readonly FilhaNaFoto[],
  pendenciasAbertas: ReadonlySet<string>,
  textoDaPendencia: ReadonlyMap<string, string>,
): AndamentoDaFilha {
  if (f.noArEm !== null) return { tipo: 'no_ar', rotulo: 'No ar' }
  if (f.encerrada !== null) return { tipo: 'encerrada', rotulo: 'Encerrada sem ir ao ar' }
  if (f.liberadaEm !== null) return { tipo: 'na_fabrica', rotulo: 'Na Fábrica' }
  const s = seguradaPor(f, filhas, pendenciasAbertas)
  if (s?.tipo === 'encerrada_sem_ar') {
    return {
      tipo: 'espera_voce',
      rotulo: `Espera você: a demanda ${s.ordem} foi encerrada sem ir ao ar`,
    }
  }
  if (s?.tipo === 'pendencia') {
    const textos = s.ids.map((id) => textoDaPendencia.get(id) ?? 'uma pendência')
    return { tipo: 'espera_pendencia', rotulo: `Espera: ${textos.join('; ')}` }
  }
  const ordem = new Map(filhas.map((x) => [x.id, x.ordem]))
  return {
    tipo: 'esperando',
    rotulo:
      s === null
        ? 'Começa em instantes'
        : rotuloDaLiberacao({
            dependeDe: s.ordem.length > 0 ? s.ordem : f.dependeDe.map((d) => ordem.get(d) ?? 0),
          }),
  }
}

/** Pendência que segura filhas do plano (painel): "bloqueia a demanda 4 do plano" / "…as demandas 2 e 4…". */
export function rotuloDaPendenciaNoPlano(ordens: readonly number[]): string | null {
  const ns = [...new Set(ordens)].sort((a, b) => a - b)
  if (ns.length === 0) return null
  if (ns.length === 1) return `bloqueia a demanda ${ns[0]} do plano`
  return `bloqueia as demandas ${ns.slice(0, -1).join(', ')} e ${ns.at(-1)} do plano`
}
