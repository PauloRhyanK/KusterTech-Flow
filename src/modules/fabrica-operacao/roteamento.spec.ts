import { describe, expect, test } from 'vitest'
import { disponivel, escolher, lerRisco } from './roteamento'

const AGORA = new Date('2026-11-29T15:00:00Z')

describe('escolher', () => {
  test('planejador Opus, crítico Sonnet, revisão Opus, verificação no contêiner', () => {
    expect(escolher('planejar', 'baixo')).toMatchObject({ modelo: 'opus', conta: 'fabrica' })
    expect(escolher('criticar', 'alto')).toMatchObject({ modelo: 'sonnet' })
    expect(escolher('revisar', 'baixo')).toMatchObject({ modelo: 'opus' })
    expect(escolher('verificar', 'alto')).toEqual({
      executor: 'conteiner',
      conta: null,
      modelo: null,
    })
  })

  test('implementação de risco alto vai para o Opus; o resto, Sonnet', () => {
    expect(escolher('implementacao', 'alto').modelo).toBe('opus')
    expect(escolher('implementacao', 'medio').modelo).toBe('sonnet')
    expect(escolher('desenho', 'alto').modelo).toBe('sonnet')
  })
})

describe('lerRisco', () => {
  test('risco da triagem; sem ele, médio', () => {
    expect(lerRisco({ risco: 'alto' })).toBe('alto')
    expect(lerRisco({ risco: 'x' })).toBe('medio')
    expect(lerRisco(null)).toBe('medio')
  })
})

describe('disponivel', () => {
  const opus = escolher('planejar', 'baixo')
  test('cota esgotada: espera (sem alternativa autorizada); depois do horário, volta', () => {
    const sem = new Map([['fabrica', new Date('2026-11-29T16:00:00Z')]])
    expect(disponivel(opus, sem, AGORA)).toBeNull()
    expect(disponivel(opus, sem, new Date('2026-11-29T16:00:01Z'))).toEqual(opus)
    expect(disponivel(opus, new Map(), AGORA)).toEqual(opus)
  })
  test('contêiner não depende de cota', () => {
    const c = escolher('verificar', 'baixo')
    expect(disponivel(c, new Map([['fabrica', new Date('2099-01-01')]]), AGORA)).toEqual(c)
  })
})
