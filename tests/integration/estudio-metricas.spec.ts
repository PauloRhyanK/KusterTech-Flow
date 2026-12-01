import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { metricasDaIdeia, obterMetricasDoEstudio } from '@/modules/estudio/metricas-queries'
import { registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import { limparBanco } from './banco-de-teste'
import { criarDemandaV2 } from './cenario-de-planejamento'

const modulos = vi.hoisted(() => ({ estudio: true }))
vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? modulos.estudio : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-12-01T15:00:00.000Z')
const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)
const DIA = 24 * 60

let admin: Sujeito
let leitorDaClinica: Sujeito
let clinica: string
let padaria: string
let agenda: string
let repoAgenda: string

async function cliente(nome: string): Promise<string> {
  return (await db.cliente.create({ data: { nome, nomeNormalizado: nome.toLowerCase() } })).id
}

async function ideia(titulo: string, clienteId: string): Promise<string> {
  return (
    await db.ideia.create({
      data: {
        titulo,
        origem: 'ideia',
        clienteId,
        escopo: { clientes: [clienteId], projetos: [], padroes: false },
        ferramentas: {},
      } as never,
    })
  ).id
}

async function turno(e: {
  ideiaId?: string
  demandaId?: string
  finalidade?: string
  tokens: number | null
  conta?: string
  modelo?: string
  inicio: number
  fim: number
  ferramentas?: unknown
}): Promise<void> {
  await db.turnoDePlanejamento.create({
    data: {
      ideiaId: e.ideiaId ?? null,
      demandaId: e.demandaId ?? null,
      finalidade: e.finalidade ?? 'conversar',
      tokens: e.tokens,
      conta: e.conta ?? null,
      modelo: e.modelo ?? 'opus',
      iniciadoEm: min(e.inicio),
      encerradoEm: min(e.fim),
      ...(e.ferramentas === undefined ? {} : { ferramentas: e.ferramentas as never }),
    },
  })
}

/** Uma filha da ideia com plano aprovado e uma execução encerrada. */
async function filhaComExecucao(
  ideiaId: string,
  e: { conta: string | null; executor: string | null; modelo: string; tokens: number },
): Promise<string> {
  const demandaId = await criarDemandaV2(agenda, repoAgenda, 'Filha da ideia')
  await db.demanda.update({ where: { id: demandaId }, data: { ideiaId } })
  await registrarPlanoAprovado(admin, {
    demandaId,
    conteudo: { objetivo: 'x', triagem: { risco: 'baixo' } },
    etapas: [
      {
        chave: 'a',
        tipo: 'implementacao',
        papel: 'backend',
        instrucoes: 'Faça a.',
        verificacao: 'pnpm test',
        repositorioId: repoAgenda,
        arquivos: ['src/a/**'],
        dependeDe: [],
        prioridade: 0,
      },
    ],
  })
  const etapa = await db.etapaOperacional.findFirstOrThrow({
    where: { revisao: { plano: { demandaId } } },
  })
  await db.execucaoOperacional.create({
    data: {
      etapaId: etapa.id,
      tentativa: 1,
      papel: 'backend',
      conta: e.conta,
      executor: e.executor,
      modelo: e.modelo,
      tokens: e.tokens,
      iniciadaEm: min(-30),
      encerradaEm: min(-20),
      resultado: { tipo: 'pr_aberto' },
    },
  })
  return demandaId
}

beforeEach(async () => {
  modulos.estudio = true
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-metricas@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = await cliente('Clínica Exemplo')
  padaria = await cliente('Padaria Exemplo')
  leitorDaClinica = { usuarioId: 'leitor', papeis: [{ papel: 'LEITOR', clienteId: clinica }] }
  agenda = (
    await db.projeto.create({
      data: {
        nome: 'Agenda Exemplo',
        nomeNormalizado: 'agenda exemplo',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  repoAgenda = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9401),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/agenda',
        urlHtml: 'https://github.com/exemplo/agenda',
        privado: false,
        projetoId: agenda,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  await db.contaDeExecucao.upsert({
    where: { chave: 'codex-teste' },
    create: {
      chave: 'codex-teste',
      executor: 'codex',
      rotulo: 'Codex de teste',
      ordem: 90,
      modeloPadrao: 'gpt-6.2-sol',
      modelos: ['gpt-6.2-sol'],
    },
    update: { executor: 'codex' },
  })
})

afterAll(async () => {
  await db.$disconnect()
})

describe('leitura das métricas do Estúdio (E21)', () => {
  test('leitor sem acesso à ideia não a vê nas métricas nem no total', async () => {
    const daClinica = await ideia('Agenda online', clinica)
    const daPadaria = await ideia('Pão por assinatura', padaria)
    await turno({
      ideiaId: daClinica,
      tokens: 100,
      inicio: -60,
      fim: -58,
      ferramentas: { chamadas: [{ nome: 'conhecimento', ms: 40 }] },
    })
    await turno({
      ideiaId: daPadaria,
      tokens: 900,
      inicio: -60,
      fim: -50,
      ferramentas: {
        chamadas: [{ nome: 'demandas_parecidas', ms: 70 }],
        web: true,
        doCli: { WebSearch: 2 },
      },
    })

    const doLeitor = await obterMetricasDoEstudio(leitorDaClinica, 7, AGORA)
    expect(doLeitor.porIdeia.map((i) => i.titulo)).toEqual(['Agenda online'])
    expect(doLeitor.porModelo).toEqual([
      { modelo: 'opus', turnos: 1, tempoMs: 2 * 60_000, tokens: 100, semMedida: 0 },
    ])
    expect(doLeitor.porFinalidade.map((f) => f.tokens)).toEqual([100])
    expect(doLeitor.porFerramenta.map((f) => f.nome)).toEqual(['conhecimento'])

    const doAdmin = await obterMetricasDoEstudio(admin, 7, AGORA)
    expect(doAdmin.porIdeia.map((i) => i.titulo)).toEqual(['Pão por assinatura', 'Agenda online'])
    expect(doAdmin.porModelo[0]!.tokens).toBe(1000)
    expect(doAdmin.porFerramenta.map((f) => f.nome).sort()).toEqual([
      'WebSearch',
      'conhecimento',
      'demandas_parecidas',
    ])
  })

  test('ideia sem acesso → metricasDaIdeia null; com acesso soma conversa, filha e execução', async () => {
    const daClinica = await ideia('Agenda online', clinica)
    const daPadaria = await ideia('Pão por assinatura', padaria)
    await turno({ ideiaId: daClinica, tokens: 100, inicio: -60, fim: -58 })
    await turno({ ideiaId: daClinica, tokens: null, inicio: -50, fim: -49 })
    const filha = await filhaComExecucao(daClinica, {
      conta: null,
      executor: 'claude',
      modelo: 'sonnet',
      tokens: 1000,
    })
    await turno({ demandaId: filha, finalidade: 'planejar', tokens: 50, inicio: -45, fim: -44 })

    expect(await metricasDaIdeia(leitorDaClinica, daPadaria)).toBeNull()
    expect(await metricasDaIdeia(admin, 'ideia-que-nao-existe')).toBeNull()
    expect(await metricasDaIdeia(leitorDaClinica, daClinica)).toEqual({
      tempoMs: (2 + 1 + 1 + 10) * 60_000,
      tokens: 1150,
      semMedida: 1,
    })
    modulos.estudio = false
    expect(await metricasDaIdeia(admin, daClinica)).toBeNull()
  })

  test('execução Codex aparece como codex:<modelo>', async () => {
    const daClinica = await ideia('Agenda online', clinica)
    await filhaComExecucao(daClinica, {
      conta: 'codex-teste',
      executor: null,
      modelo: 'gpt-6.2-sol',
      tokens: 500,
    })
    const m = await obterMetricasDoEstudio(admin, 7, AGORA)
    expect(m.porModelo).toEqual([
      { modelo: 'codex:gpt-6.2-sol', turnos: 1, tempoMs: 10 * 60_000, tokens: 500, semMedida: 0 },
    ])
    expect(m.porIdeia[0]).toMatchObject({ execucaoMs: 10 * 60_000, planejamentoMs: 0 })
  })

  test('janela de 7 dias exclui o que encerrou antes', async () => {
    const daClinica = await ideia('Agenda online', clinica)
    await turno({ ideiaId: daClinica, tokens: 10, inicio: -8 * DIA - 5, fim: -8 * DIA })
    await turno({ ideiaId: daClinica, tokens: 20, inicio: -6 * DIA - 5, fim: -6 * DIA })
    expect((await obterMetricasDoEstudio(admin, 7, AGORA)).porIdeia[0]!.tokens).toBe(20)
    expect((await obterMetricasDoEstudio(admin, 30, AGORA)).porIdeia[0]!.tokens).toBe(30)
  })

  test('turno da Fábrica sem ideia não entra nas métricas do Estúdio', async () => {
    const demanda = await criarDemandaV2(agenda, repoAgenda, 'Sem ideia')
    await turno({ demandaId: demanda, finalidade: 'planejar', tokens: 77, inicio: -10, fim: -5 })
    const m = await obterMetricasDoEstudio(admin, 7, AGORA)
    expect(m).toEqual({
      dias: 7,
      porIdeia: [],
      porModelo: [],
      porFerramenta: [],
      porFinalidade: [],
    })
  })
})
