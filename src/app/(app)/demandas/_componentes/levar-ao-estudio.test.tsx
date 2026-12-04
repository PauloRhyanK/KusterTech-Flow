import { render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { LevarAoEstudio } from './levar-ao-estudio'

vi.mock('../[id]/actions', () => ({
  levarAoEstudioAction: vi.fn(async () => ({})),
}))

const ID = '6f1c2b8e-0000-4000-8000-000000000001'

describe('LevarAoEstudio', () => {
  test('mostra o botão de envio e leva o id da demanda no formulário', () => {
    const { container } = render(<LevarAoEstudio demandaId={ID} />)
    expect(screen.getByRole('button', { name: 'Levar ao Estúdio' })).toHaveAttribute(
      'type',
      'submit',
    )
    expect(container.querySelector<HTMLInputElement>('input[name="demandaId"]')?.value).toBe(ID)
    expect(screen.getByRole('region', { name: 'Levar ao Estúdio' })).toBeInTheDocument()
  })

  test('o botão começa habilitado e sem erro na tela', () => {
    render(<LevarAoEstudio demandaId={ID} />)
    expect(screen.getByRole('button', { name: 'Levar ao Estúdio' })).toBeEnabled()
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
  })
})
