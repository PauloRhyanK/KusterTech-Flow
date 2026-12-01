import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  ALTURA_MAXIMA,
  LARGURA,
  ORCAMENTO_MS,
  comPrazo,
  prazoRestante,
  recorteDaAprovada,
} from './qa_comparacao.mjs'

describe('recorteDaAprovada', () => {
  test('página de 100000 px é cortada em 1280 × 6000', () => {
    expect(recorteDaAprovada(100_000)).toEqual({
      x: 0,
      y: 0,
      width: LARGURA,
      height: ALTURA_MAXIMA,
    })
    expect(LARGURA).toBe(1280)
    expect(ALTURA_MAXIMA).toBe(6000)
  })

  test('página menor fica com a própria altura; altura inválida vira a da janela', () => {
    expect(recorteDaAprovada(900)).toEqual({ x: 0, y: 0, width: 1280, height: 900 })
    expect(recorteDaAprovada(0).height).toBe(800)
    expect(recorteDaAprovada(Number.NaN).height).toBe(800)
  })
})

describe('prazo das comparações', () => {
  afterEach(() => vi.useRealTimers())

  test('orçamento total de 120 s', () => {
    expect(ORCAMENTO_MS).toBe(120_000)
    expect(prazoRestante(1000, 1000)).toBe(120_000)
    expect(prazoRestante(1000, 61_000)).toBe(60_000)
    expect(prazoRestante(1000, 200_000)).toBe(0)
  })

  test('comPrazo devolve o resultado dentro do prazo', async () => {
    await expect(comPrazo(Promise.resolve(7), 1000)).resolves.toBe(7)
  })

  test('comPrazo falha com "passou do tempo" quando a promessa demora', async () => {
    vi.useFakeTimers()
    const lenta = new Promise(() => {})
    const r = comPrazo(lenta, 5000)
    vi.advanceTimersByTime(5001)
    await expect(r).rejects.toThrow('passou do tempo')
  })

  test('prazo zero falha na hora', async () => {
    await expect(comPrazo(Promise.resolve(1), 0)).rejects.toThrow('passou do tempo')
  })
})
