import { render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { AcrescentarOuMudar } from './acrescentar-ou-mudar'

vi.mock('@/app/(app)/fabrica/planejar/[demandaId]/actions', () => ({
  aprovarVersaoAction: vi.fn(),
  responderAction: vi.fn(),
}))

describe('AcrescentarOuMudar', () => {
  test('campo e botão de enviar à Fábrica, com o que acontece depois', () => {
    render(<AcrescentarOuMudar demandaId="d1" />)
    const area = screen.getByRole('region', { name: 'Acrescentar ou mudar' })
    expect(screen.getByRole('textbox', { name: 'O que acrescentar ou mudar' })).toBeRequired()
    expect(screen.getByRole('button', { name: 'Enviar à Fábrica' })).toBeInTheDocument()
    expect(area).toHaveTextContent('diz onde isso entra')
  })
})
