import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { catalogoDeModelos, type CartaoDeCota } from '@/modules/fabrica-operacao/cotas'
import { PainelDeCotas } from './painel-de-cotas'

vi.mock('./actions', () => ({
  alternarContaAction: vi.fn(),
  salvarChaveAction: vi.fn(),
  apagarChaveAction: vi.fn(),
  editarContaAction: vi.fn(),
  moverContaAction: vi.fn(),
  adicionarChaveAction: vi.fn(),
  removerContaAction: vi.fn(),
}))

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

function renderizar(podeAlterar = true, cartoes: CartaoDeCota[] = CARTOES, vagasLivres = 0) {
  render(
    <PainelDeCotas
      cotas={{
        cartoes,
        faixa: {
          tipo: 'atencao',
          texto: 'Claude principal sem cota até 19:00 — seguindo na reserva.',
        },
        podeAlterar,
        vagasLivres,
        catalogo: catalogoDeModelos(),
        totalDeContas: cartoes.length,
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

  const CHAVE_INTEIRA = 'sk-ant-teste-' + 'a'.repeat(24)

  const api = (c: Partial<CartaoDeCota>) =>
    cartao({
      chave: 'fabrica-api',
      rotulo: 'Chave de API',
      tipo: 'api',
      tokens5h: 1_200_000,
      tokens7d: 8_400_000,
      ...c,
    })

  test('conta de API sem chave: avisa e a chave liga/desliga fica travada', () => {
    renderizar(true, [api({ ligada: false, estado: 'sem_chave', gasto7dUsd: 0 })])
    const cartaoApi = screen.getByRole('listitem', { name: 'Chave de API' })
    expect(within(cartaoApi).getByText('Sem chave configurada')).toBeInTheDocument()
    expect(within(cartaoApi).getByText('Claude · paga por uso')).toBeInTheDocument()
    expect(within(cartaoApi).getByText('US$ 0')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Chave de API' })).toBeDisabled()
  })

  test('conta de API com chave: mostra o final da chave e o gasto em US$ no lugar dos tokens', () => {
    renderizar(true, [
      api({
        chaveApi: {
          final: '4f2a',
          trocadaEm: new Date('2026-12-03T12:00:00Z'),
          trocadaPor: 'Paulo',
        },
        gasto7dUsd: 12.4,
        trocas7d: 2,
      }),
    ])
    const cartaoApi = screen.getByRole('listitem', { name: 'Chave de API' })
    expect(within(cartaoApi).getByText('Claude · paga por uso · chave …4f2a')).toBeInTheDocument()
    expect(within(cartaoApi).getByText('US$ 12,40')).toBeInTheDocument()
    expect(within(cartaoApi).queryByText('últimas 5 h')).not.toBeInTheDocument()
    expect(within(cartaoApi).queryByText('8,4 mi')).not.toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Chave de API' })).toBeEnabled()
    expect(document.body.innerHTML).not.toContain(CHAVE_INTEIRA)
  })

  test('conta de assinatura mostra o modelo padrão', () => {
    renderizar()
    expect(
      within(screen.getByRole('listitem', { name: 'Claude reserva' })).getByText(
        'Claude · Sonnet padrão',
      ),
    ).toBeInTheDocument()
  })

  test('com permissão, cada cartão tem "Editar"; sem permissão, não', () => {
    renderizar()
    expect(
      within(screen.getByRole('listitem', { name: 'Claude reserva' })).getByRole('button', {
        name: 'Editar',
      }),
    ).toBeInTheDocument()
  })

  test('sem permissão não aparece o botão "Editar"', () => {
    renderizar(false)
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument()
  })

  describe('adicionar chave de API', () => {
    test('com vaga, o bloco mostra quantas vagas livres e abre a folha "Nova chave de API"', () => {
      renderizar(true, CARTOES, 2)
      const botao = screen.getByRole('button', { name: /Adicionar chave de API/ })
      expect(botao).toHaveTextContent('2 vagas livres')
      fireEvent.click(botao)
      expect(screen.getByText('Nova chave de API')).toBeInTheDocument()
      expect(screen.getByLabelText('Nome')).toBeInTheDocument()
      const chave = screen.getByLabelText('Chave da Anthropic')
      expect(chave).toHaveAttribute('type', 'password')
      expect(chave).toHaveAttribute('autocomplete', 'off')
    })

    test('uma vaga fica no singular', () => {
      renderizar(true, CARTOES, 1)
      expect(screen.getByRole('button', { name: /Adicionar chave de API/ })).toHaveTextContent(
        '1 vaga livre',
      )
    })

    test('sem vaga, avisa e não abre nada', () => {
      renderizar(true, CARTOES, 0)
      expect(screen.getByText('Sem vaga na oficina')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Adicionar chave de API/ })).toBeNull()
      expect(screen.queryByText('Nova chave de API')).toBeNull()
    })

    test('sem permissão, o bloco não aparece', () => {
      renderizar(false, CARTOES, 2)
      expect(screen.queryByText(/Adicionar chave de API/)).toBeNull()
      expect(screen.queryByText('Sem vaga na oficina')).toBeNull()
    })
  })
})
