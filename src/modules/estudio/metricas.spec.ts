import { describe, expect, test } from 'vitest'
import {
  montarMetricasDoEstudio,
  rotuloDoModelo,
  type ExecucaoMedida,
  type TurnoMedido,
} from './metricas'

const T0 = new Date('2026-12-01T10:00:00.000Z')
const depois = (min: number) => new Date(T0.getTime() + min * 60_000)

let seq = 0
const turno = (extra: Partial<TurnoMedido> = {}): TurnoMedido => ({
  id: `t${++seq}`,
  ideiaId: 'ideia-a',
  demandaId: null,
  finalidade: 'conversar',
  executor: 'claude',
  modelo: 'opus',
  tokens: 100,
  iniciadoEm: T0,
  encerradoEm: depois(2),
  ferramentas: [],
  doCli: {},
  ...extra,
})

const execucao = (extra: Partial<ExecucaoMedida> = {}): ExecucaoMedida => ({
  id: `e${++seq}`,
  demandaId: 'demanda-1',
  executor: 'codex',
  modelo: 'gpt-6.2-sol',
  tokens: 1000,
  iniciadaEm: T0,
  encerradaEm: depois(10),
  ...extra,
})

const titulos = new Map([
  ['ideia-a', 'Agenda online'],
  ['ideia-b', 'Lembrete de retorno'],
])
const ideiaDaDemanda = new Map([
  ['demanda-1', 'ideia-a'],
  ['demanda-2', 'ideia-b'],
])

const montar = (turnos: TurnoMedido[], execucoes: ExecucaoMedida[] = []) =>
  montarMetricasDoEstudio({ turnos, execucoes, ideiaDaDemanda, titulos }, 7)

describe('métricas do Estúdio (E21)', () => {
  test('soma tempo e tokens da conversa e das filhas na ideia', () => {
    const m = montar(
      [
        turno({ tokens: 100 }),
        turno({ ideiaId: null, demandaId: 'demanda-1', finalidade: 'planejar', tokens: 50 }),
      ],
      [execucao({ tokens: 1000 })],
    )
    expect(m.porIdeia).toEqual([
      {
        ideiaId: 'ideia-a',
        titulo: 'Agenda online',
        turnos: 3,
        tempoMs: 14 * 60_000,
        tokens: 1150,
        semMedida: 0,
        planejamentoMs: 4 * 60_000,
        execucaoMs: 10 * 60_000,
      },
    ])
    expect(m.dias).toBe(7)
  })

  test('turno da filha não conta duas vezes', () => {
    const t = turno({ demandaId: 'demanda-1', finalidade: 'planejar', tokens: 70 })
    const m = montar([t, t])
    expect(m.porIdeia[0]).toMatchObject({ turnos: 1, tempoMs: 2 * 60_000, tokens: 70 })
    expect(m.porFinalidade).toEqual([
      { finalidade: 'planejar', turnos: 1, tempoMs: 2 * 60_000, tokens: 70, semMedida: 0 },
    ])
    expect(m.porModelo).toEqual([
      { modelo: 'claude:opus', turnos: 1, tempoMs: 2 * 60_000, tokens: 70, semMedida: 0 },
    ])
  })

  test('execução conta só para a ideia e o modelo, nunca para a finalidade', () => {
    const m = montar([], [execucao()])
    expect(m.porFinalidade).toEqual([])
    expect(m.porModelo).toEqual([
      { modelo: 'codex:gpt-6.2-sol', turnos: 1, tempoMs: 10 * 60_000, tokens: 1000, semMedida: 0 },
    ])
    expect(m.porIdeia[0]).toMatchObject({ planejamentoMs: 0, execucaoMs: 10 * 60_000 })
  })

  test('tokens nulos ficam em semMedida, nunca como zero', () => {
    const m = montar([turno({ tokens: null }), turno({ tokens: 40 })])
    expect(m.porIdeia[0]).toMatchObject({ tokens: 40, semMedida: 1 })
    const so = montar([turno({ tokens: null })])
    expect(so.porIdeia[0]).toMatchObject({ tokens: null, semMedida: 1 })
    expect(so.porModelo[0]).toMatchObject({ tokens: null, semMedida: 1 })
    expect(so.porFinalidade[0]).toMatchObject({ tokens: null, semMedida: 1 })
  })

  test('modelo vem como executor:modelo; sem executor ou sem modelo diz o que falta', () => {
    expect(rotuloDoModelo('codex', 'gpt-6.2-sol')).toBe('codex:gpt-6.2-sol')
    expect(rotuloDoModelo(null, 'opus')).toBe('opus')
    expect(rotuloDoModelo('claude', null)).toBe('claude:sem modelo')
    expect(rotuloDoModelo(null, null)).toBe('sem modelo')
    const m = montar([turno({ executor: 'agy', modelo: 'gemini-3' })])
    expect(m.porModelo.map((x) => x.modelo)).toEqual(['agy:gemini-3'])
  })

  test('ferramenta do Flow soma ms; a do CLI tem tempo nulo', () => {
    const m = montar([
      turno({
        ferramentas: [
          { nome: 'conhecimento', ms: 120 },
          { nome: 'conhecimento', ms: 30 },
          { nome: 'ler_projeto', ms: null },
        ],
        doCli: { WebSearch: 3 },
      }),
      turno({ ferramentas: [{ nome: 'conhecimento', ms: 50 }], doCli: { WebSearch: 1 } }),
    ])
    expect(m.porFerramenta).toEqual([
      { nome: 'WebSearch', chamadas: 4, tempoMs: null, semTempo: 4, turnos: 2, origem: 'cli' },
      { nome: 'conhecimento', chamadas: 3, tempoMs: 200, semTempo: 0, turnos: 2, origem: 'flow' },
      { nome: 'ler_projeto', chamadas: 1, tempoMs: null, semTempo: 1, turnos: 1, origem: 'flow' },
    ])
  })

  test('top 10 por tokens; ideia sem medida fica depois das medidas', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `i${i}`)
    const muitos = new Map(ids.map((id) => [id, `Ideia ${id}`]))
    const m = montarMetricasDoEstudio(
      {
        turnos: ids.map((id, i) => turno({ ideiaId: id, tokens: i === 11 ? null : (i + 1) * 10 })),
        execucoes: [],
        ideiaDaDemanda: new Map(),
        titulos: muitos,
      },
      30,
    )
    expect(m.porIdeia).toHaveLength(10)
    expect(m.porIdeia[0]!.ideiaId).toBe('i10')
    expect(m.porIdeia.map((x) => x.ideiaId)).not.toContain('i11')
    expect(m.dias).toBe(30)
  })

  test('turno ou execução sem ideia conhecida fica fora de tudo', () => {
    const m = montar(
      [turno({ ideiaId: null, demandaId: 'demanda-sem-ideia' }), turno({ ideiaId: 'ideia-x' })],
      [execucao({ demandaId: 'demanda-sem-ideia' })],
    )
    expect(m).toEqual({
      dias: 7,
      porIdeia: [],
      porModelo: [],
      porFerramenta: [],
      porFinalidade: [],
    })
  })

  test('duração negativa (relógio torto) conta zero, não subtrai', () => {
    const m = montar([turno({ iniciadoEm: depois(5), encerradoEm: T0 })])
    expect(m.porIdeia[0]!.tempoMs).toBe(0)
  })
})
