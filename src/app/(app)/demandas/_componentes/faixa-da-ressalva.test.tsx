import { render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { FaixaDaRessalva } from './faixa-da-ressalva'

vi.mock('../[id]/actions', () => ({ conferirRessalvaAction: vi.fn(async () => ({})) }))

const ressalva = {
  motivo: 'O servidor não tem as rotas.',
  seguradaEm: new Date('2026-11-26T15:00:00Z'),
  publicadaEm: new Date('2026-11-27T15:00:00Z'),
  conferidaEm: null,
  feitaEm: new Date('2026-11-26T12:00:00Z'),
  noArEm: new Date('2026-11-27T16:00:00Z'),
}

describe('FaixaDaRessalva', () => {
  test('aberta: motivo, passos e "Conferi, funciona"', () => {
    render(<FaixaDaRessalva demandaId="d1" ressalva={ressalva} podeAgir />)
    expect(screen.getByRole('heading', { name: 'No ar com ressalva' })).toBeInTheDocument()
    expect(screen.getByText('O servidor não tem as rotas.')).toBeInTheDocument()
    expect(screen.getByText('Você publicou mesmo assim')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Conferi, funciona' })).toBeEnabled()
  })

  test('sem permissão não oferece conferir', () => {
    render(<FaixaDaRessalva demandaId="d1" ressalva={ressalva} podeAgir={false} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('conferida: fica recolhida no histórico', () => {
    render(
      <FaixaDaRessalva
        demandaId="d1"
        ressalva={{ ...ressalva, conferidaEm: new Date('2026-12-02T15:00:00Z') }}
        podeAgir
      />,
    )
    expect(screen.getByText('Teve ressalva')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('passos sem data', () => {
  test('não mostra o passo que o Flow não sabe quando foi', () => {
    render(<FaixaDaRessalva demandaId="d1" ressalva={{ ...ressalva, feitaEm: null }} podeAgir />)
    expect(screen.queryByText('Feita')).toBeNull()
    expect(screen.getByText('Código no ar')).toBeInTheDocument()
  })
})
