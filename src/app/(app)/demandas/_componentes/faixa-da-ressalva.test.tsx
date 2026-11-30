import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { conferirRessalvaAction } from '../[id]/actions'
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
  test('aberta: motivo, passos, recomendação e os dois caminhos', () => {
    render(<FaixaDaRessalva demandaId="d1" ressalva={ressalva} podeAgir />)
    expect(screen.getByRole('heading', { name: 'No ar com ressalva' })).toBeInTheDocument()
    expect(screen.getByText('O servidor não tem as rotas.')).toBeInTheDocument()
    expect(screen.getByText('Você publicou mesmo assim')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Resolver' })).toHaveAttribute(
      'href',
      '/demandas/nova?resolver=d1',
    )
    expect(screen.getByText(/Falta construir o que o aviso cita/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Já testei, funciona' })).toBeEnabled()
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

describe('confirmação antes de marcar', () => {
  test('pergunta se testou; só o "sim" registra', async () => {
    render(<FaixaDaRessalva demandaId="d1" ressalva={ressalva} podeAgir />)
    fireEvent.click(screen.getByRole('button', { name: 'Já testei, funciona' }))
    expect(screen.getByText('Você abriu o sistema e usou a função?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ainda não testei' }))
    expect(conferirRessalvaAction).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Já testei, funciona' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sim, testei e funciona' }))
    await waitFor(() => expect(conferirRessalvaAction).toHaveBeenCalledWith('d1'))
  })
})

describe('mensagem depois de conferir', () => {
  test('não guarda o "Conferida." que ficaria na tela depois de desfazer', async () => {
    vi.mocked(conferirRessalvaAction).mockResolvedValueOnce({ sucesso: 'Conferida.' })
    render(<FaixaDaRessalva demandaId="d1" ressalva={ressalva} podeAgir />)
    fireEvent.click(screen.getByRole('button', { name: 'Já testei, funciona' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sim, testei e funciona' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Já testei, funciona' })).toBeInTheDocument(),
    )
    expect(screen.queryByText('Conferida.')).toBeNull()
  })
})

describe('resolução em curso', () => {
  const resolucao = {
    demandaId: 'd9',
    titulo: 'Resolver: Editor',
    situacao: 'resolvendo' as const,
    andamento: 'planejando',
    pede: null,
  }
  const mostrar = (parcial: object = {}) =>
    render(
      <FaixaDaRessalva
        demandaId="d1"
        ressalva={{ ...ressalva, resolucao: { ...resolucao, ...parcial } }}
        podeAgir
      />,
    )

  test('resolvendo: só acompanhar', () => {
    mostrar()
    expect(screen.getByRole('heading', { name: 'Resolvendo' })).toBeInTheDocument()
    expect(screen.getByText(/Você não precisa fazer nada agora/)).toBeInTheDocument()
    expect(screen.getByText('Resolver: Editor · planejando')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Acompanhar' })).toHaveAttribute('href', '/demandas/d9')
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Resolver' })).toBeNull()
  })

  test.each([
    ['espera', /está esperando você/],
    ['no_ar', /ainda não chegou ao ar/],
    ['aviso', /também saiu com aviso/],
  ])('pede %s: não diz que não há o que fazer', (pede, frase) => {
    mostrar({ pede })
    expect(screen.getByText(frase)).toBeInTheDocument()
    expect(screen.queryByText(/não precisa fazer nada/)).toBeNull()
  })

  test('pronta: testar ou pedir de novo', () => {
    mostrar({ situacao: 'pronta' })
    expect(screen.getByRole('heading', { name: 'Pronto para testar' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ainda não funciona: pedir de novo' })).toHaveAttribute(
      'href',
      '/demandas/nova?resolver=d1',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Já testei, funciona' }))
    expect(screen.getByText('Você abriu o sistema e usou a função?')).toBeInTheDocument()
  })
})
