import { describe, expect, test } from 'vitest'
import { TODOS, bloqueia, lerToolkit, perfilDaEtapa, resumoDoToolkit } from './toolkit'

describe('lerToolkit', () => {
  test('worker antigo (sem cabeçalho) não conferiu; ok é tudo instalado', () => {
    expect(lerToolkit(null)).toBeNull()
    expect(lerToolkit('ok')).toEqual({})
  })

  test('perfis com ferramentas faltando', () => {
    expect(lerToolkit('engenheiro:claude+git,verificador:docker')).toEqual({
      engenheiro: ['claude', 'git'],
      verificador: ['docker'],
    })
  })

  test('manifesto ilegível ou cabeçalho fora do formato bloqueiam tudo', () => {
    expect(lerToolkit('manifesto:ilegivel')).toEqual({ [TODOS]: ['manifesto ilegível'] })
    for (const ruim of [
      '',
      'x',
      'Engenheiro:claude',
      'engenheiro:claude git',
      'a:b,',
      'z'.repeat(600),
    ]) {
      expect(lerToolkit(ruim)).toHaveProperty(TODOS)
    }
  })
})

describe('bloqueia', () => {
  test('perfil faltando ou tudo bloqueado; sem conferência nada bloqueia', () => {
    const f = lerToolkit('verificador:docker')
    expect(bloqueia(f, 'verificador')).toBe(true)
    expect(bloqueia(f, 'engenheiro')).toBe(false)
    expect(bloqueia(lerToolkit('manifesto:ilegivel'), 'engenheiro')).toBe(true)
    expect(bloqueia(null, 'engenheiro')).toBe(false)
    expect(bloqueia({}, 'constructor')).toBe(false)
  })
})

describe('perfilDaEtapa', () => {
  test('papel livre do plano cai no engenheiro; perfil do manifesto vale como é', () => {
    expect(perfilDaEtapa('backend')).toBe('engenheiro')
    expect(perfilDaEtapa('frontend')).toBe('engenheiro')
    expect(perfilDaEtapa('revisor')).toBe('revisor')
    expect(perfilDaEtapa('constructor')).toBe('engenheiro')
  })
})

describe('resumoDoToolkit', () => {
  test('texto curto ou nada', () => {
    expect(resumoDoToolkit(lerToolkit('engenheiro:claude,verificador:docker'))).toBe(
      'engenheiro: claude · verificador: docker',
    )
    expect(resumoDoToolkit({})).toBeNull()
    expect(resumoDoToolkit(lerToolkit('manifesto:ilegivel'))).toBe(
      'nenhum perfil liberado (manifesto ilegível)',
    )
    expect(resumoDoToolkit(null)).toBeNull()
  })
})
