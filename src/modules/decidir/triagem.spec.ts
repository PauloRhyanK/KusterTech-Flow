import { describe, expect, test } from 'vitest'
import { AVISO_DA_ANALISE_QUE_FALHOU, cartaoDaTriagem } from './triagem'

const base = { classe: 'pedido' as const, analise: 'Pede exportar em CSV.' }

describe('cartaoDaTriagem (F4)', () => {
  test('a recomendada vem primeiro; as outras na ordem de sempre', () => {
    expect(cartaoDaTriagem({ ...base, recomendacao: 'aceitar' }).acoes).toEqual([
      { chave: 'aceitar_pedido', rotulo: 'Aceitar' },
      { chave: 'ajustar_pedido', rotulo: 'Ajustar e aceitar' },
      { chave: 'recusar_pedido', rotulo: 'Recusar' },
    ])
    const recusar = cartaoDaTriagem({
      ...base,
      recomendacao: 'recusar',
      respostaAoUsuario: 'Já existe em Relatórios.',
    })
    expect(recusar.acoes.map((a) => a.chave)).toEqual([
      'recusar_pedido',
      'aceitar_pedido',
      'ajustar_pedido',
    ])
    expect(recusar).toMatchObject({
      analise: 'Pede exportar em CSV.',
      falhou: false,
      recomendacao: 'Recomendo recusar o pedido.',
      respostaAoUsuario: 'Já existe em Relatórios.',
      textoAjustado: null,
    })
    const ajustar = cartaoDaTriagem({ ...base, recomendacao: 'ajustar', textoAjustado: 'CSV.' })
    expect(ajustar.acoes[0]!.chave).toBe('ajustar_pedido')
    expect(ajustar.textoAjustado).toBe('CSV.')
  })

  test('a análise que falhou: sem recomendação, com o aviso', () => {
    expect(cartaoDaTriagem({ falhou: true })).toEqual({
      analise: null,
      falhou: true,
      aviso: AVISO_DA_ANALISE_QUE_FALHOU,
      recomendacao: null,
      acoes: [
        { chave: 'aceitar_pedido', rotulo: 'Aceitar' },
        { chave: 'ajustar_pedido', rotulo: 'Ajustar e aceitar' },
        { chave: 'recusar_pedido', rotulo: 'Recusar' },
      ],
      textoAjustado: null,
      respostaAoUsuario: null,
    })
    expect(AVISO_DA_ANALISE_QUE_FALHOU).toMatch(/a análise falhou/i)
  })
})
