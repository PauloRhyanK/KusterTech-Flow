import { describe, expect, test } from 'vitest'
import { capacidadesDoTeste, modoDoTeste, parteDoTeste, temQaNaConfig } from './teste'

const QA = { imagem: 'node:22', subir: 'pnpm start', porta: 3000 }

describe('temQaNaConfig', () => {
  test('config com `qa` (imagem, subir e porta) conta', () => {
    expect(temQaNaConfig(JSON.stringify({ qa: QA }))).toBe(true)
    expect(temQaNaConfig(JSON.stringify({ protegidos: [], qa: { ...QA, semente: 'x' } }))).toBe(
      true,
    )
  })

  test('sem arquivo, ilegível, sem `qa` ou `qa` sem o essencial: não conta', () => {
    expect(temQaNaConfig(null)).toBe(false)
    expect(temQaNaConfig('{')).toBe(false)
    expect(temQaNaConfig('[]')).toBe(false)
    expect(temQaNaConfig(JSON.stringify({ verificacao: {} }))).toBe(false)
    expect(temQaNaConfig(JSON.stringify({ qa: { ...QA, subir: ' ' } }))).toBe(false)
    expect(temQaNaConfig(JSON.stringify({ qa: { ...QA, porta: '3000' } }))).toBe(false)
    expect(temQaNaConfig(JSON.stringify({ qa: { ...QA, porta: 0 } }))).toBe(false)
    expect(temQaNaConfig(JSON.stringify({ qa: { subir: 'x', porta: 1 } }))).toBe(false)
  })
})

describe('modoDoTeste', () => {
  test('com `qa` na config: ambiente temporário, mesmo que o site se publique sozinho', () => {
    expect(
      modoDoTeste({ chegaAoAr: 'PUBLICACAO', deployAutomatico: false, qaNaConfig: true }),
    ).toBe('ambiente')
    expect(modoDoTeste({ chegaAoAr: 'VERSAO', deployAutomatico: true, qaNaConfig: true })).toBe(
      'ambiente',
    )
  })

  test('sem `qa`: o site no ar, só se ele se publica sozinho; senão, nenhum', () => {
    expect(modoDoTeste({ chegaAoAr: 'VERSAO', deployAutomatico: true, qaNaConfig: false })).toBe(
      'site',
    )
    expect(
      modoDoTeste({ chegaAoAr: 'PUBLICACAO', deployAutomatico: false, qaNaConfig: false }),
    ).toBe(null)
    expect(modoDoTeste({ chegaAoAr: 'VERSAO', deployAutomatico: false, qaNaConfig: false })).toBe(
      null,
    )
  })
})

describe('parteDoTeste', () => {
  const parte = (chave: string, estado: string, qaNaConfig: boolean, deployAutomatico = false) => ({
    chave,
    estado,
    chegaAoAr: deployAutomatico ? 'VERSAO' : 'PUBLICACAO',
    deployAutomatico,
    qaNaConfig,
  })

  test('prefere a parte com `qa`; depois a que se publica sozinha; descartada nunca', () => {
    expect(
      parteDoTeste([parte('a', 'FEITA', false, true), parte('b', 'FEITA', true)])?.parte.chave,
    ).toBe('b')
    expect(parteDoTeste([parte('a', 'FEITA', false), parte('b', 'NO_AR', false, true)])).toEqual({
      parte: parte('b', 'NO_AR', false, true),
      modo: 'site',
    })
    expect(parteDoTeste([parte('a', 'DESCARTADA', true), parte('b', 'FEITA', false)])).toBeNull()
  })
})

describe('capacidadesDoTeste', () => {
  test('lê `teste`, `teste=a/b;c/d` e `teste-temporario`', () => {
    expect(capacidadesDoTeste(['implementacao'])).toEqual({ site: false, temporario: false })
    expect(capacidadesDoTeste(['teste'])).toEqual({ site: null, temporario: false })
    expect(capacidadesDoTeste(['teste=dono/a; dono/b', 'teste-temporario'])).toEqual({
      site: ['dono/a', 'dono/b'],
      temporario: true,
    })
    expect(capacidadesDoTeste(['teste-temporario'])).toEqual({ site: false, temporario: true })
    expect(capacidadesDoTeste(['teste=sem-barra;ok/repo'])).toEqual({
      site: ['ok/repo'],
      temporario: false,
    })
  })
})
