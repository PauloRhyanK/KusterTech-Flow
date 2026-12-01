import { describe, expect, test } from 'vitest'
import { alturaCortada, resumoDaComparacao } from './comparacao-visual'

const pronta = {
  estado: 'pronta',
  percentual: 3.2,
  regioes: [{}, {}, {}, {}],
  alturaAprovada: 1400,
  alturaImplementada: 1420,
  motivo: null,
}

describe('resumoDaComparacao', () => {
  test('pronta com regiões: percentual com vírgula e número de regiões', () => {
    expect(resumoDaComparacao(pronta)).toBe('3,2% diferente · 4 regiões')
    expect(resumoDaComparacao({ ...pronta, regioes: [{}], percentual: 0.05 })).toBe(
      '0,05% diferente · 1 região',
    )
  })

  test('sem regiões é "Sem diferença visível"', () => {
    expect(resumoDaComparacao({ ...pronta, percentual: 0, regioes: [] })).toBe(
      'Sem diferença visível',
    )
  })

  test('falha é "Sem comparação: <motivo>", nunca 0%', () => {
    const r = resumoDaComparacao({
      ...pronta,
      estado: 'falhou',
      percentual: null,
      regioes: [],
      motivo: 'tela grande demais para comparar',
    })
    expect(r).toBe('Sem comparação: tela grande demais para comparar')
    expect(r).not.toContain('0%')
    expect(
      resumoDaComparacao({ ...pronta, estado: 'falhou', percentual: null, motivo: null }),
    ).toBe('Sem comparação: motivo não informado')
    // pronta sem percentual também não vira 0%
    expect(resumoDaComparacao({ ...pronta, percentual: null })).toBe(
      'Sem comparação: resultado sem medida',
    )
  })

  test('alturas que diferem mais de 10% entram no resumo', () => {
    expect(resumoDaComparacao({ ...pronta, alturaAprovada: 900, alturaImplementada: 1400 })).toBe(
      '3,2% diferente · 4 regiões · alturas diferentes (900 × 1400 px)',
    )
    expect(resumoDaComparacao({ ...pronta, alturaAprovada: 1000, alturaImplementada: 1100 })).toBe(
      '3,2% diferente · 4 regiões',
    )
  })
})

describe('alturaCortada', () => {
  test('sempre que a altura comparada é menor que a da implementada', () => {
    // a implementada mais alta que a aprovada: a parte de baixo não foi comparada
    expect(
      alturaCortada({ alturaAprovada: 900, alturaImplementada: 1400, alturaComparada: 900 }),
    ).toBe(900)
    // o limite de 6000 px
    expect(
      alturaCortada({ alturaAprovada: 7000, alturaImplementada: 6500, alturaComparada: 6000 }),
    ).toBe(6000)
    // a aprovada mais alta: a implementada inteira foi comparada
    expect(
      alturaCortada({ alturaAprovada: 1500, alturaImplementada: 1490, alturaComparada: 1490 }),
    ).toBeNull()
    expect(
      alturaCortada({ alturaAprovada: 900, alturaImplementada: 900, alturaComparada: 900 }),
    ).toBeNull()
    expect(
      alturaCortada({ alturaAprovada: null, alturaImplementada: null, alturaComparada: null }),
    ).toBeNull()
  })
})
