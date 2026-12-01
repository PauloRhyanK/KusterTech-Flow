import { describe, expect, test } from 'vitest'
import { textoDoGasto, textoDoTempo, textoDosTokens } from './gasto'

describe('textoDoTempo', () => {
  test('minutos, horas e menos de um minuto', () => {
    expect(textoDoTempo(48 * 60_000)).toBe('48 min')
    expect(textoDoTempo(125 * 60_000)).toBe('2 h 5 min')
    expect(textoDoTempo(120 * 60_000)).toBe('2 h')
    expect(textoDoTempo(20_000)).toBe('menos de 1 min')
    expect(textoDoTempo(null)).toBe('—')
  })
})

describe('textoDosTokens', () => {
  test('sem medida nunca vira zero', () => {
    expect(textoDosTokens(null, 3)).toBe('sem medida')
    expect(textoDosTokens(1_200_000, 0)).toBe('1,2 mi')
    expect(textoDosTokens(640_000, 2)).toBe('640 mil (2 turnos ou execuções sem medida)')
    expect(textoDosTokens(640_000, 1)).toBe('640 mil (1 turno ou execução sem medida)')
  })
})

describe('textoDoGasto', () => {
  test('tokens e tempo', () => {
    expect(textoDoGasto({ tempoMs: 48 * 60_000, tokens: 1_200_000, semMedida: 0 })).toBe(
      '1,2 mi tokens · 48 min',
    )
  })

  test('parte sem medida é dita', () => {
    expect(textoDoGasto({ tempoMs: 21 * 60_000, tokens: 640_000, semMedida: 1 })).toBe(
      '640 mil tokens (1 turno ou execução sem medida) · 21 min',
    )
  })

  test('sem medida de tokens: diz sem medida, nunca 0 tokens', () => {
    expect(textoDoGasto({ tempoMs: 6 * 60_000, tokens: null, semMedida: 2 })).toBe(
      'tokens sem medida · 6 min',
    )
  })

  test('nada medido ainda: sem medida', () => {
    expect(textoDoGasto({ tempoMs: 0, tokens: null, semMedida: 0 })).toBe('sem medida')
  })
})
