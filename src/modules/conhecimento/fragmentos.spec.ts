import { describe, expect, test } from 'vitest'
import { fragmentar } from './fragmentos'

describe('fragmentar', () => {
  test('parágrafos juntos até o alvo, em ordem, sem passar dele', () => {
    const paragrafo = 'Uma frase de teste com palavras. '.repeat(20).trim() // ~660 caracteres
    const texto = Array.from({ length: 6 }, () => paragrafo).join('\n\n')
    const f = fragmentar(texto)
    expect(f.map((x) => x.ordem)).toEqual([0, 1, 2])
    expect(f.every((x) => x.texto.length <= 1500)).toBe(true)
    expect(f.map((x) => x.texto).join('\n\n')).toBe(texto)
  })
  test('parágrafo maior que o alvo quebra em frase, nunca no meio da palavra', () => {
    const texto = 'Frase longa sobre a decisão tomada. '.repeat(100).trim()
    const f = fragmentar(texto)
    expect(f.length).toBeGreaterThan(1)
    for (const x of f) {
      expect(x.texto.length).toBeLessThanOrEqual(1500)
      expect(x.texto.endsWith('.')).toBe(true)
    }
  })
  test('palavra gigante sem espaço é cortada no alvo', () => {
    expect(fragmentar('x'.repeat(3200)).map((x) => x.texto.length)).toEqual([1500, 1500, 200])
  })
  test('vazio vira nada', () => {
    expect(fragmentar('  \n\n  ')).toEqual([])
  })
})
