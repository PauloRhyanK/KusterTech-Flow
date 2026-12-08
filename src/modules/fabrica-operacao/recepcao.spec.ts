import { describe, expect, test, vi } from 'vitest'
import { resultadoSchema } from './recepcao'

// o contrato é puro; o módulo da recepção abre o banco ao ser importado
vi.mock('@/lib/db', () => ({ db: {} }))

describe('pr_aberto', () => {
  const prAberto = { tipo: 'pr_aberto', prUrl: 'https://github.com/org/repo/pull/1' }
  const aceita = (extra: object) => resultadoSchema.safeParse({ ...prAberto, ...extra }).success

  test('aceita sem semChecagem e com semChecagem true', () => {
    expect(aceita({})).toBe(true)
    expect(resultadoSchema.parse({ ...prAberto, semChecagem: true })).toEqual({
      ...prAberto,
      semChecagem: true,
    })
  })

  test('recusa semChecagem false ou de outro tipo', () => {
    expect(aceita({ semChecagem: false })).toBe(false)
    expect(aceita({ semChecagem: 'true' })).toBe(false)
  })
})
