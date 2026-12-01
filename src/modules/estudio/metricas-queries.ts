/**
 * Leitura das métricas do Estúdio (E21): turnos e execuções que já existem, só das ideias que o leitor vê
 * (`podeVerIdeia`: o SQL filtra pelo escopo e cada ideia é conferida de novo antes de entrar na conta). O
 * executor vem da `ContaDeExecucao` da `conta`; sem conta, o executor gravado (execução) ou nenhum (turno).
 */
import type { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { moduloAtivo } from '@/lib/modulos'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import {
  montarMetricasDoEstudio,
  type ExecucaoMedida,
  type ExecutorMedido,
  type MetricasDoEstudio,
  type TurnoMedido,
} from './metricas'
import { podeVerIdeia } from './model'
import { ideiasDoLeitor } from './queries'
import { lerFerramentasDoTurno } from './turno'

const DIA_MS = 24 * 60 * 60_000
const EXECUTORES: readonly string[] = ['claude', 'codex', 'agy', 'conteiner']

const SEM_METRICAS = (dias: 7 | 30): MetricasDoEstudio => ({
  dias,
  porIdeia: [],
  porModelo: [],
  porFerramenta: [],
  porFinalidade: [],
})

interface Recorte {
  turnos: Prisma.TurnoDePlanejamentoWhereInput
  execucoes: Prisma.ExecucaoOperacionalWhereInput
}

/** Lê turnos, execuções e ideias do recorte e monta as métricas só com as ideias que o leitor vê. */
async function medir(
  leitor: Awaited<ReturnType<typeof escopoDoLeitor>>,
  recorte: Recorte,
  dias: 7 | 30,
): Promise<MetricasDoEstudio> {
  const [turnos, execucoes, contas] = await Promise.all([
    db.turnoDePlanejamento.findMany({
      where: recorte.turnos,
      select: {
        id: true,
        ideiaId: true,
        demandaId: true,
        finalidade: true,
        conta: true,
        modelo: true,
        tokens: true,
        ferramentas: true,
        iniciadoEm: true,
        encerradoEm: true,
        demanda: { select: { ideiaId: true } },
      },
    }),
    db.execucaoOperacional.findMany({
      where: recorte.execucoes,
      select: {
        id: true,
        conta: true,
        executor: true,
        modelo: true,
        tokens: true,
        iniciadaEm: true,
        encerradaEm: true,
        etapa: {
          select: {
            revisao: {
              select: { plano: { select: { demanda: { select: { id: true, ideiaId: true } } } } },
            },
          },
        },
      },
    }),
    db.contaDeExecucao.findMany({ select: { chave: true, executor: true } }),
  ])
  const executorDa = new Map(contas.map((c) => [c.chave, c.executor]))
  const ideiaDaDemanda = new Map<string, string>()
  for (const t of turnos) {
    if (t.demandaId && t.demanda?.ideiaId) ideiaDaDemanda.set(t.demandaId, t.demanda.ideiaId)
  }
  for (const x of execucoes) {
    const d = x.etapa.revisao.plano.demanda
    if (d.ideiaId) ideiaDaDemanda.set(d.id, d.ideiaId)
  }
  const ids = [
    ...new Set([
      ...turnos.flatMap((t) => (t.ideiaId ? [t.ideiaId] : [])),
      ...ideiaDaDemanda.values(),
    ]),
  ]
  const ideias =
    ids.length === 0
      ? []
      : await db.ideia.findMany({
          where: { id: { in: ids } },
          select: { id: true, titulo: true, clienteId: true, projetoId: true },
        })
  // só o que o leitor vê tem título: o resto fica fora de toda conta (ideia, modelo, finalidade e ferramenta)
  const titulos = new Map(
    ideias.filter((i) => podeVerIdeia(i, leitor)).map((i) => [i.id, i.titulo]),
  )

  const executorDoTurno = (conta: string | null): ExecutorMedido | null => {
    const e = conta === null ? undefined : executorDa.get(conta)
    return e !== undefined && EXECUTORES.includes(e) ? (e as ExecutorMedido) : null
  }
  const medidos: TurnoMedido[] = turnos.map((t) => {
    const f = lerFerramentasDoTurno(t.ferramentas)
    return {
      id: t.id,
      ideiaId: t.ideiaId,
      demandaId: t.demandaId,
      finalidade: t.finalidade,
      executor: executorDoTurno(t.conta),
      modelo: t.modelo,
      tokens: t.tokens,
      iniciadoEm: t.iniciadoEm,
      encerradoEm: t.encerradoEm!,
      ferramentas: f.chamadas.map((c) => ({ nome: c.nome, ms: c.ms ?? null })),
      doCli: f.web ? (f.doCli ?? {}) : {},
    }
  })
  const execucoesMedidas: ExecucaoMedida[] = execucoes.map((x) => ({
    id: x.id,
    demandaId: x.etapa.revisao.plano.demanda.id,
    executor: (x.conta === null ? undefined : executorDa.get(x.conta)) ?? x.executor,
    modelo: x.modelo,
    tokens: x.tokens,
    iniciadaEm: x.iniciadaEm,
    encerradaEm: x.encerradaEm!,
  }))
  return montarMetricasDoEstudio(
    { turnos: medidos, execucoes: execucoesMedidas, ideiaDaDemanda, titulos },
    dias,
  )
}

/** Tempo e tokens por ideia, modelo, ferramenta e finalidade na janela de 7 ou 30 dias (até `agora`). */
export async function obterMetricasDoEstudio(
  s: Sujeito,
  dias: 7 | 30,
  agora: Date,
): Promise<MetricasDoEstudio> {
  exigirPermissao(s, 'desenvolvimento.ler')
  if (!moduloAtivo('estudio')) return SEM_METRICAS(dias)
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const daIdeia: Prisma.IdeiaWhereInput = ideiasDoLeitor(leitor)
  const janela = { gte: new Date(agora.getTime() - dias * DIA_MS), lte: agora }
  return medir(
    leitor,
    {
      turnos: {
        encerradoEm: janela,
        OR: [{ ideia: { is: daIdeia } }, { demanda: { is: { ideia: { is: daIdeia } } } }],
      },
      execucoes: {
        encerradaEm: janela,
        etapa: { revisao: { plano: { demanda: { ideia: { is: daIdeia } } } } },
      },
    },
    dias,
  )
}

/** O gasto de uma ideia desde o começo (conversa, filhas e execuções), ou `null` sem acesso (sem dizer que existe). */
export async function metricasDaIdeia(
  s: Sujeito,
  ideiaId: string,
): Promise<{ tempoMs: number; tokens: number | null; semMedida: number } | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  if (!moduloAtivo('estudio')) return null
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { id: true, clienteId: true, projetoId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const m = await medir(
    leitor,
    {
      turnos: {
        encerradoEm: { not: null },
        OR: [{ ideiaId }, { demanda: { is: { ideiaId } } }],
      },
      execucoes: {
        encerradaEm: { not: null },
        etapa: { revisao: { plano: { demanda: { ideiaId } } } },
      },
    },
    30,
  )
  const daIdeia = m.porIdeia.find((i) => i.ideiaId === ideiaId)
  return daIdeia
    ? { tempoMs: daIdeia.tempoMs, tokens: daIdeia.tokens, semMedida: daIdeia.semMedida }
    : { tempoMs: 0, tokens: null, semMedida: 0 }
}
