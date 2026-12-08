import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { InicioA } from '@/modules/inicio/inicio-a-model'
import { PlanosAndando } from './planos-andando'

const planos: InicioA['planos'] = [
  {
    id: 'p1',
    titulo: 'Aquisição e Performance',
    projeto: 'Projeto Alfa',
    noAr: 5,
    total: 8,
    fase: 'construindo',
    emCurso: 'Distribuição de leads',
    segmentos: ['feito', 'feito', 'feito', 'feito', 'feito', 'andando', 'pendente', 'pendente'],
  },
]

describe('PlanosAndando', () => {
  it('a barra tem aria-valuenow, "N de M no ar" e um segmento por demanda', () => {
    render(<PlanosAndando planos={planos} conversando={[]} />)
    const barra = screen.getByRole('progressbar')
    expect(barra).toHaveAttribute('aria-valuenow', '5')
    expect(barra).toHaveAttribute('aria-valuemax', '8')
    expect(barra).toHaveAttribute('aria-label', '5 de 8 no ar')
    expect(barra.querySelectorAll('i')).toHaveLength(8)
    expect(screen.getByText('5', { selector: 'b' }).parentElement).toHaveTextContent('5 de 8 no ar')
    expect(screen.getByText(/Projeto Alfa/)).toHaveTextContent(
      'Projeto Alfa · construindo Distribuição de leads',
    )
  })

  it('ideia sem plano aparece como "conversando"', () => {
    render(
      <PlanosAndando
        planos={[]}
        conversando={[{ id: 'i', titulo: 'Fundação do app', projeto: 'App Gama' }]}
      />,
    )
    const linha = screen.getByText('Fundação do app').closest('li')!
    expect(within(linha).getByText('conversando')).toBeVisible()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('sem nada mostra o vazio', () => {
    render(<PlanosAndando planos={[]} conversando={[]} />)
    expect(
      screen.getByText('Nenhum plano em andamento. Abra uma conversa para começar.'),
    ).toBeVisible()
  })

  it('leitura que falhou mostra o aviso de erro, não o vazio', () => {
    render(<PlanosAndando planos={[]} conversando={[]} falhou />)
    expect(screen.getByRole('alert')).toBeVisible()
    expect(screen.queryByText(/Nenhum plano em andamento/)).toBeNull()
  })
})
