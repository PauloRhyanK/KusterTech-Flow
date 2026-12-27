import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { QuadrosDosTickets } from './quadros-dos-tickets'

describe('QuadrosDosTickets', () => {
  test('mostra os quatro quadros com os números', () => {
    render(
      <QuadrosDosTickets
        quadros={{ chegaram: 23, comTarefa: 15, orientados: 6, esperando: 2 }}
        periodo="7"
      />,
    )
    expect(screen.getByText('chegaram em 7 dias')).toBeInTheDocument()
    expect(screen.getByText('com tarefa')).toBeInTheDocument()
    expect(screen.getByText('orientados na hora')).toBeInTheDocument()
    expect(screen.getByText('esperando decisão')).toBeInTheDocument()
    expect(screen.getByText('23')).toBeInTheDocument()
    expect(screen.getByText('15')).toBeInTheDocument()
  })

  test('o rótulo de chegada acompanha o período', () => {
    render(
      <QuadrosDosTickets
        quadros={{ chegaram: 1, comTarefa: 0, orientados: 0, esperando: 1 }}
        periodo="tudo"
      />,
    )
    expect(screen.getByText('chegaram em todo o período')).toBeInTheDocument()
  })

  test('o número vem antes do rótulo e "esperando decisão" acima de zero fica em atenção', () => {
    const { container } = render(
      <QuadrosDosTickets
        quadros={{ chegaram: 23, comTarefa: 15, orientados: 6, esperando: 2 }}
        periodo="7"
      />,
    )
    expect(container.textContent).toMatch(/^23chegaram em 7 dias2esperando decisão15com tarefa/)
    expect(screen.getByText('2')).toHaveClass('text-atencao')
    expect(screen.getByText('23')).not.toHaveClass('text-atencao')
  })
})
