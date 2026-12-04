import { describe, expect, it } from 'vitest'
import { ehVaga, vagasLivres } from './vagas'

describe('vagasLivres', () => {
  it('devolve as anunciadas ainda não cadastradas, em ordem numérica', () => {
    const anunciadas = [
      'fabrica',
      'fabrica-api',
      'fabrica-api-10',
      'fabrica-api-2',
      'fabrica-api-3',
    ]
    expect(vagasLivres(anunciadas, ['fabrica-api', 'fabrica-api-3'])).toEqual([
      'fabrica-api-2',
      'fabrica-api-10',
    ])
  })

  it('ignora repetições', () => {
    expect(vagasLivres(['fabrica-api-2', 'fabrica-api-2'], [])).toEqual(['fabrica-api-2'])
  })
})

describe('ehVaga', () => {
  it('só aceita fabrica-api-N', () => {
    expect(ehVaga('fabrica-api')).toBe(false)
    expect(ehVaga('fabrica-api-2')).toBe(true)
  })
})
