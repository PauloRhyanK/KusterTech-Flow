import { describe, expect, test } from 'vitest'
import { textoDoAviso, type AvisoDoPlantao } from './model'

const aviso: AvisoDoPlantao = {
  chave: 'k1',
  titulo: 'Entrega travada',
  projeto: 'Projeto Alfa',
  href: '/projetos/abc',
}

describe('textoDoAviso', () => {
  test('traz só título, projeto e link', () => {
    expect(textoDoAviso(aviso, 'https://flow.exemplo.test')).toBe(
      'Entrega travada\nProjeto Alfa\nhttps://flow.exemplo.test/projetos/abc',
    )
  })

  test('sem projeto, omite a linha do projeto', () => {
    expect(textoDoAviso({ ...aviso, projeto: null }, 'https://flow.exemplo.test')).toBe(
      'Entrega travada\nhttps://flow.exemplo.test/projetos/abc',
    )
  })

  test('sem endereço do Flow, omite o link', () => {
    expect(textoDoAviso(aviso, '')).toBe('Entrega travada\nProjeto Alfa')
  })

  test('barra final no endereço não duplica', () => {
    expect(textoDoAviso(aviso, 'https://flow.exemplo.test/')).toContain(
      'https://flow.exemplo.test/projetos/abc',
    )
    expect(textoDoAviso(aviso, 'https://flow.exemplo.test/')).not.toContain('test//')
  })

  test.each(['https://outro.exemplo.test/x', '#ancora', '//outro.exemplo.test/x', 'projetos/abc'])(
    'link só para um caminho do Flow: %s não vira link',
    (href) => {
      expect(textoDoAviso({ ...aviso, href }, 'https://flow.exemplo.test')).toBe(
        'Entrega travada\nProjeto Alfa',
      )
    },
  )

  test('do título, só a primeira linha (nada de trecho de log)', () => {
    expect(
      textoDoAviso(
        { ...aviso, titulo: 'Publicação falhou\nnpm ERR! code ELIFECYCLE\nsegredo=abc' },
        '',
      ),
    ).toBe('Publicação falhou\nProjeto Alfa')
  })

  test('título longo para em 200 caracteres', () => {
    const texto = textoDoAviso({ ...aviso, titulo: 'x'.repeat(500), projeto: null }, '')
    expect(texto).toBe('x'.repeat(200))
  })
})
