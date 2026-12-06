/**
 * A Fábrica e as filhas do plano mestre (E14b, Task 22): só a filha liberada planeja; o pacote leva o escopo
 * aprovado; a política do plano mestre aprova a filha dentro do escopo sem o dono (decisão 3). Dados fictícios.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { aprovarPlanoMestre } from '@/modules/estudio/plano-mestre-service'
import {
  pegarTurno,
  receberResultadoDoTurno,
  type PacoteDoTurno,
} from '@/modules/fabrica-operacao/planejamento'
import { planoPronto, type PlanoPronto } from './estudio-aprovacao-cenario'
import { min, prepararAmbiente, type Ambiente } from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-fabrica-plano-mestre@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

async function aprovado(o: { cliente?: boolean } = {}) {
  const p = await planoPronto(a)
  if (o.cliente)
    await db.ideia.update({ where: { id: p.ideiaId }, data: { pedidoDoCliente: true } })
  const { demandas } = await aprovarPlanoMestre(
    a.admin,
    p.ideiaId,
    { revisaoId: p.revisaoId, hash: p.hash },
    min(0),
  )
  return { p, ids: demandas.map((d) => d.id) }
}

const responder = (turnoId: string, modelo: string, saida: unknown, agora: Date) =>
  receberResultadoDoTurno(
    a.workerId,
    { idExterno: randomUUID(), turnoId, geracao: 1, resultado: { tipo: 'turno', modelo, saida } },
    agora,
  )

/** O plano da d1 do protótipo: os critérios aprovados (e um a mais) e uma etapa de migração (toca: migracao). */
const planoDaD1 = (
  p: PlanoPronto,
  o: { criterios?: string[]; arquivos?: string[]; risco?: string } = {},
) => ({
  tipo: 'plano',
  resumo: 'Plano da agenda.',
  conteudo: {
    objetivo: 'A agenda guarda os horários e mostra os livres.',
    entregas: ['Agenda'],
    foraDoEscopo: ['Pagamento da consulta.'],
    riscos: [],
    criterios: o.criterios ?? [...p.plano.demandas[0]!.criterios, 'Lint e tipos passam.'],
    suposicoes: [],
    estimativa: { etapas: 1, horas: 2, cota: 'baixa' },
    triagem: { risco: o.risco ?? 'medio' },
    reutilizacao: [],
    decisoes: [],
  },
  etapas: [
    {
      chave: 'agenda',
      tipo: 'implementacao',
      papel: 'engenheiro',
      instrucoes: 'Crie a agenda.',
      verificacao: 'pnpm test',
      repositorioId: a.repositorioId,
      arquivos: o.arquivos ?? ['prisma/schema.prisma', 'prisma/migrations/**', 'src/agenda/**'],
      dependeDe: [],
      prioridade: 0,
    },
  ],
})

const MEDIO = {
  veredito: 'aprovado',
  resumo: '',
  achados: [{ gravidade: 'media', texto: 'Sem índice por data; pode ficar lento.' }],
}
const ALTO = {
  veredito: 'ajustar',
  resumo: '',
  achados: [{ gravidade: 'alta', texto: 'A migração apaga a tabela de horários.' }],
}

/** Planeja e critica a filha liberada; devolve a última revisão do plano dela. */
async function planejarECriticar(
  p: PlanoPronto,
  demandaId: string,
  plano: unknown,
  critica: unknown,
  t0: number,
) {
  const t1 = await pegarTurno(a.workerId, min(t0))
  expect(t1).toMatchObject({ finalidade: 'planejar' })
  expect(await responder(t1!.execucaoId, 'opus', plano, min(t0 + 1))).toBe('aplicado')
  const t2 = await pegarTurno(a.workerId, min(t0 + 2))
  expect(t2).toMatchObject({ finalidade: 'criticar' })
  expect(await responder(t2!.execucaoId, 'sonnet', critica, min(t0 + 3))).toBe('aplicado')
  return db.revisaoDoPlano.findFirstOrThrow({
    where: { plano: { demandaId } },
    orderBy: { numero: 'desc' },
  })
}

const ultimaMensagem = async (demandaId: string) =>
  (
    await db.mensagemDoPlanejamento.findFirstOrThrow({
      where: { demandaId },
      orderBy: { seq: 'desc' },
    })
  ).texto

describe('a Fábrica e as filhas do plano mestre (E14b)', () => {
  test('filha não liberada não recebe turno de planejamento; a liberada recebe com o plano mestre', async () => {
    const { p, ids } = await aprovado()
    const t = await pegarTurno(a.workerId, min(1))
    expect(t).toMatchObject({ finalidade: 'planejar' })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.demandaId).toBe(ids[0])
    expect(t!.planejamento!.planoMestre).toEqual({
      parte: 1,
      total: 4,
      criterios: p.plano.demandas[0]!.criterios,
      foraDoEscopo: ['Pagamento da consulta.'],
      repositorios: [a.repositorioId],
      toca: p.plano.demandas[0]!.toca,
      anteriores: [],
    })
    // d2, d3 e d4 esperam: nenhum turno para elas
    await db.turnoDePlanejamento.update({
      where: { id: t!.execucaoId },
      data: { encerradoEm: min(2), reservaExpiraEm: null },
    })
    await db.demanda.update({ where: { id: ids[0] }, data: { encerrada: 'cancelada' } })
    expect(await pegarTurno(a.workerId, min(3))).toBeNull()
  })

  test('a filha liberada leva as anteriores (título e se estão no ar)', async () => {
    const { ids } = await aprovado()
    await db.demanda.update({
      where: { id: ids[0] },
      data: { encerrada: 'concluida', noArEm: min(1) },
    })
    await db.demanda.update({ where: { id: ids[1] }, data: { liberadaEm: min(2) } })
    const t = await pegarTurno(a.workerId, min(3))
    expect(t!.planejamento!.planoMestre).toMatchObject({
      parte: 2,
      total: 4,
      anteriores: [{ titulo: 'Agenda e horários livres', noAr: true }],
    })
  })

  test('demanda comum segue igual (sem plano mestre no pacote)', async () => {
    await db.demanda.create({
      data: {
        projetoId: a.portal,
        repositorioId: a.repositorioId,
        titulo: 'Relatório de custos',
        nivel: 'VAI_SOZINHO',
        motor: 'v2',
        temTela: false,
        origem: 'FLOW',
        etapas: MODELO_PADRAO as never,
        etapaAtual: 'recebida',
      } as never,
    })
    const t = await pegarTurno(a.workerId, min(1))
    expect(t).toMatchObject({ finalidade: 'planejar' })
    expect(t!.planejamento!.planoMestre).toBeUndefined()
    expect(t!.planejamento!.estudio).toBeNull()
  })

  test('crítica aprovada de filha dentro do escopo aprova pela política do plano mestre e grava politica plano_mestre', async () => {
    const { p, ids } = await aprovado()
    const r = await planejarECriticar(p, ids[0]!, planoDaD1(p), MEDIO, 1)
    expect(r).toMatchObject({
      estado: 'aprovada',
      aprovadaPelaPolitica: true,
      politica: 'plano_mestre',
      aprovadaPorId: null,
    })
    // o achado médio fica como risco na crítica, visível na demanda
    expect(JSON.stringify(r.critica)).toContain('Sem índice por data')
    expect(await ultimaMensagem(ids[0]!)).toBe(
      'Aprovei a versão 1 pela política do plano mestre aprovado (dentro do escopo, sem bloqueador) e comecei. Aprovado pelo plano mestre com 1 risco médio: Sem índice por data; pode ficar lento.',
    )
    expect(await db.etapaOperacional.count({ where: { revisaoId: r.id } })).toBe(1)
  })

  test('filha de pedido de cliente vai ao dono', async () => {
    const { p, ids } = await aprovado({ cliente: true })
    const r = await planejarECriticar(p, ids[0]!, planoDaD1(p), MEDIO, 1)
    expect(r).toMatchObject({ estado: 'criticada', aprovadaPelaPolitica: false, politica: null })
    expect(await ultimaMensagem(ids[0]!)).toBe(
      'O plano (versão 1) passou pela crítica e está pronto para você aprovar.',
    )
  })

  test('filha com critério faltando vai ao dono com a mensagem de hoje', async () => {
    const { p, ids } = await aprovado()
    const r = await planejarECriticar(
      p,
      ids[0]!,
      planoDaD1(p, { criterios: ['Horário marcado some da lista na hora.'] }),
      MEDIO,
      1,
    )
    expect(r.estado).toBe('criticada')
    expect(await ultimaMensagem(ids[0]!)).toBe(
      'O plano (versão 1) passou pela crítica e está pronto para você aprovar.',
    )
  })

  test('arquivo sensível não declarado no plano mestre vai ao dono', async () => {
    const { p, ids } = await aprovado()
    const r = await planejarECriticar(
      p,
      ids[0]!,
      planoDaD1(p, { arquivos: ['src/agenda/**', '.github/workflows/ci.yml'] }),
      MEDIO,
      1,
    )
    expect(r.estado).toBe('criticada')
  })

  test('bloqueador da filha refaz até 3 versões e depois fica para o dono aprovar assim mesmo ou ajustar', async () => {
    const { p, ids } = await aprovado()
    let t0 = 1
    for (let i = 0; i < 3; i++) {
      await planejarECriticar(p, ids[0]!, planoDaD1(p), ALTO, t0)
      t0 += 4
    }
    expect(await pegarTurno(a.workerId, min(t0))).toBeNull()
    expect(await ultimaMensagem(ids[0]!)).toMatch(
      /O crítico ainda vê problemas na versão 3.*Você pode aprovar assim mesmo/,
    )
    // a política não aprova sozinha o que o crítico reprovou: a versão espera o dono
    expect(
      await db.revisaoDoPlano.count({
        where: { plano: { demandaId: ids[0]! }, estado: 'criticada' },
      }),
    ).toBe(1)
    expect(
      await db.revisaoDoPlano.count({
        where: { plano: { demandaId: ids[0]! }, estado: 'aprovada' },
      }),
    ).toBe(0)
  })

  test('resposta de pendência resolvida vai no pacote da filha', async () => {
    const { p } = await aprovado()
    await db.registroDaIdeia.update({
      where: { id: p.pendenciaId },
      data: { estado: 'resolvida', resposta: 'Pelo WhatsApp.', decididoEm: min(1) },
    })
    const t = await pegarTurno(a.workerId, min(2))
    const estudio = (t!.planejamento as PacoteDoTurno).estudio
    expect(estudio?.respostas).toEqual([
      { pendencia: 'WhatsApp ou e-mail?', resposta: 'Pelo WhatsApp.' },
    ])
  })

  test('o pedido de cliente fica no escopo da aprovação: mudar a ideia depois não muda a filha (revisão #381)', async () => {
    const { p, ids } = await aprovado()
    const d1 = await db.demanda.findUniqueOrThrow({ where: { id: ids[0] } })
    expect(d1.escopoDoPlano).toMatchObject({ pedidoDoCliente: false })
    await db.ideia.update({ where: { id: p.ideiaId }, data: { pedidoDoCliente: true } })
    const r = await planejarECriticar(p, ids[0]!, planoDaD1(p), MEDIO, 1)
    expect(r.politica).toBe('plano_mestre')
  })

  test('filha de pedido de cliente nunca é aprovada sozinha, nem pela política de baixo risco (revisão #381)', async () => {
    const { p, ids } = await aprovado({ cliente: true })
    expect(
      (await db.demanda.findUniqueOrThrow({ where: { id: ids[0] } })).escopoDoPlano,
    ).toMatchObject({
      pedidoDoCliente: true,
    })
    // mesmo com o nível trocado para "vai sozinho" e um plano de risco baixo sem arquivo sensível
    await db.demanda.update({ where: { id: ids[0] }, data: { nivel: 'VAI_SOZINHO' } })
    const r = await planejarECriticar(
      p,
      ids[0]!,
      planoDaD1(p, { arquivos: ['src/agenda/horarios.ts'], risco: 'baixo' }),
      { veredito: 'aprovado', resumo: '', achados: [] },
      1,
    )
    expect(r).toMatchObject({ estado: 'criticada', aprovadaPelaPolitica: false })
  })
})
