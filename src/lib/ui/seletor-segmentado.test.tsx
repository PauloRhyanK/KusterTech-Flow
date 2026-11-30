import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test } from 'vitest'
import { SeletorSegmentado } from './seletor-segmentado'

const OPCOES = [
  { valor: 'auto', rotulo: 'Auto' },
  { valor: 'manual', rotulo: 'Manual' },
  { valor: 'nao', rotulo: 'Não' },
]

function Seletor({ inicial = 'auto' }: { inicial?: string }) {
  const [valor, setValor] = useState(inicial)
  return (
    <form aria-label="f">
      <SeletorSegmentado
        nome="modo"
        rotulo="Base de conhecimento"
        opcoes={OPCOES}
        valor={valor}
        aoMudar={setValor}
      />
    </form>
  )
}

describe('SeletorSegmentado', () => {
  test('é um grupo de rádio com a opção marcada e o valor no formulário', () => {
    const { container } = render(<Seletor inicial="manual" />)
    expect(screen.getByRole('radiogroup', { name: 'Base de conhecimento' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Manual' })).toHaveAttribute('aria-checked', 'true')
    expect(container.querySelector('input[name="modo"]')).toHaveValue('manual')
  })

  test('clicar escolhe a opção', async () => {
    render(<Seletor />)
    await userEvent.click(screen.getByRole('radio', { name: 'Não' }))
    expect(screen.getByRole('radio', { name: 'Não' })).toHaveAttribute('aria-checked', 'true')
  })

  test('setas mudam a opção (teclado)', async () => {
    render(<Seletor />)
    screen.getByRole('radio', { name: 'Auto' }).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'Manual' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Manual' })).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('radio', { name: 'Não' })).toHaveAttribute('aria-checked', 'true')
    // só a marcada entra no Tab
    expect(screen.getByRole('radio', { name: 'Auto' })).toHaveAttribute('tabindex', '-1')
  })
})
