import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/demandas/[id]/actions', () => ({
  alterarFilaDaDemandaAction: vi.fn(async () => ({ sucesso: 'Fila de contas salva.' })),
}))

import { alterarFilaDaDemandaAction } from '@/app/(app)/demandas/[id]/actions'
import type { FilaDaDemanda } from '@/modules/fabrica-operacao/queries-da-fila'
import { ContasDaDemanda } from './contas-da-demanda'

const RESERVA = { chave: 'fabrica-reserva', rotulo: 'Claude reserva', tipo: 'assinatura' as const }
const CHAVE = { chave: 'fabrica-api', rotulo: 'Chave de API', tipo: 'api' as const }
const AGORA = new Date('2026-12-01T18:00:00Z') // 15:00 em São Paulo

const fila = (o: Partial<FilaDaDemanda> = {}): FilaDaDemanda => ({
  contas: [RESERVA, CHAVE],
  tetos: { 'fabrica-api': 50 },
  gastoUsd: 12.4,
  situacao: { tipo: 'rodando', conta: CHAVE },
  avisos: [],
  opcoes: [RESERVA, CHAVE],
  ...o,
})

describe('ContasDaDemanda', () => {
  test('mostra quem roda agora, o gasto na chave e a fila', () => {
    render(<ContasDaDemanda demandaId="d1" fila={fila()} agora={AGORA} podeMudar={false} />)
    expect(screen.getByText('Rodando agora: Chave de API')).toBeInTheDocument()
    expect(screen.getByTestId('gasto-na-chave')).toHaveTextContent('Chave de API · US$ 12,40 de 50')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25')
    expect(screen.getByText('Fila: Claude reserva → Chave de API')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mudar' })).toBeNull()
  })

  test('sem a chave na fila, não mostra o gasto', () => {
    render(
      <ContasDaDemanda
        demandaId="d1"
        fila={fila({ contas: [RESERVA], tetos: {}, gastoUsd: 0 })}
        agora={AGORA}
        podeMudar={false}
      />,
    )
    expect(screen.queryByTestId('gasto-na-chave')).toBeNull()
  })

  test('chave sem chave salva mostra o texto próprio', () => {
    render(
      <ContasDaDemanda
        demandaId="d1"
        fila={fila({
          situacao: { tipo: 'esperando', motivo: 'desligada', voltaEm: null, semChave: true },
        })}
        agora={AGORA}
        podeMudar={false}
      />,
    )
    expect(screen.getByText('Chave de API sem chave configurada')).toBeInTheDocument()
  })

  test('estados de espera', () => {
    const { rerender } = render(
      <ContasDaDemanda
        demandaId="d1"
        fila={fila({ situacao: { tipo: 'esperando', motivo: 'teto', voltaEm: null } })}
        agora={AGORA}
        podeMudar={false}
      />,
    )
    expect(screen.getByText('Esperando: chave chegou ao teto')).toBeInTheDocument()

    rerender(
      <ContasDaDemanda
        demandaId="d1"
        fila={fila({
          situacao: {
            tipo: 'esperando',
            motivo: 'sem_cota',
            voltaEm: new Date('2026-12-01T21:00:00Z'),
          },
        })}
        agora={AGORA}
        podeMudar={false}
      />,
    )
    expect(screen.getByText('Esperando a cota voltar às 18:00')).toBeInTheDocument()
  })

  test('avisos da chave, do mais novo para o mais velho', () => {
    render(
      <ContasDaDemanda
        demandaId="d1"
        fila={fila({
          avisos: [
            { tipo: 'voltou_para_assinatura', em: '2026-11-30T21:40:00Z' },
            { tipo: 'passou_para_chave', em: '2026-12-01T16:02:00Z' },
          ],
        })}
        agora={AGORA}
        podeMudar={false}
      />,
    )
    const avisos = screen.getAllByRole('listitem').map((l) => l.textContent)
    expect(avisos).toEqual([
      'Passou para a chave de API13:02',
      'Voltou para a assinaturaontem 18:40',
    ])
  })

  test('"Mudar" abre a fila e o teto e salva na ordem nova', async () => {
    const salvar = vi.mocked(alterarFilaDaDemandaAction)
    render(<ContasDaDemanda demandaId="d1" fila={fila()} agora={AGORA} podeMudar />)
    await userEvent.click(screen.getByRole('button', { name: 'Mudar' }))
    expect(screen.getByLabelText('Teto de Chave de API')).toHaveValue(50)
    await userEvent.click(screen.getByRole('button', { name: 'Subir Chave de API' }))
    await userEvent.clear(screen.getByLabelText('Teto de Chave de API'))
    await userEvent.type(screen.getByLabelText('Teto de Chave de API'), '80')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(salvar).toHaveBeenCalled())
    const form = salvar.mock.calls.at(-1)![1] as FormData
    expect(form.get('demandaId')).toBe('d1')
    expect(form.getAll('contas')).toEqual(['fabrica-api', 'fabrica-reserva'])
    expect(form.get('teto:fabrica-api')).toBe('80')
  })

  test('conta da fila que não é mais opção aparece desligada e não some ao salvar', async () => {
    const salvar = vi.mocked(alterarFilaDaDemandaAction)
    salvar.mockClear()
    // a chave foi desligada: continua na fila, mas não é mais opção
    render(
      <ContasDaDemanda demandaId="d1" fila={fila({ opcoes: [RESERVA] })} agora={AGORA} podeMudar />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Mudar' }))
    const linhaDaChave = screen.getByRole('button', { name: 'Tirar Chave de API' }).closest('li')!
    expect(linhaDaChave).toHaveTextContent('desligada')
    expect(screen.getByLabelText('Teto de Chave de API')).toHaveValue(50)
    await userEvent.click(screen.getByRole('button', { name: 'Descer Claude reserva' }))
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(salvar).toHaveBeenCalled())
    const form = salvar.mock.calls.at(-1)![1] as FormData
    expect(form.getAll('contas')).toEqual(['fabrica-api', 'fabrica-reserva'])
    expect(form.get('teto:fabrica-api')).toBe('50')
  })

  test('conta desligada sai da fila pelo ✕', async () => {
    const salvar = vi.mocked(alterarFilaDaDemandaAction)
    salvar.mockClear()
    render(
      <ContasDaDemanda demandaId="d1" fila={fila({ opcoes: [RESERVA] })} agora={AGORA} podeMudar />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Mudar' }))
    await userEvent.click(screen.getByRole('button', { name: 'Tirar Chave de API' }))
    expect(screen.queryByLabelText('Teto de Chave de API')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(salvar).toHaveBeenCalled())
    const form = salvar.mock.calls.at(-1)![1] as FormData
    expect(form.getAll('contas')).toEqual(['fabrica-reserva'])
    expect(form.get('teto:fabrica-api')).toBeNull()
  })
})
