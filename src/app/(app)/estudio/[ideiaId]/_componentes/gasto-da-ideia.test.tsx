import { render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  responderAction: vi.fn(async () => ({})),
  decidirAction: vi.fn(async () => ({})),
  resolverAction: vi.fn(async () => ({})),
  liberarWebAction: vi.fn(async () => ({})),
}))

import type { TelaDaConversa } from '@/modules/estudio/queries'
import { GastoDaIdeia } from './gasto-da-ideia'
import { Painel } from './painel'

const VAZIO: TelaDaConversa['painel'] = { decisoes: [], pendencias: [], materiais: [] }

describe('GastoDaIdeia', () => {
  test('mostra tokens e tempo', () => {
    render(<GastoDaIdeia gasto={{ tempoMs: 48 * 60_000, tokens: 1_200_000, semMedida: 0 }} />)
    expect(screen.getByText('Gasto até agora:')).toBeInTheDocument()
    expect(screen.getByText('1,2 mi tokens · 48 min')).toBeInTheDocument()
  })

  test('sem gasto (módulo desligado ou sem acesso) não mostra nada', () => {
    const { container } = render(<GastoDaIdeia gasto={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Painel com o gasto', () => {
  test('linha de custo no painel com sem medida', () => {
    render(
      <Painel
        ideiaId="i-1"
        painel={{ ...VAZIO, custo: { tempoMs: 0, tokens: null, semMedida: 0 } }}
      />,
    )
    expect(screen.getByText('Gasto até agora:')).toBeInTheDocument()
    expect(screen.getByText('sem medida')).toBeInTheDocument()
    expect(screen.queryByText(/0 tokens/)).toBeNull()
  })

  test('painel sem custo não mostra a linha', () => {
    render(<Painel ideiaId="i-1" painel={VAZIO} />)
    expect(screen.queryByText('Gasto até agora:')).toBeNull()
  })
})
