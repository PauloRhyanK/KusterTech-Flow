import { describe, expect, it } from 'vitest'
import { fichaTecnicaSchema } from './ficha-tecnica'

describe('ficha técnica do repositório vinculado', () => {
  it('mantém desconhecidos em branco e aceita ref literal', () => {
    expect(fichaTecnicaSchema.parse({ papel: '', ref: '' })).toEqual({ papel: null, ref: null })
    expect(fichaTecnicaSchema.parse({ papel: 'integracao', ref: ' release/v2.1 ' })).toEqual({
      papel: 'integracao',
      ref: 'release/v2.1',
    })
  })

  it('recusa expressões e endereços como ref de referência', () => {
    for (const ref of [
      'a..b',
      'main@{1}',
      'main^',
      'refs//heads/main',
      'HEAD~1',
      'https://repo.invalid',
      '.git/main',
    ]) {
      expect(fichaTecnicaSchema.safeParse({ papel: 'backend', ref }).success).toBe(false)
    }
    expect(fichaTecnicaSchema.safeParse({ papel: 'inventado', ref: 'main' }).success).toBe(false)
  })
})
