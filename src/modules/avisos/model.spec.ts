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
})
