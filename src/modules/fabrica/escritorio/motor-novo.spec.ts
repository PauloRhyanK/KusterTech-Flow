import { describe, expect, test } from 'vitest'
import { retratoV2Schema } from '../contrato'
import { combinarRetratos, retratoDoMotorNovo, type EntradaDoMotorNovo } from './motor-novo'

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
    },
  ],
  turnos: [
    {
      id: 't1',
      demandaId: 'd1',
      finalidade: 'planejar',
      modelo: 'opus',
      inicio: new Date('2026-11-30T14:55:00Z'),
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
  })
  test('combinar: os planos do Warren (legado) e os do motor novo lado a lado', () => {
    const novo = retratoDoMotorNovo(entrada, AGORA)
    const legado = {
      ...novo,
      planos: [{ ...novo.planos[0]!, id: 'warren-1', demanda: 'd9' }],
      execucoes: [],
    }
    const c = combinarRetratos(legado, novo)
    expect(c.planos.map((p) => p.id)).toEqual(['warren-1', 'v2:d1'])
    expect(retratoV2Schema.safeParse(c).success).toBe(true)
  })
})
