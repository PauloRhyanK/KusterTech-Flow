import { describe, expect, test } from 'vitest'
import { conferirReutilizacao, itemParaImportarSchema, termosDaBusca, visivelPara } from './model'

describe('visivelPara', () => {
  const demanda = { projetoId: 'p1', clientes: ['c1'] }
  test('da empresa vale para todos; de projeto, só ele; de cliente, só projetos dele', () => {
    expect(visivelPara({ clienteId: null, projetoId: null }, demanda)).toBe(true)
    expect(visivelPara({ clienteId: null, projetoId: 'p1' }, demanda)).toBe(true)
    expect(visivelPara({ clienteId: null, projetoId: 'p2' }, demanda)).toBe(false)
    expect(visivelPara({ clienteId: 'c1', projetoId: null }, demanda)).toBe(true)
    expect(visivelPara({ clienteId: 'c2', projetoId: null }, demanda)).toBe(false)
    expect(visivelPara({ clienteId: 'c2', projetoId: 'p1' }, demanda)).toBe(false)
  })
  test('projeto sem cliente não vê item de cliente nenhum', () => {
    expect(
      visivelPara({ clienteId: 'c1', projetoId: null }, { projetoId: 'p1', clientes: [] }),
    ).toBe(false)
  })
})

describe('termosDaBusca', () => {
  test('palavras de 4+ letras, sem acento, sem repetição nem palavras vazias', () => {
    expect(termosDaBusca('Relatório mensal de custos para cada cliente, custos!')).toEqual([
      'relatorio',
      'mensal',
      'custos',
      'cada',
      'cliente',
    ])
  })
  test('no máximo 8', () => {
    expect(termosDaBusca('aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii')).toHaveLength(8)
  })
})

describe('conferirReutilizacao', () => {
  const visiveis = new Map([
    ['i1', { versao: 'abc123', util: true }],
    ['i2', { versao: 'v1', util: false }],
  ])
  test('item visível na versão certa passa', () => {
    expect(conferirReutilizacao([{ itemId: 'i1', versao: 'abc123' }], visiveis)).toEqual([])
  })
  test('item desatualizado, vencido ou ainda proposta é problema', () => {
    expect(conferirReutilizacao([{ itemId: 'i2', versao: 'v1' }], visiveis).join()).toMatch(
      /desatualizado/,
    )
  })
  test('item invisível (de outro cliente) ou versão errada é problema', () => {
    expect(conferirReutilizacao([{ itemId: 'i9', versao: 'x' }], visiveis).join()).toMatch(
      /não pode usar/,
    )
    expect(conferirReutilizacao([{ itemId: 'i1', versao: 'zzz' }], visiveis).join()).toMatch(
      /versão/,
    )
  })
})

describe('itemParaImportarSchema', () => {
  test('cataloga capacidade proposta usando o mesmo contrato de importação', () => {
    const entrada = {
      chave: 'sdk-exemplo',
      camada: 'biblioteca',
      titulo: 'SDK',
      resumo: 'Biblioteca de ensaio.',
      tipo: 'capacidade',
      versao: 'v1',
      situacao: 'proposta',
      origemUrl: 'https://example.org/guia',
    }
    expect(itemParaImportarSchema.parse(entrada)).toMatchObject({
      tipo: 'capacidade',
      situacao: 'proposta',
    })
  })
  test('aceita o item mínimo e recusa camada inventada', () => {
    const r = itemParaImportarSchema.parse({
      chave: 'decisoes-do-flow',
      camada: 'projeto',
      titulo: 'Decisões aprovadas do Flow',
      resumo: 'D13–D69, invariantes e aceites.',
      versao: 'abc123',
      projeto: 'KusterTech Flow',
    })
    expect(r).toMatchObject({ situacao: 'confirmado', cliente: null, origemUrl: null })
    expect(itemParaImportarSchema.safeParse({ ...r, camada: 'outra' }).success).toBe(false)
  })
  test('camada combina com o escopo', () => {
    const base = { chave: 'x', titulo: 'X', resumo: 'X.', versao: 'v1' }
    expect(
      itemParaImportarSchema.safeParse({ ...base, camada: 'empresa', projeto: 'Flow' }).success,
    ).toBe(false)
    expect(itemParaImportarSchema.safeParse({ ...base, camada: 'projeto' }).success).toBe(false)
    expect(itemParaImportarSchema.safeParse({ ...base, camada: 'biblioteca' }).success).toBe(true)
  })
})
