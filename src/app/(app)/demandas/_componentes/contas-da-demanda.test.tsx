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
  chaves: [{ conta: 'fabrica-api', rotulo: 'Chave de API', gasto: 12.4, teto: 50, noTeto: false }],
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

  test('duas chaves: uma barra por chave, e a que está no teto leva o selo', () => {
    render(
      <ContasDaDemanda
        demandaId="d1"
        fila={fila({
          tetos: { 'fabrica-api': 30, 'fabrica-api-2': 20 },
          chaves: [
            { conta: 'fabrica-api', rotulo: 'Chave A', gasto: 30, teto: 30, noTeto: true },
            { conta: 'fabrica-api-2', rotulo: 'Chave X', gasto: 4.1, teto: 20, noTeto: false },
          ],
        })}
        agora={AGORA}
        podeMudar={false}
      />,
    )
    const linhas = screen.getAllByTestId('gasto-na-chave')
    expect(linhas).toHaveLength(2)
    expect(linhas[0]).toHaveTextContent('Chave A · US$ 30,00 de 30')
    expect(linhas[0]).toHaveTextContent('teto')
    expect(linhas[1]).toHaveTextContent('Chave X · US$ 4,10 de 20')
    expect(linhas[1]).not.toHaveTextContent('teto')
    const barras = screen.getAllByRole('progressbar')
    expect(barras.map((b) => b.getAttribute('aria-valuenow'))).toEqual(['100', '21'])
    expect(barras[1]).toHaveAccessibleName('Gasto na Chave X')
  })

  test('aviso de teto de uma chave diz qual é', () => {
    render(
      <ContasDaDemanda
        demandaId="d1"
        fila={fila({
          avisos: [{ tipo: 'teto', em: '2026-12-01T16:02:00Z', conta: 'fabrica-api' }],
        })}
        agora={AGORA}
        podeMudar={false}
      />,
    )
    expect(screen.getByRole('listitem')).toHaveTextContent('Chave de API chegou ao teto')
  })

  test('avisos de troca citam a chave; sem conta, o texto de antes', () => {
    render(
      <ContasDaDemanda
        demandaId="d1"
        fila={fila({
          avisos: [
            { tipo: 'passou_para_chave', em: '2026-12-01T16:02:00Z', conta: 'fabrica-api' },
            { tipo: 'voltou_para_assinatura', em: '2026-12-01T15:00:00Z', conta: 'fabrica-api' },
            { tipo: 'passou_para_chave', em: '2026-12-01T14:00:00Z' },
          ],
        })}
        agora={AGORA}
        podeMudar={false}
      />,
    )
    expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      'Passou para Chave de API13:02',
      'Saiu de Chave de API, voltou para a assinatura12:00',
      'Passou para a chave de API11:00',
    ])
  })

  test('sem a chave na fila, não mostra o gasto', () => {
    render(
      <ContasDaDemanda
        demandaId="d1"
        fila={fila({ contas: [RESERVA], tetos: {}, chaves: [] })}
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
