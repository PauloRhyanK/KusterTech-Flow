import { describe, expect, test } from 'vitest'
import { podeMudar } from './estados'

const curador = { temFonte: true, podeCurar: true }

describe('podeMudar', () => {
  test('confirmar exige fonte e quem cura', () => {
    expect(podeMudar('proposta', 'confirmado', { ...curador, temFonte: false })).toMatch(/fonte/)
    expect(podeMudar('proposta', 'confirmado', { ...curador, podeCurar: false })).toMatch(/cura/)
    expect(podeMudar('proposta', 'confirmado', curador)).toBeNull()
  })
  test('rejeitado não volta; confirmado pode ser substituído ou contestado', () => {
    expect(podeMudar('rejeitado', 'confirmado', curador)).toMatch(/não dá/i)
    expect(podeMudar('confirmado', 'substituido', curador)).toBeNull()
    expect(podeMudar('confirmado', 'contestado', curador)).toBeNull()
    expect(podeMudar('contestado', 'confirmado', curador)).toBeNull()
  })
  test('mesma situação é recusada', () => {
    expect(podeMudar('confirmado', 'confirmado', curador)).toMatch(/já está/)
  })
})
