import { describe, expect, test } from 'vitest'
import { novosAvisos, type AvisoDaChave } from './avisos-da-chave'

const tipoDaConta = (chave: string) => (chave === 'fabrica-api' ? 'api' : 'assinatura')
const aviso = (tipo: AvisoDaChave['tipo']): AvisoDaChave => ({
  tipo,
  em: '2026-12-01T10:00:00.000Z',
})

describe('novosAvisos', () => {
  test('assinatura para a chave: passou_para_chave', () => {
    expect(
      novosAvisos(
        { contaAtual: 'fabrica-reserva', gasto: 0 },
        { contaAtual: 'fabrica-api', gasto: 0 },
        50,
        tipoDaConta,
        [],
      ),
    ).toEqual(['passou_para_chave'])
  })

  test('chave para a assinatura: voltou_para_assinatura', () => {
    expect(
      novosAvisos(
        { contaAtual: 'fabrica-api', gasto: 10 },
        { contaAtual: 'fabrica-reserva', gasto: 10 },
        50,
        tipoDaConta,
        [],
      ),
    ).toEqual(['voltou_para_assinatura'])
  })

  test('primeira execução da demanda: na chave avisa, em assinatura não', () => {
    expect(
      novosAvisos(
        { contaAtual: null, gasto: 0 },
        { contaAtual: 'fabrica-api', gasto: 0 },
        50,
        tipoDaConta,
        [],
      ),
    ).toEqual(['passou_para_chave'])
    expect(
      novosAvisos(
        { contaAtual: null, gasto: 0 },
        { contaAtual: 'fabrica-reserva', gasto: 0 },
        50,
        tipoDaConta,
        [],
      ),
    ).toEqual([])
  })

  test('entre duas assinaturas: nenhum aviso de troca', () => {
    expect(
      novosAvisos(
        { contaAtual: 'fabrica', gasto: 0 },
        { contaAtual: 'fabrica-reserva', gasto: 0 },
        50,
        tipoDaConta,
        [],
      ),
    ).toEqual([])
  })

  test('gasto abaixo de 80% do teto não avisa nada', () => {
    const conta = 'fabrica-api'
    expect(
      novosAvisos(
        { contaAtual: conta, gasto: 5 },
        { contaAtual: conta, gasto: 39.9 },
        50,
        tipoDaConta,
        [],
      ),
    ).toEqual([])
  })

  test('gasto de 39 para 41 com teto 50: chave_80, uma vez só', () => {
    const conta = 'fabrica-api'
    const a = { contaAtual: conta, gasto: 39 }
    const d = { contaAtual: conta, gasto: 41 }
    expect(novosAvisos(a, d, 50, tipoDaConta, [])).toEqual(['chave_80'])
    expect(novosAvisos(a, d, 50, tipoDaConta, [aviso('chave_80')])).toEqual([])
  })

  test('gasto que chega a 50 com teto 50: teto, uma vez só', () => {
    const conta = 'fabrica-api'
    const a = { contaAtual: conta, gasto: 41 }
    const d = { contaAtual: conta, gasto: 50 }
    expect(novosAvisos(a, d, 50, tipoDaConta, [aviso('chave_80')])).toEqual(['teto'])
    expect(novosAvisos(a, d, 50, tipoDaConta, [aviso('chave_80'), aviso('teto')])).toEqual([])
  })

  test('pulo direto de 10 para 55: só teto, sem chave_80', () => {
    const conta = 'fabrica-api'
    expect(
      novosAvisos(
        { contaAtual: conta, gasto: 10 },
        { contaAtual: conta, gasto: 55 },
        50,
        tipoDaConta,
        [],
      ),
    ).toEqual(['teto'])
  })

  test('sem teto não há aviso de gasto; nenhuma mudança: nada', () => {
    const conta = 'fabrica-api'
    const a = { contaAtual: conta, gasto: 100 }
    expect(novosAvisos(a, a, null, tipoDaConta, [])).toEqual([])
    expect(novosAvisos(a, a, 0, tipoDaConta, [])).toEqual([])
    expect(
      novosAvisos(
        { contaAtual: conta, gasto: 1 },
        { contaAtual: conta, gasto: 1 },
        50,
        tipoDaConta,
        [],
      ),
    ).toEqual([])
  })
})
