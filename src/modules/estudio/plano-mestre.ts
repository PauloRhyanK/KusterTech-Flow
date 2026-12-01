/**
 * Regras puras do plano mestre (P2, E13a): a conferência determinística do que o turno `consolidar` propõe, o
 * hash do conteúdo exato que o dono aprova, a base do painel que deixa uma revisão desatualizada e a vez dos
 * turnos do plano mestre. O agente só propõe; o service lê, decide aqui e grava.
 */
import { createHash } from 'node:crypto'
import { normalizado } from '@/modules/conhecimento/extracao'
import { jsonCanonico } from '@/modules/demandas/transicoes'
import { MAX_FALHAS_SEGUIDAS } from '@/modules/fabrica-operacao/turnos'
import type { PlanoMestreProposto, RespostaDaConsolidacao } from './contrato'
import type { FotoDaIdeia } from './model'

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
    if (d.telas.some((t) => !ctx.telasAprovadas.has(t))) {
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

// ---------------------------------------------------------------- vez do plano mestre

/** Plano inválido seguido: na terceira, o parceiro para e o dono decide. */
export const MAX_INVALIDAS_SEGUIDAS = 3
export const AVISO_DAS_INVALIDAS =
  'Não consegui fechar um plano válido em três tentativas. Veja os problemas e me diga como seguir.'
export const AVISO_DAS_FALHAS_DO_PLANO =
  'Não consegui montar o plano: o parceiro falhou três vezes seguidas. Peça de novo quando quiser.'

export type VezDoPlanoMestre =
  | { tipo: 'consolidar'; motivo: MotivoDaConsolidacao }
  | { tipo: 'criticar_plano'; revisaoId: string }
  | { tipo: 'avisar_dono'; texto: string }

/**
 * A vez do plano mestre da ideia (um turno do Estúdio por ideia por vez). `consolidando` = o dono pediu (ou pediu
 * de novo) e o turno ainda não respondeu; `em_critica` = há uma revisão desta rodada: inválida, o parceiro refaz
 * até 3 seguidas; válida, a vez é do crítico (E15a). Falha recente espera o recuo; 3 falhas seguidas (ou 3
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
  if (f.falhasSeguidas >= MAX_FALHAS_SEGUIDAS) return avisar(AVISO_DAS_FALHAS_DO_PLANO)
  if (t?.falhou && t.tentarDepoisDe !== null && t.tentarDepoisDe > agora) return null
  if (f.pedidoDoDono) return { tipo: 'consolidar', motivo: 'pedido_do_dono' }
  if (f.estado === 'consolidando') return { tipo: 'consolidar', motivo: 'inicio' }
  if (f.revisao?.estado === 'invalida') {
    if (f.invalidasSeguidas >= MAX_INVALIDAS_SEGUIDAS) return avisar(AVISO_DAS_INVALIDAS)
    return { tipo: 'consolidar', motivo: 'plano_invalido' }
  }
  // revisão válida: a crítica (E15a) decide o que vem depois
  return null
}
