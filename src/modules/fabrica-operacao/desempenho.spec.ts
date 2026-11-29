import { describe, expect, test } from 'vitest'
import { LIMITE_DA_ESPERA_MS, mediana, montarDesempenho, type TarefaMedida } from './desempenho'

const AGORA = new Date('2026-11-30T18:00:00Z')
const MIN = 60_000
const ha = (min: number) => new Date(AGORA.getTime() - min * MIN)

const tarefa = (mais: Partial<TarefaMedida> = {}): TarefaMedida => ({
  tipo: 'implementacao',
  modelo: 'sonnet',
  iniciadaEm: ha(70),
  encerradaEm: ha(60),
  deuCerto: true,
  falhaTecnica: false,
  correcoes: 0,
  tokens: 1000,
  esperaMs: 2 * MIN,
  ...mais,
})

describe('mediana', () => {
  test('ímpar, par e vazio', () => {
    expect(mediana([3, 1, 2])).toBe(2)
    expect(mediana([1, 2, 3, 4])).toBe(2.5)
    expect(mediana([])).toBeNull()
  })
})

describe('montarDesempenho', () => {
  test('linhas por modelo e tipo, com quanto deu certo, correções, falhas, tempo e tokens', () => {
    const d = montarDesempenho(
      [
        tarefa(),
        tarefa({ deuCerto: false, falhaTecnica: true, correcoes: 2 }),
        tarefa({ tipo: 'revisao', modelo: 'opus', correcoes: null, tokens: 500 }),
        tarefa({ tipo: 'verificacao', modelo: 'conteiner', tokens: null, correcoes: null }),
      ],
      [{ criadaEm: ha(120), noArEm: ha(96) }],
      7,
      AGORA,
    )
    expect(d.linhas[0]).toMatchObject({
      modelo: 'Sonnet',
      tipo: 'Implementação',
      quantas: 2,
      deuCerto: 0.5,
      correcoesPorEtapa: 1,
      falhasTecnicas: 1,
      tempoMs: 10 * MIN,
      tokens: 2000,
    })
    expect(d.linhas.find((l) => l.tipo === 'Verificação')).toMatchObject({
      modelo: 'Contêiner',
      tokens: null,
    })
    expect(d.deuCerto).toBe(0.75)
    expect(d.pedidoAoArMs).toBe(24 * MIN)
  })

  test('fora do período não conta; sem tarefas, números vazios', () => {
    const d = montarDesempenho(
      [tarefa({ iniciadaEm: ha(20000), encerradaEm: ha(19990) })],
      [],
      7,
      AGORA,
    )
    expect(d).toMatchObject({ deuCerto: null, esperaMs: null, ocupacao: null, linhas: [] })
  })

  test('etapa pronta ainda esperando entra na espera de hoje', () => {
    const d = montarDesempenho([], [], 7, AGORA, [new Date(AGORA.getTime() - 40 * MIN)])
    expect(d.esperaMs).toBe(40 * MIN)
    expect(d.esperaPorDia.at(-1)!.esperaMs).toBe(40 * MIN)
  })

  test('espera acima de 15 min em cada um dos últimos 3 dias sugere segundo worker', () => {
    const longa = LIMITE_DA_ESPERA_MS + MIN
    const porDia = [0, 1, 2].map((dia) =>
      tarefa({
        iniciadaEm: ha(dia * 24 * 60 + 30),
        encerradaEm: ha(dia * 24 * 60 + 20),
        esperaMs: longa,
      }),
    )
    expect(montarDesempenho(porDia, [], 7, AGORA).sugerirSegundoWorker).toBe(true)
    expect(montarDesempenho(porDia.slice(0, 2), [], 7, AGORA).sugerirSegundoWorker).toBe(false)
  })
})
