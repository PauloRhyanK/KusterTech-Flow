import { describe, expect, test } from 'vitest'
import { extrairTokenDoWorker, lerCredencial } from './tokens'

describe('extrairTokenDoWorker', () => {
  test('aceita só Bearer com prefixo fw_', () => {
    expect(extrairTokenDoWorker('Bearer fw_abc')).toBe('fw_abc')
    expect(extrairTokenDoWorker('Bearer ff_abc')).toBeNull()
    expect(extrairTokenDoWorker('fw_abc')).toBeNull()
    expect(extrairTokenDoWorker(null)).toBeNull()
  })
})

describe('lerCredencial', () => {
  test('worker com token próprio', () => {
    expect(lerCredencial('Bearer fw_abc')).toEqual({ tipo: 'worker', token: 'fw_abc' })
  })

  test('aparelho com a vaga depois do ponto', () => {
    expect(lerCredencial('Bearer fa_a-b_C.2')).toEqual({
      tipo: 'aparelho',
      token: 'fa_a-b_C',
      vaga: 2,
    })
    expect(lerCredencial('Bearer fa_abc.8')).toEqual({ tipo: 'aparelho', token: 'fa_abc', vaga: 8 })
    expect(lerCredencial('Bearer fa_abc.12')).toEqual({
      tipo: 'aparelho',
      token: 'fa_abc',
      vaga: 12,
    })
  })

  test('aparelho sem vaga, com vaga fora de 1 a 12 ou com lixo: nada', () => {
    for (const v of [
      'fa_abc',
      'fa_abc.0',
      'fa_abc.13',
      'fa_abc.012',
      'fa_abc.100',
      'fa_abc.x',
      'fa_abc.2.3',
      'fa_.1',
    ]) {
      expect(lerCredencial(`Bearer ${v}`)).toBeNull()
    }
    expect(lerCredencial('Bearer ff_abc')).toBeNull()
    expect(lerCredencial(null)).toBeNull()
  })
})
