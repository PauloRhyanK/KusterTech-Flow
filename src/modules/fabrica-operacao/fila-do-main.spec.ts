import { describe, expect, test } from 'vitest'
import { decidirIntegracaoMecanica, decidirNaVez, promover } from './fila-do-main'

const em = (min: number) => new Date(Date.UTC(2026, 11, 5, 12, min))
const MAIN = 'm'.repeat(40)
const HEAD = 'h'.repeat(40)

describe('promover', () => {
  test('o mais antigo aguardando de cada repositório sem item na vez', () => {
    expect(
      promover([
        { id: 'b', repositorioId: 'r1', estado: 'aguardando', entrouEm: em(2) },
        { id: 'a', repositorioId: 'r1', estado: 'aguardando', entrouEm: em(1) },
        { id: 'c', repositorioId: 'r2', estado: 'aguardando', entrouEm: em(3) },
      ]).sort(),
    ).toEqual(['a', 'c'])
  })

  test('repositório com item na vez não promove ninguém', () => {
    expect(
      promover([
        { id: 'a', repositorioId: 'r1', estado: 'na_vez', entrouEm: em(5) },
        { id: 'b', repositorioId: 'r1', estado: 'aguardando', entrouEm: em(1) },
      ]),
    ).toEqual([])
  })

  test('itens encerrados não contam', () => {
    expect(
      promover([
        { id: 'a', repositorioId: 'r1', estado: 'mergeado', entrouEm: em(0) },
        { id: 'b', repositorioId: 'r1', estado: 'aguardando', entrouEm: em(1) },
      ]),
    ).toEqual(['b'])
  })
})

describe('decidirNaVez', () => {
  const base = {
    headDoPr: HEAD,
    headDoItem: HEAD,
    estadoDoPr: 'ABERTO' as const,
    mainAtual: MAIN,
    verificacao: { codigo: 0, shaBase: MAIN } as { codigo: number; shaBase?: string } | null,
  }

  test.each([
    ['PR mergeado por fora', { estadoDoPr: 'MERGEADO' as const }, 'ja_mergeado'],
    ['PR fechado', { estadoDoPr: 'FECHADO' as const }, 'cancelar'],
    ['head mudou', { headDoPr: 'x'.repeat(40) }, 'cancelar'],
    ['PR sumiu', { headDoPr: null }, 'cancelar'],
    ['sem verificação', { verificacao: null }, 'aguardar'],
    ['verificação vermelha', { verificacao: { codigo: 1, shaBase: MAIN } }, 'devolver'],
    ['worker antigo, sem shaBase', { verificacao: { codigo: 0 } }, 'mergear'],
    ['verificado sobre o main atual', {}, 'mergear'],
    ['main andou', { verificacao: { codigo: 0, shaBase: 'v'.repeat(40) } }, 'mergear'],
  ])('%s', (_, extra, esperado) => {
    expect(decidirNaVez({ ...base, ...extra })).toBe(esperado)
  })
})

describe('decidirIntegracaoMecanica', () => {
  const pronto = {
    aprovado: true,
    rascunho: false,
    protegido: false,
    integracao: 'MERGEABLE' as const,
    contemBase: true,
    ci: 'SUCCESS' as const,
  }

  test.each([
    [{}, 'mergear'],
    [{ aprovado: false }, 'aguardar'],
    [{ rascunho: true }, 'aguardar'],
    [{ protegido: true }, 'protegido'],
    [{ integracao: 'UNKNOWN' }, 'aguardar'],
    [{ integracao: 'CONFLICTING' }, 'conflito'],
    [{ contemBase: false, ci: 'PENDING' }, 'atualizar'],
    [{ ci: null }, 'aguardar'],
    [{ ci: 'PENDING' }, 'aguardar'],
    [{ ci: 'FAILURE' }, 'ci_falhou'],
    [{ ci: 'ERROR' }, 'ci_falhou'],
  ] as const)('com %j devolve %s', (entrada, esperado) => {
    expect(decidirIntegracaoMecanica({ ...pronto, ...entrada })).toBe(esperado)
  })
})
