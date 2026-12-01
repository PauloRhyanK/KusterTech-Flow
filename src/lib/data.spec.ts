import { describe, expect, test } from 'vitest'
import {
  formatarCusto,
  formatarData,
  formatarDataHora,
  formatarMomento,
  lerDataHoraDeSaoPaulo,
} from './data'

describe('formatarDataHora', () => {
  test('formatarDataHora(2026-10-26T17:05:00Z) → "26/10/2026 14:05" no fuso America/Sao_Paulo', () => {
    expect(formatarDataHora(new Date('2026-10-26T17:05:00Z'))).toBe('26/10/2026 14:05')
  })
})

describe('formatarMomento', () => {
  const agora = new Date('2026-11-30T20:00:00Z')

  test('no mesmo dia de São Paulo mostra só a hora', () => {
    expect(formatarMomento(new Date('2026-11-30T17:02:00Z'), agora)).toBe('às 14:02')
    expect(formatarMomento(new Date('2026-11-30T03:00:00Z'), agora)).toBe('às 00:00')
  })

  test('em outro dia mostra a data junto', () => {
    expect(formatarMomento(new Date('2026-11-29T17:02:00Z'), agora)).toBe('em 29/11/2026 às 14:02')
  })

  test('o dia é o de São Paulo, não o de UTC', () => {
    // 02:59 UTC de 30/11 ainda é 29/11 em São Paulo
    expect(formatarMomento(new Date('2026-11-30T02:59:00Z'), agora)).toBe('em 29/11/2026 às 23:59')
    // 01:00 UTC de 01/12 ainda é 30/11 em São Paulo
    expect(
      formatarMomento(new Date('2026-11-30T17:02:00Z'), new Date('2026-12-01T01:00:00Z')),
    ).toBe('às 14:02')
  })
})

describe('formatarData', () => {
  test('formatarData(2026-11-30T00:00:00Z) → "30/11/2026"', () => {
    expect(formatarData(new Date('2026-11-30T00:00:00Z'))).toBe('30/11/2026')
  })
})

describe('lerDataHoraDeSaoPaulo', () => {
  test('lerDataHoraDeSaoPaulo("2026-10-26T14:05") → 2026-10-26T17:05:00.000Z; "x" → null', () => {
    expect(lerDataHoraDeSaoPaulo('2026-10-26T14:05')?.toISOString()).toBe(
      '2026-10-26T17:05:00.000Z',
    )
    expect(lerDataHoraDeSaoPaulo('x')).toBeNull()
    expect(lerDataHoraDeSaoPaulo('')).toBeNull()
    expect(lerDataHoraDeSaoPaulo('2026-13-40T99:99')).toBeNull()
  })
})

describe('formatarCusto', () => {
  test('formatarCusto("0.538") → "US$ 0,538"; "1.36" → "US$ 1,36" (espaço normalizado)', () => {
    const normalizar = (t: string) => t.replace(/\s/g, ' ')
    expect(normalizar(formatarCusto('0.538'))).toBe('US$ 0,538')
    expect(normalizar(formatarCusto('1.36'))).toBe('US$ 1,36')
    expect(normalizar(formatarCusto('0.9120'))).toBe('US$ 0,912')
  })
})
