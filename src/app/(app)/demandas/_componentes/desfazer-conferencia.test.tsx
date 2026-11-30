import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { desfazerConferenciaAction } from '../[id]/actions'
import { DesfazerConferencia } from './desfazer-conferencia'

vi.mock('../[id]/actions', () => ({ desfazerConferenciaAction: vi.fn(async () => ({})) }))

describe('DesfazerConferencia', () => {
  test('desfaz a parte e a ressalva, cada uma pelo seu botão', async () => {
    render(<DesfazerConferencia demandaId="d1" desfazer={{ ressalva: true, partes: ['alfa'] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer conferência (alfa)' }))
    await waitFor(() => expect(desfazerConferenciaAction).toHaveBeenCalledWith('d1', 'alfa'))
    // O segundo botão volta a valer quando o primeiro envio termina.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Desfazer conferência' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer conferência' }))
    await waitFor(() => expect(desfazerConferenciaAction).toHaveBeenCalledWith('d1', null))
  })

  test('sem nada a desfazer, não aparece', () => {
    const { container } = render(
      <DesfazerConferencia demandaId="d1" desfazer={{ ressalva: false, partes: [] }} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
