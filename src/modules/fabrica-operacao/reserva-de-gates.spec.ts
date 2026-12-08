import { describe, expect, test } from 'vitest'
import {
  podeComecarExecucao,
  reservaParaGates,
  temContaParaTrabalhar,
  tetoDeCorrecoesDeSessao,
} from './reserva-de-gates'

describe('reserva de workers para os gates', () => {
  test('frota pequena não reserva; de três em diante um; de oito em diante dois', () => {
    expect([0, 1, 2].map(reservaParaGates)).toEqual([0, 0, 0])
    expect([3, 5, 7].map(reservaParaGates)).toEqual([1, 1, 1])
    expect([8, 11, 13].map(reservaParaGates)).toEqual([2, 2, 2])
  })

  test('com um ou dois workers a execução sempre começa', () => {
    expect(podeComecarExecucao(1, 0)).toBe(true)
    expect(podeComecarExecucao(2, 1)).toBe(true)
    expect(podeComecarExecucao(0, 0)).toBe(true)
  })

  test('o último worker livre fica para os gates', () => {
    expect(podeComecarExecucao(4, 2)).toBe(true)
    expect(podeComecarExecucao(4, 3)).toBe(false)
    expect(podeComecarExecucao(4, 4)).toBe(false)
  })

  test('numa frota grande ficam dois', () => {
    expect(podeComecarExecucao(11, 8)).toBe(true)
    expect(podeComecarExecucao(11, 9)).toBe(false)
  })

  test('as correções de PR de sessão ficam com um terço da frota, pelo menos uma', () => {
    expect([0, 1, 2, 3, 5].map(tetoDeCorrecoesDeSessao)).toEqual([1, 1, 1, 1, 1])
    expect([6, 10, 13].map(tetoDeCorrecoesDeSessao)).toEqual([2, 3, 4])
  })

  test('worker que declarou nenhuma conta com login não conta para a frota', () => {
    expect(temContaParaTrabalhar({ contas: [] })).toBe(false)
    expect(temContaParaTrabalhar({ contas: ['fabrica'] })).toBe(true)
    // worker antigo, sem a declaração: vale pela conta principal
    expect(temContaParaTrabalhar(null)).toBe(true)
    expect(temContaParaTrabalhar({ contas: null })).toBe(true)
    expect(temContaParaTrabalhar({})).toBe(true)
  })
})
