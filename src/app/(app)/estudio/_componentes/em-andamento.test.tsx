import { render, screen, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import type { DemandaNoPainel } from '@/modules/estudio/painel-queries'
import { EmAndamento } from './em-andamento'

const DEMANDAS: DemandaNoPainel[] = [
  {
    id: 'd-1',
    titulo: 'Agenda online',
    projeto: 'Portal Exemplo',
    situacao: { texto: 'Esperando você', tom: 'atencao' },
  },
]

describe('EmAndamento', () => {
  test('mostra título, projeto, situação e link da demanda', () => {
    render(<EmAndamento demandas={DEMANDAS} />)
    const secao = screen.getByRole('region', { name: 'Em andamento' })
    const link = within(secao).getByRole('link', { name: /Agenda online/ })
    expect(link).toHaveAttribute('href', '/estudio/demandas/d-1')
    expect(within(link).getByText('Portal Exemplo')).toBeInTheDocument()
    expect(within(link).getByText('Esperando você')).toHaveAttribute('data-tom', 'atencao')
  })

  test('sem demandas mostra o estado vazio', () => {
    render(<EmAndamento demandas={[]} />)
    expect(screen.getByRole('status')).toHaveTextContent('Nada em andamento.')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
