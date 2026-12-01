import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { retratoV2Schema } from '../contrato'
import {
  combinarRetratos,
  lerRetratoAtual,
  retratoAtual,
  retratoDoMotorNovo,
  type EntradaDoMotorNovo,
} from './motor-novo'

const { banco, moduloAtivo, obterLegado } = vi.hoisted(() => ({
  banco: {
    workerDaFabrica: { count: vi.fn(), aggregate: vi.fn() },
    demanda: { findMany: vi.fn() },
    execucaoOperacional: { findMany: vi.fn() },
    turnoDePlanejamento: { findMany: vi.fn() },
    pedidoDeConserto: { aggregate: vi.fn() },
  },
  moduloAtivo: vi.fn(),
  obterLegado: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ db: banco }))
vi.mock('@/lib/modulos', () => ({ moduloAtivo }))
vi.mock('../queries', () => ({ obterRetratoMaisRecente: obterLegado }))

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const entrada: EntradaDoMotorNovo = {
  workers: 1,
  demandas: [
    {
      id: 'd1',
      titulo: 'Relatório mensal',
      repo: 'exemplo/portal',
      criadaEm: new Date('2026-11-30T10:00:00Z'),
      espera: null,
      etapas: [
        {
          chave: 'desenho',
          tipo: 'desenho',
          papel: 'designer',
          estado: 'concluida',
          dependeDe: [],
          prUrl: null,
          inicio: null,
          fim: null,
        },
        {
          chave: 'api',
          tipo: 'implementacao',
          papel: 'engenheiro',
          estado: 'aguardando_gates',
          dependeDe: ['desenho'],
          prUrl: 'https://github.com/exemplo/portal/pull/3',
          inicio: new Date('2026-11-30T11:00:00Z'),
          fim: null,
        },
        {
          chave: 'tela',
          tipo: 'implementacao',
          papel: 'engenheiro',
          estado: 'pendente',
          dependeDe: ['api'],
          prUrl: null,
          inicio: null,
          fim: null,
        },
        {
          chave: 'velha',
          tipo: 'implementacao',
          papel: 'engenheiro',
          estado: 'bloqueada',
          dependeDe: [],
          prUrl: null,
          inicio: null,
          fim: null,
        },
      ],
    },
  ],
  execucoes: [
    {
      id: 'x1',
      demandaId: 'd1',
      etapa: 'api',
      finalidade: 'revisar',
      papel: 'engenheiro',
      modelo: 'opus',
      inicio: new Date('2026-11-30T14:50:00Z'),
      ultimoSinal: new Date('2026-11-30T14:59:00Z'),
    },
  ],
  turnos: [
    {
      id: 't1',
      demandaId: 'd1',
      finalidade: 'planejar',
      modelo: 'opus',
      inicio: new Date('2026-11-30T14:55:00Z'),
      ultimoSinal: new Date('2026-11-30T14:59:30Z'),
    },
  ],
}

describe('retratoDoMotorNovo', () => {
  test('cada demanda do motor novo é um plano com as etapas como raias; passa no contrato do retrato', () => {
    const r = retratoDoMotorNovo(entrada, AGORA)
    expect(retratoV2Schema.safeParse(r).success).toBe(true)
    const plano = r.planos[0]!
    expect(plano).toMatchObject({
      id: 'v2:d1',
      demanda: 'd1',
      repo: 'exemplo/portal',
      feature: 'Relatório mensal',
      estado: 'ativo',
    })
    expect(plano.fases[0]!.raias.map((x) => [x.id, x.estado, x.papel, x.situacao])).toEqual([
      ['desenho', 'concluida', 'ux-ui', 'concluida'],
      ['api', 'executando', 'engenheiro', 'aguardando_gates'],
      ['tela', 'planejada', 'engenheiro', 'pendente'],
      ['velha', 'falhou', 'engenheiro', 'bloqueada'],
    ])
  })
  test('execuções e turnos em curso viram agentes com o papel certo', () => {
    const r = retratoDoMotorNovo(entrada, AGORA)
    expect(r.execucoes.map((e) => [e.papel, e.raia, e.planoId, e.modelo])).toEqual([
      ['revisor', 'api', 'v2:d1', 'opus'],
      ['orquestrador', null, 'v2:d1', 'opus'],
    ])
    expect(r.vagas).toMatchObject({ efetivas: 1, configuradas: 1, ocupadas: 2 })
    // o sinal de vida do worker é a última ação: agente trabalhando não aparece "sem notícias"
    expect(r.execucoes[0]!.ultimaAcao).toEqual({
      texto: 'revisando o PR',
      em: '2026-11-30T14:59:00Z',
    })
    expect(r.execucoes[1]!.ultimaAcao).toEqual({ texto: 'planejando', em: '2026-11-30T14:59:30Z' })
  })
  test('combinar: motor novo primeiro; plano do Warren da mesma demanda sai; vagas do Warren ficam as dele', () => {
    const novo = retratoDoMotorNovo(entrada, AGORA)
    const legado = {
      ...novo,
      vagas: { ...novo.vagas, efetivas: 3, configuradas: 3, ocupadas: 0 },
      planos: [
        { ...novo.planos[0]!, id: 'warren-1', demanda: 'd9' },
        { ...novo.planos[0]!, id: 'warren-2', demanda: 'd1' },
      ],
      execucoes: [],
    }
    const c = combinarRetratos(legado, novo)
    expect(c.planos.map((p) => p.id)).toEqual(['v2:d1', 'warren-1'])
    expect(c.vagas.efetivas).toBe(3)
    expect(retratoV2Schema.safeParse(c).success).toBe(true)
  })
})

describe('retratoAtual', () => {
  const vazio: EntradaDoMotorNovo = { workers: 0, demandas: [], execucoes: [], turnos: [] }
  const legado = (minutosAtras: number) => ({
    retrato: retratoDoMotorNovo(vazio, AGORA),
    versaoOriginal: 2 as const,
    geradoEm: AGORA,
    recebidoEm: new Date(AGORA.getTime() - minutosAtras * 60_000),
  })

  test('sem o Warren, o motor novo é o retrato, recebido agora (nunca "sem notícias")', () => {
    const r = retratoAtual(null, entrada, AGORA)
    expect(r?.recebidoEm).toEqual(AGORA)
    expect(r?.retrato.planos.length).toBeGreaterThan(0)
  })

  test('sem o Warren e sem nada no motor novo, não há retrato', () => {
    expect(retratoAtual(null, vazio, AGORA)).toBeNull()
  })

  test('o retrato do Warren só entra enquanto chega (até 30 min)', () => {
    expect(retratoAtual(legado(10), entrada, AGORA)?.recebidoEm).toEqual(legado(10).recebidoEm)
    expect(retratoAtual(legado(31), entrada, AGORA)?.recebidoEm).toEqual(AGORA)
  })
})

describe('lerRetratoAtual: sinais da Fábrica', () => {
  const ADMIN: Sujeito = { usuarioId: 'u1', papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const minutosAtras = (n: number) => new Date(AGORA.getTime() - n * 60_000)

  beforeEach(() => {
    vi.clearAllMocks()
    moduloAtivo.mockReturnValue(true)
    obterLegado.mockResolvedValue(null)
    banco.workerDaFabrica.count.mockResolvedValue(0)
    banco.workerDaFabrica.aggregate.mockResolvedValue({ _max: { ultimoSinalEm: null } })
    banco.demanda.findMany.mockResolvedValue([])
    banco.execucaoOperacional.findMany.mockResolvedValue([])
    banco.turnoDePlanejamento.findMany.mockResolvedValue([])
    banco.pedidoDeConserto.aggregate.mockResolvedValue({ _max: { pegoEm: null } })
  })

  test('maior sinal dos workers não revogados e não pausados, sem janela de tempo', async () => {
    banco.workerDaFabrica.aggregate.mockResolvedValue({
      _max: { ultimoSinalEm: minutosAtras(47) },
    })
    const { sinais } = await lerRetratoAtual(ADMIN, AGORA)
    expect(sinais.sinalDosWorkers).toEqual(minutosAtras(47))
    expect(banco.workerDaFabrica.aggregate).toHaveBeenCalledWith({
      where: { revogadoEm: null, pausado: false },
      _max: { ultimoSinalEm: true },
    })
  })

  test('o recebidoEm do retrato antigo vem cru, mesmo fora dos 30 min', async () => {
    obterLegado.mockResolvedValue({
      retrato: retratoDoMotorNovo(entrada, AGORA),
      versaoOriginal: 2,
      geradoEm: minutosAtras(200),
      recebidoEm: minutosAtras(200),
    })
    const { recebido, sinais } = await lerRetratoAtual(ADMIN, AGORA)
    expect(recebido).toBeNull()
    expect(sinais.recebidoEmDoLegado).toEqual(minutosAtras(200))
  })

  test('maior pegoEm do conserto em curso', async () => {
    banco.pedidoDeConserto.aggregate.mockResolvedValue({ _max: { pegoEm: minutosAtras(20) } })
    const { sinais } = await lerRetratoAtual(ADMIN, AGORA)
    expect(sinais).toEqual({
      sinalDosWorkers: null,
      recebidoEmDoLegado: null,
      consertoEmCursoDesde: minutosAtras(20),
    })
    expect(banco.pedidoDeConserto.aggregate).toHaveBeenCalledWith({
      where: { estado: 'EM_CURSO' },
      _max: { pegoEm: true },
    })
  })

  test('sem a fila de publicação, o conserto não é consultado', async () => {
    moduloAtivo.mockImplementation((id: string) => id !== 'fila-de-publicacao')
    const { sinais } = await lerRetratoAtual(ADMIN, AGORA)
    expect(sinais.consertoEmCursoDesde).toBeNull()
    expect(banco.pedidoDeConserto.aggregate).not.toHaveBeenCalled()
  })
})
