import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { InicioA } from '@/modules/inicio/inicio-a-model'
import { PlacarDoDia } from './placar-do-dia'

const placar: InicioA['placar'] = {
  noArHoje: 12,
  plantaoResolveuHoje: 3,
  plantaoNaoConseguiu: [{ id: 't', titulo: 'Loja Beta parou', href: '/publicacao' }],
  noArHojeFalhou: false,
  resolveuFalhou: false,
  plantaoFalhou: false,
  cotas: [{ conta: 'Claude', tokens7d: 1_500_000, estado: 'livre' }],
  cotasFalhou: false,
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
    expect(screen.getByText('1,5 mi tokens · livre')).toBeVisible()
  })

  it('pilha que falhou mostra o aviso do plantão, não some com a caixa', () => {
    render(<PlacarDoDia placar={{ ...placar, plantaoFalhou: true, plantaoNaoConseguiu: [] }} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Não consegui ler o plantão agora.')
  })

  it('cotas que falharam mostram o aviso, não a lista vazia', () => {
    render(<PlacarDoDia placar={{ ...placar, cotas: [], cotasFalhou: true }} />)
    expect(screen.getByText('Não consegui ler as cotas agora.')).toBeVisible()
  })

  it('contador que falhou mostra "—", nunca um 0 falso', () => {
    render(
      <PlacarDoDia
        placar={{
          ...placar,
          noArHoje: 0,
          noArHojeFalhou: true,
          plantaoResolveuHoje: 0,
          resolveuFalhou: true,
        }}
      />,
    )
    expect(screen.getAllByText('—')).toHaveLength(2)
    expect(screen.queryByText('0')).toBeNull()
  })

  it('não mostra conta desligada nem sem chave; sem nenhuma ligada, sem lista', () => {
    const cotas = [
      { conta: 'Claude', tokens7d: 10, estado: 'livre' },
      { conta: 'Codex', tokens7d: 0, estado: 'desligada' },
      { conta: 'Gemini', tokens7d: 0, estado: 'sem_chave' },
    ]
    const { rerender } = render(<PlacarDoDia placar={{ ...placar, cotas }} />)
    expect(screen.getByText('Claude')).toBeVisible()
    expect(screen.queryByText('Codex')).toBeNull()
    expect(screen.queryByText('Gemini')).toBeNull()
    rerender(<PlacarDoDia placar={{ ...placar, cotas: cotas.slice(1) }} />)
    expect(screen.queryByLabelText('Cota da semana')).toBeNull()
  })
})
