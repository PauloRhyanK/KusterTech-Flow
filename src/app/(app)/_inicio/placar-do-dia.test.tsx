import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { InicioA } from '@/modules/inicio/inicio-a-model'
import { PlacarDoDia } from './placar-do-dia'

const placar: InicioA['placar'] = {
  noArHoje: 12,
  plantaoResolveuHoje: 3,
  plantaoNaoConseguiu: [{ id: 't', titulo: 'Loja Beta parou', href: '/publicacao' }],
  cotas: [{ conta: 'Claude', tokens7d: 1_500_000, estado: 'livre' }],
}

describe('PlacarDoDia', () => {
  it('mostra os números grandes com o rótulo', () => {
    render(<PlacarDoDia placar={placar} />)
    expect(screen.getByText('12')).toBeVisible()
    expect(screen.getByText('chegaram ao ar')).toBeVisible()
    expect(screen.getByText('3')).toBeVisible()
    expect(screen.getByText('o plantão resolveu sozinho')).toBeVisible()
  })

  it('lista o que o plantão não conseguiu, com "abrir →"', () => {
    render(<PlacarDoDia placar={placar} />)
    const caixa = screen.getByText('O plantão não conseguiu · 1').closest('div')!
    expect(within(caixa).getByText('Loja Beta parou')).toBeVisible()
    expect(within(caixa).getByRole('link', { name: 'abrir →' })).toHaveAttribute(
      'href',
      '/publicacao',
    )
  })

  it('sem falha técnica não mostra a caixa; sem cotas não mostra a lista', () => {
    render(<PlacarDoDia placar={{ ...placar, plantaoNaoConseguiu: [], cotas: [] }} />)
    expect(screen.queryByText(/O plantão não conseguiu/)).toBeNull()
    expect(screen.queryByText('Claude')).toBeNull()
  })

  it('mostra a cota da semana de cada conta', () => {
    render(<PlacarDoDia placar={placar} />)
    expect(screen.getByText('Claude')).toBeVisible()
    expect(screen.getByText('1,5 mi tokens')).toBeVisible()
  })
})
