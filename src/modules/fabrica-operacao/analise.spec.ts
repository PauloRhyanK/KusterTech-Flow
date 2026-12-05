import { describe, expect, test } from 'vitest'
import { lerAnalise, lerAnaliseGravada } from './analise'

const base = {
  classe: 'pedido',
  analise: 'O usuário quer exportar a lista.',
  recomendacao: 'aceitar',
}

describe('lerAnalise (F4: saída do turno analisar_pedido)', () => {
  test('válida: só os campos da recomendação ficam', () => {
    expect(lerAnalise(base)).toEqual(base)
    expect(lerAnalise({ ...base, classe: 'bug_claro', textoAjustado: 'x' })).toEqual({
      ...base,
      classe: 'bug_claro',
    })
    expect(
      lerAnalise({ ...base, recomendacao: 'ajustar', textoAjustado: '  Exportar CSV.  ' }),
    ).toEqual({ ...base, recomendacao: 'ajustar', textoAjustado: 'Exportar CSV.' })
    expect(
      lerAnalise({
        ...base,
        recomendacao: 'recusar',
        respostaAoUsuario: 'Já existe em Relatórios.',
      }),
    ).toEqual({ ...base, recomendacao: 'recusar', respostaAoUsuario: 'Já existe em Relatórios.' })
  })

  test('ajustar sem texto é inválida', () => {
    expect(lerAnalise({ ...base, recomendacao: 'ajustar' })).toBeNull()
    expect(lerAnalise({ ...base, recomendacao: 'ajustar', textoAjustado: '   ' })).toBeNull()
  })

  test('recusar sem resposta ao usuário é inválida', () => {
    expect(lerAnalise({ ...base, recomendacao: 'recusar' })).toBeNull()
    expect(lerAnalise({ ...base, recomendacao: 'recusar', respostaAoUsuario: '' })).toBeNull()
  })

  test('fora do formato é inválida', () => {
    expect(lerAnalise(null)).toBeNull()
    expect(lerAnalise({ ...base, classe: 'talvez' })).toBeNull()
    expect(lerAnalise({ ...base, recomendacao: 'adiar' })).toBeNull()
    expect(lerAnalise({ ...base, analise: '' })).toBeNull()
    expect(lerAnalise({ ...base, analise: 'a'.repeat(801) })).toBeNull()
    expect(
      lerAnalise({ ...base, recomendacao: 'ajustar', textoAjustado: 'a'.repeat(4001) }),
    ).toBeNull()
    expect(
      lerAnalise({ ...base, recomendacao: 'recusar', respostaAoUsuario: 'a'.repeat(1001) }),
    ).toBeNull()
  })
})

describe('lerAnaliseGravada', () => {
  test('a análise, a falha ou nada', () => {
    expect(lerAnaliseGravada({ ...base, em: '2026-12-05T10:00:00.000Z' })).toEqual(base)
    expect(lerAnaliseGravada({ falhou: true, em: '2026-12-05T10:00:00.000Z' })).toEqual({
      falhou: true,
    })
    expect(lerAnaliseGravada(null)).toBeNull()
    expect(lerAnaliseGravada({ classe: 'x' })).toBeNull()
  })
})

describe('revisão da F4', () => {
  test('bug claro que não recomenda aceitar vira pedido (vai ao dono)', () => {
    expect(
      lerAnalise({
        classe: 'bug_claro',
        analise: 'x',
        recomendacao: 'recusar',
        respostaAoUsuario: 'não vamos fazer',
      })?.classe,
    ).toBe('pedido')
    expect(lerAnalise({ classe: 'bug_claro', analise: 'x', recomendacao: 'aceitar' })?.classe).toBe(
      'bug_claro',
    )
  })
})
