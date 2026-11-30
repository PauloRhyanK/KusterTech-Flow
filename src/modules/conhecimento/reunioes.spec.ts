import { describe, expect, test } from 'vitest'
import {
  desfechoDoConflito,
  intervaloPedido,
  minuto,
  motivoDaContestacao,
  podeConfirmarSozinho,
  trechoPrincipal,
  vaiAoDecidir,
} from './model'

describe('vaiAoDecidir', () => {
  test('decisão e regra vão ao Decidir; fato simples fica na curadoria', () => {
    expect(vaiAoDecidir({ tipo: 'decisao', emConflito: false })).toBe(true)
    expect(vaiAoDecidir({ tipo: 'regra', emConflito: false })).toBe(true)
    expect(vaiAoDecidir({ tipo: 'requisito', emConflito: false })).toBe(false)
    expect(vaiAoDecidir({ tipo: 'processo', emConflito: false })).toBe(false)
  })
  test('qualquer proposta em conflito vai ao Decidir', () => {
    expect(vaiAoDecidir({ tipo: 'requisito', emConflito: true })).toBe(true)
  })
})

describe('podeConfirmarSozinho', () => {
  const base = { situacao: 'proposta', tipo: 'decisao', emConflito: false, temFonte: true }
  test('proposta com fonte e sem conflito pode ser confirmada direto', () => {
    expect(podeConfirmarSozinho(base)).toBeNull()
  })
  test('em conflito: nenhuma reunião revoga a outra sozinha (AC22)', () => {
    expect(podeConfirmarSozinho({ ...base, emConflito: true })).toMatch(/discorda/)
  })
  test('já decidida ou sem fonte: recusa', () => {
    expect(podeConfirmarSozinho({ ...base, situacao: 'confirmado' })).toMatch(/já foi/)
    expect(podeConfirmarSozinho({ ...base, temFonte: false })).toMatch(/fonte/)
  })
})

describe('desfechoDoConflito (AC22)', () => {
  test('vale a existente: a nova é rejeitada e a existente confirmada', () => {
    expect(desfechoDoConflito('existente', { nova: 'proposta', existente: 'confirmado' })).toEqual({
      nova: 'rejeitado',
      existente: null,
    })
    expect(desfechoDoConflito('existente', { nova: 'proposta', existente: 'proposta' })).toEqual({
      nova: 'rejeitado',
      existente: 'confirmado',
    })
  })
  test('vale a nova: a existente confirmada é substituída, a proposta é rejeitada', () => {
    expect(desfechoDoConflito('nova', { nova: 'proposta', existente: 'confirmado' })).toEqual({
      nova: 'confirmado',
      existente: 'substituido',
    })
    expect(desfechoDoConflito('nova', { nova: 'proposta', existente: 'proposta' })).toEqual({
      nova: 'confirmado',
      existente: 'rejeitado',
    })
    expect(desfechoDoConflito('nova', { nova: 'proposta', existente: 'desatualizado' })).toEqual({
      nova: 'confirmado',
      existente: 'arquivado',
    })
  })
  test('com as minhas palavras: a nova vira o texto do dono e vale', () => {
    expect(desfechoDoConflito('propria', { nova: 'proposta', existente: 'confirmado' })).toEqual({
      nova: 'confirmado',
      existente: 'substituido',
    })
  })
  test('lado que já saiu (rejeitado, arquivado) não muda', () => {
    expect(desfechoDoConflito('nova', { nova: 'proposta', existente: 'arquivado' })).toEqual({
      nova: 'confirmado',
      existente: null,
    })
  })
})

describe('motivoDaContestacao', () => {
  test('pede uma frase do que está errado', () => {
    expect(motivoDaContestacao('  ')).toEqual({ erro: expect.stringMatching(/errado/) })
    expect(motivoDaContestacao('só vale para preços')).toEqual({ texto: 'só vale para preços' })
    expect(motivoDaContestacao('x'.repeat(301))).toEqual({ erro: expect.stringMatching(/300/) })
  })
})

describe('minuto', () => {
  test('mm:ss até uma hora; h:mm:ss depois', () => {
    expect(minuto(0)).toBe('00:00')
    expect(minuto(760)).toBe('12:40')
    expect(minuto(3850)).toBe('1:04:10')
  })
})

describe('trechoPrincipal', () => {
  test('o trecho mais cedo que tem minuto; sem minuto, o primeiro', () => {
    expect(
      trechoPrincipal([
        { inicioSeg: 300, fimSeg: 320, texto: 'b' },
        { inicioSeg: 120, fimSeg: 130, texto: 'a' },
      ]),
    ).toEqual({ inicioSeg: 120, fimSeg: 130, texto: 'a' })
    expect(trechoPrincipal([{ inicioSeg: null, fimSeg: null, texto: 'c' }])).toEqual({
      inicioSeg: null,
      fimSeg: null,
      texto: 'c',
    })
    expect(trechoPrincipal([])).toBeNull()
  })
})

describe('intervaloPedido', () => {
  test('sem Range: o arquivo todo', () => {
    expect(intervaloPedido(null, 1000)).toEqual({ inicio: 0, fim: 999, parcial: false })
  })
  test('bytes=a-b, bytes=a- e bytes=-n', () => {
    expect(intervaloPedido('bytes=100-199', 1000)).toEqual({ inicio: 100, fim: 199, parcial: true })
    expect(intervaloPedido('bytes=900-', 1000)).toEqual({ inicio: 900, fim: 999, parcial: true })
    expect(intervaloPedido('bytes=-100', 1000)).toEqual({ inicio: 900, fim: 999, parcial: true })
    expect(intervaloPedido('bytes=500-5000', 1000)).toEqual({
      inicio: 500,
      fim: 999,
      parcial: true,
    })
  })
  test('arquivo vazio: nada a entregar', () => {
    expect(intervaloPedido(null, 0)).toBeNull()
  })
  test('fora do arquivo ou malformado: inválido', () => {
    expect(intervaloPedido('bytes=1000-', 1000)).toBeNull()
    expect(intervaloPedido('bytes=5-2', 1000)).toBeNull()
    expect(intervaloPedido('bytes=0-1,5-9', 1000)).toBeNull()
    expect(intervaloPedido('linhas=0-1', 1000)).toBeNull()
  })
})
