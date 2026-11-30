import { describe, expect, test } from 'vitest'
import { chaveDaProposta, PREFIXO_DA_PROPOSTA, resultadoDoWorkerSchema } from './extracao'

const FONTE = '11111111-2222-3333-4444-555555555555'

describe('chave da proposta extraída (AC21)', () => {
  test('o mesmo título com acento, caixa ou espaços diferentes dá a mesma chave', () => {
    expect(chaveDaProposta(FONTE, 'decisao', 'Decisão de Preço')).toBe(
      chaveDaProposta(FONTE, 'decisao', '  decisao   de preço '),
    )
  })
  test('tipo ou fonte diferentes dão chaves diferentes; a chave começa pelo prefixo da fonte', () => {
    const c = chaveDaProposta(FONTE, 'decisao', 'Prazo')
    expect(c).not.toBe(chaveDaProposta(FONTE, 'regra', 'Prazo'))
    expect(c.startsWith(PREFIXO_DA_PROPOSTA(FONTE))).toBe(true)
    expect(c.length).toBeLessThanOrEqual(80)
  })
})

describe('corpo do resultado do worker', () => {
  const frag = (ordem: number, inicioSeg: number, fimSeg: number) => ({
    ordem,
    inicioSeg,
    fimSeg,
    texto: `trecho ${ordem}`,
  })

  test('transcrição com ordem consecutiva e tempos válidos passa', () => {
    const r = resultadoDoWorkerSchema.safeParse({
      tentativa: 1,
      fragmentos: [frag(0, 0, 60), frag(1, 60, 125)],
    })
    expect(r.success).toBe(true)
  })
  test('ordem quebrada ou fim antes do início é recusado', () => {
    expect(
      resultadoDoWorkerSchema.safeParse({
        tentativa: 1,
        fragmentos: [frag(0, 0, 5), frag(2, 5, 9)],
      }).success,
    ).toBe(false)
    expect(
      resultadoDoWorkerSchema.safeParse({ tentativa: 1, fragmentos: [frag(0, 9, 5)] }).success,
    ).toBe(false)
  })
  test('extração com tipo fora da lista é recusada; falha curta passa', () => {
    const item = {
      tipo: 'ordem',
      dimensao: 'negocio',
      titulo: 'x',
      resumo: 'y',
      fragmentos: [0],
    }
    expect(
      resultadoDoWorkerSchema.safeParse({
        tentativa: 1,
        itens: [item],
        modelo: 'sonnet',
        custoUsd: 0,
      }).success,
    ).toBe(false)
    expect(
      resultadoDoWorkerSchema.safeParse({
        tentativa: 1,
        itens: [{ ...item, tipo: 'decisao' }],
        modelo: 'sonnet',
        custoUsd: 0.1,
      }).success,
    ).toBe(true)
    expect(resultadoDoWorkerSchema.safeParse({ tentativa: 2, falha: 'sem memória' }).success).toBe(
      true,
    )
  })
})

describe('extração com conflito (AC22)', () => {
  const item = {
    tipo: 'decisao',
    dimensao: 'negocio',
    titulo: 'Quem aprova',
    resumo: 'A Marta aprova.',
    fragmentos: [0],
  }
  const corpo = (extra: object) => ({
    tentativa: 1,
    itens: [{ ...item, ...extra }],
    modelo: 'sonnet',
    custoUsd: 0,
  })
  test('sem `contradiz` continua valendo (worker antigo)', () => {
    expect(resultadoDoWorkerSchema.safeParse(corpo({})).success).toBe(true)
  })
  test('`contradiz` aceita até 3 ids de item', () => {
    expect(resultadoDoWorkerSchema.safeParse(corpo({ contradiz: [FONTE] })).success).toBe(true)
    expect(
      resultadoDoWorkerSchema.safeParse(corpo({ contradiz: [FONTE, FONTE, FONTE, FONTE] })).success,
    ).toBe(false)
    expect(resultadoDoWorkerSchema.safeParse(corpo({ contradiz: ['E1'] })).success).toBe(false)
  })
})
