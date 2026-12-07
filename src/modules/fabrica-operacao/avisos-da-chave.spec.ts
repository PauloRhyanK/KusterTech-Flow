import { describe, expect, test } from 'vitest'
import { novosAvisos, type AvisoDaChave } from './avisos-da-chave'

const tipoDaConta = (chave: string) => (chave.startsWith('fabrica-api') ? 'api' : 'assinatura')
const aviso = (tipo: AvisoDaChave['tipo'], conta?: string): AvisoDaChave => ({
  tipo,
  em: '2026-12-01T10:00:00.000Z',
  ...(conta ? { conta } : {}),
})
const na = <C extends string | null>(conta: C) => ({ contaAtual: conta })
const gastos = (...pares: [string, number][]) => new Map(pares)

describe('novosAvisos', () => {
  test('assinatura para a chave: passou_para_chave', () => {
    expect(
      novosAvisos(
        na('fabrica-reserva'),
        na('fabrica-api'),
        { 'fabrica-api': 50 },
        gastos(),
        tipoDaConta,
        [],
      ),
    ).toEqual([{ tipo: 'passou_para_chave', conta: 'fabrica-api' }])
  })

  test('chave para a assinatura: voltou_para_assinatura', () => {
    expect(
      novosAvisos(
        na('fabrica-api'),
        na('fabrica-reserva'),
        { 'fabrica-api': 50 },
        gastos(['fabrica-api', 10]),
        tipoDaConta,
        [],
      ),
    ).toEqual([{ tipo: 'voltou_para_assinatura', conta: 'fabrica-api' }])
  })

  test('primeira execução da demanda: na chave avisa, em assinatura não', () => {
    expect(novosAvisos(na(null), na('fabrica-api'), {}, gastos(), tipoDaConta, [])).toEqual([
      { tipo: 'passou_para_chave', conta: 'fabrica-api' },
    ])
    expect(novosAvisos(na(null), na('fabrica-reserva'), {}, gastos(), tipoDaConta, [])).toEqual([])
  })

  test('entre duas assinaturas: nenhum aviso de troca', () => {
    expect(
      novosAvisos(na('fabrica'), na('fabrica-reserva'), {}, gastos(), tipoDaConta, []),
    ).toEqual([])
  })

  test('gasto abaixo de 80% do teto não avisa nada', () => {
    const c = na('fabrica-api')
    expect(
      novosAvisos(c, c, { 'fabrica-api': 50 }, gastos(['fabrica-api', 39.9]), tipoDaConta, []),
    ).toEqual([])
  })

  test('gasto de 39 para 41 com teto 50: chave_80 da conta, uma vez só', () => {
    const c = na('fabrica-api')
    const t = { 'fabrica-api': 50 }
    const g = gastos(['fabrica-api', 41])
    expect(novosAvisos(c, c, t, g, tipoDaConta, [])).toEqual([
      { tipo: 'chave_80', conta: 'fabrica-api' },
    ])
    expect(novosAvisos(c, c, t, g, tipoDaConta, [aviso('chave_80', 'fabrica-api')])).toEqual([])
  })

  test('gasto que chega a 50 com teto 50: teto da conta, uma vez só', () => {
    const c = na('fabrica-api')
    const t = { 'fabrica-api': 50 }
    const g = gastos(['fabrica-api', 50])
    const ja80 = aviso('chave_80', 'fabrica-api')
    expect(novosAvisos(c, c, t, g, tipoDaConta, [ja80])).toEqual([
      { tipo: 'teto', conta: 'fabrica-api' },
    ])
    expect(novosAvisos(c, c, t, g, tipoDaConta, [ja80, aviso('teto', 'fabrica-api')])).toEqual([])
  })

  test('pulo direto de 10 para 55: só teto, sem chave_80', () => {
    const c = na('fabrica-api')
    expect(
      novosAvisos(c, c, { 'fabrica-api': 50 }, gastos(['fabrica-api', 55]), tipoDaConta, []),
    ).toEqual([{ tipo: 'teto', conta: 'fabrica-api' }])
  })

  test('sem teto não há aviso de gasto; nenhuma mudança: nada', () => {
    const c = na('fabrica-api')
    const g = gastos(['fabrica-api', 100])
    expect(novosAvisos(c, c, {}, g, tipoDaConta, [])).toEqual([])
    expect(novosAvisos(c, c, { 'fabrica-api': 0 }, g, tipoDaConta, [])).toEqual([])
    expect(
      novosAvisos(c, c, { 'fabrica-api': 50 }, gastos(['fabrica-api', 1]), tipoDaConta, []),
    ).toEqual([])
  })

  test('cada chave avisa a sua vez: fabrica-api passa de 80%, depois fabrica-api-2', () => {
    const t = { 'fabrica-api': 50, 'fabrica-api-2': 20 }
    const primeira = novosAvisos(
      na('fabrica-api'),
      na('fabrica-api'),
      t,
      gastos(['fabrica-api', 41]),
      tipoDaConta,
      [],
    )
    expect(primeira).toEqual([{ tipo: 'chave_80', conta: 'fabrica-api' }])
    const gravados = [aviso('chave_80', 'fabrica-api')]
    const segunda = novosAvisos(
      na('fabrica-api-2'),
      na('fabrica-api-2'),
      t,
      gastos(['fabrica-api', 41], ['fabrica-api-2', 17]),
      tipoDaConta,
      gravados,
    )
    expect(segunda).toEqual([{ tipo: 'chave_80', conta: 'fabrica-api-2' }])
  })

  test('o aviso antigo, sem conta, vale para a chave fabrica-api', () => {
    const c = na('fabrica-api')
    const t = { 'fabrica-api': 50 }
    const g = gastos(['fabrica-api', 41])
    expect(novosAvisos(c, c, t, g, tipoDaConta, [aviso('chave_80')])).toEqual([])
    const outra = na('fabrica-api-2')
    expect(
      novosAvisos(
        outra,
        outra,
        { 'fabrica-api-2': 20 },
        gastos(['fabrica-api-2', 17]),
        tipoDaConta,
        [aviso('chave_80')],
      ),
    ).toEqual([{ tipo: 'chave_80', conta: 'fabrica-api-2' }])
  })
})
