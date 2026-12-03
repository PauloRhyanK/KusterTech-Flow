import { render, screen, within } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import type { CartaoDeCota } from '@/modules/fabrica-operacao/cotas'
import { PainelDeCotas } from './painel-de-cotas'

vi.mock('./actions', () => ({ alternarContaAction: vi.fn() }))

const AGORA = new Date('2026-11-30T18:00:00Z')

const cartao = (c: Partial<CartaoDeCota>): CartaoDeCota => ({
  chave: 'fabrica',
  rotulo: 'Claude principal',
  executor: 'claude',
  tipo: 'assinatura',
  ligada: true,
  estado: 'livre',
  voltaEm: null,
  tokens5h: 0,
  tokens7d: 0,
  trocas7d: 0,
  modelos: ['sonnet'],
  modeloPadrao: 'sonnet',
  ordem: 1,
  chaveApi: null,
  gasto7dUsd: null,
  ...c,
})

const CARTOES = [
  cartao({
    estado: 'sem_cota',
    voltaEm: new Date('2026-11-30T22:00:00Z'),
    tokens5h: 412_000,
    tokens7d: 3_100_000,
  }),
  cartao({ chave: 'fabrica-reserva', rotulo: 'Claude reserva', tokens5h: 96_000, trocas7d: 4 }),
  cartao({ chave: 'fabrica-agy', rotulo: 'Antigravity', executor: 'agy', estado: 'sem_login' }),
  cartao({
    chave: 'fabrica-codex',
    rotulo: 'Codex',
    executor: 'codex',
    ligada: false,
    estado: 'desligada',
  }),
]

function renderizar(podeAlterar = true) {
  render(
    <PainelDeCotas
      cotas={{
        cartoes: CARTOES,
        faixa: {
          tipo: 'atencao',
          texto: 'Claude principal sem cota até 19:00 — seguindo na reserva.',
        },
        podeAlterar,
        catalogo: {},
        totalDeContas: CARTOES.length,
      }}
      agora={AGORA}
    />,
  )
}

describe('PainelDeCotas', () => {
  test('um cartão por conta com o estado em palavras', () => {
    renderizar()
    const principal = screen.getByRole('listitem', { name: 'Claude principal' })
    expect(within(principal).getByText('Sem cota até 19:00')).toBeInTheDocument()
    expect(within(principal).getByText('412 mil')).toBeInTheDocument()
    expect(within(principal).getByText('3,1 mi')).toBeInTheDocument()
    const reserva = screen.getByRole('listitem', { name: 'Claude reserva' })
    expect(within(reserva).getByText('Livre')).toBeInTheDocument()
    expect(within(reserva).getByText('4')).toBeInTheDocument()
    expect(
      within(screen.getByRole('listitem', { name: 'Antigravity' })).getByText(
        'Fora do ar na oficina',
      ),
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole('listitem', { name: 'Codex' })).getByText('Desligada'),
    ).toBeInTheDocument()
  })

  test('a faixa de aviso aparece no topo', () => {
    renderizar()
    expect(
      screen.getByText('Claude principal sem cota até 19:00 — seguindo na reserva.'),
    ).toBeInTheDocument()
  })

  test('a chave mostra o estado e envia o contrário', () => {
    renderizar()
    const ligada = screen.getByRole('switch', { name: 'Claude principal' })
    expect(ligada).toHaveAttribute('aria-checked', 'true')
    const form = ligada.closest('form')!
    expect(within(form).getByDisplayValue('false')).toHaveAttribute('name', 'ligada')
    const desligada = screen.getByRole('switch', { name: 'Codex' })
    expect(desligada).toHaveAttribute('aria-checked', 'false')
  })

  test('sem permissão, a chave fica travada', () => {
    renderizar(false)
    expect(screen.getByRole('switch', { name: 'Claude principal' })).toBeDisabled()
    expect(
      screen.getByText('Só quem gerencia as configurações liga e desliga contas.'),
    ).toBeInTheDocument()
  })

  test('avisa que busca e reuniões não entram na medida', () => {
    renderizar()
    expect(screen.getByText(/Busca com IA e reuniões/)).toBeInTheDocument()
  })
})
