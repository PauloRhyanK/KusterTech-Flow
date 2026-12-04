import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { catalogoDeModelos, type CartaoDeCota } from '@/modules/fabrica-operacao/cotas'
import { editarContaAction, moverContaAction, removerContaAction } from './actions'
import { EditarConta } from './folha-da-conta'

vi.mock('./actions', () => ({
  alternarContaAction: vi.fn(),
  salvarChaveAction: vi.fn(),
  apagarChaveAction: vi.fn(),
  editarContaAction: vi.fn(async () => ({})),
  moverContaAction: vi.fn(async () => ({})),
  adicionarChaveAction: vi.fn(),
  removerContaAction: vi.fn(async () => ({})),
}))

const moverMock = vi.mocked(moverContaAction)
const editarMock = vi.mocked(editarContaAction)
const removerMock = vi.mocked(removerContaAction)

beforeEach(() => {
  moverMock.mockReset().mockResolvedValue({})
  editarMock.mockReset().mockResolvedValue({})
  removerMock.mockReset().mockResolvedValue({})
})

const CHAVE_INTEIRA = 'sk-ant-teste-' + 'a'.repeat(24)
const CATALOGO = catalogoDeModelos()

const cartao = (c: Partial<CartaoDeCota>): CartaoDeCota => ({
  chave: 'fabrica-reserva',
  rotulo: 'Claude reserva',
  executor: 'claude',
  tipo: 'assinatura',
  ligada: true,
  estado: 'livre',
  voltaEm: null,
  tokens5h: 0,
  tokens7d: 0,
  trocas7d: 0,
  modelos: ['opus', 'sonnet'],
  modeloPadrao: 'sonnet',
  ordem: 2,
  chaveApi: null,
  gasto7dUsd: null,
  ...c,
})

function renderizar(c: CartaoDeCota, posicao = 2, total = 6) {
  render(
    <EditarConta cartao={c} opcoes={CATALOGO[c.executor] ?? []} posicao={posicao} total={total} />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }))
}

describe('FolhaDaConta (assinatura)', () => {
  test('os modelos são as opções do catálogo do executor, com os liberados marcados', () => {
    renderizar(cartao({}))
    const grupo = screen.getByRole('group', { name: 'Modelos liberados' })
    const caixas = within(grupo).getAllByRole('checkbox')
    expect(caixas.map((c) => (c as HTMLInputElement).value)).toEqual(['opus', 'sonnet', 'haiku'])
    expect(within(grupo).getByRole('checkbox', { name: 'Opus' })).toBeChecked()
    expect(within(grupo).getByRole('checkbox', { name: 'Sonnet' })).toBeChecked()
    expect(within(grupo).getByRole('checkbox', { name: 'Haiku' })).not.toBeChecked()
  })

  test('o modelo padrão só lista os liberados', () => {
    renderizar(cartao({}))
    const padrao = screen.getByRole('combobox', { name: 'Modelo padrão' })
    const opcoes = within(padrao).getAllByRole('option')
    expect(opcoes.map((o) => o.textContent)).toEqual(['Opus', 'Sonnet'])
    expect(padrao).toHaveValue('sonnet')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Haiku' }))
    expect(
      within(padrao)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Opus', 'Sonnet', 'Haiku'])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sonnet' }))
    expect(
      within(padrao)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Opus', 'Haiku'])
    expect(padrao).toHaveValue('opus')
  })

  test('no celular a folha ocupa a tela; do sm para cima, até 420px', () => {
    renderizar(cartao({}))
    const classes = screen.getByRole('dialog', { name: 'Editar conta' }).className.split(/\s+/)
    expect(classes).toContain('data-[side=right]:w-full')
    expect(classes).toContain('data-[side=right]:sm:max-w-[420px]')
    expect(classes).not.toContain('data-[side=right]:w-3/4')
    expect(classes).not.toContain('data-[side=right]:sm:max-w-sm')
  })

  test('mostra nome, identificação da conta e a posição na fila', () => {
    renderizar(cartao({}))
    expect(screen.getByRole('dialog', { name: 'Editar conta' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Claude reserva')
    expect(screen.getByText('fabrica-reserva · Claude')).toBeInTheDocument()
    expect(screen.getByText('2ª de 6')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Subir na fila' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Descer na fila' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument()
  })

  test('na ponta da fila, a seta daquele lado fica travada', () => {
    renderizar(cartao({}), 1, 6)
    expect(screen.getByRole('button', { name: 'Subir na fila' })).toBeDisabled()
  })

  test('conta de assinatura não tem bloco de chave', () => {
    renderizar(cartao({}))
    expect(screen.queryByText('Salvar chave')).not.toBeInTheDocument()
    expect(screen.queryByText('Chave configurada')).not.toBeInTheDocument()
  })
})

describe('FolhaDaConta (API)', () => {
  const api = (c: Partial<CartaoDeCota>) =>
    cartao({ chave: 'fabrica-api', rotulo: 'Chave de API', tipo: 'api', ...c })

  test('sem chave: campo de senha e "Salvar chave"', () => {
    renderizar(api({ estado: 'sem_chave', ligada: false }))
    expect(screen.getByText('fabrica-api · Claude · paga por uso')).toBeInTheDocument()
    const campo = screen.getByLabelText('Chave da Anthropic')
    expect(campo).toHaveAttribute('type', 'password')
    expect(campo).toHaveAttribute('autocomplete', 'off')
    expect(campo).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Salvar chave' })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Fica cifrada no Flow. Depois de salva, ninguém vê a chave inteira de novo.',
      ),
    ).toBeInTheDocument()
  })

  test('com chave: o final da chave, "Trocar" e "Apagar" com confirmação', () => {
    renderizar(
      api({
        chaveApi: {
          final: '4f2a',
          trocadaEm: new Date('2026-12-03T12:00:00Z'),
          trocadaPor: 'Paulo',
        },
      }),
    )
    expect(screen.getByText('Chave configurada')).toBeInTheDocument()
    expect(screen.getByText('termina em …4f2a · trocada em 03/12 por Paulo')).toBeInTheDocument()
    expect(screen.queryByLabelText('Chave da Anthropic')).not.toBeInTheDocument()
    expect(
      screen.queryByText('As demandas com a chave na fila vão esperar outra conta.'),
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Apagar' }))
    expect(
      screen.getByText('As demandas com a chave na fila vão esperar outra conta.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apagar chave' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Trocar' }))
    expect(screen.getByLabelText('Chave da Anthropic')).toHaveAttribute('type', 'password')
    expect(screen.getByRole('button', { name: 'Salvar chave' })).toBeInTheDocument()
  })

  test('nenhum elemento contém uma chave inteira', () => {
    renderizar(
      api({
        chaveApi: { final: 'aaaa', trocadaEm: new Date('2026-12-03T12:00:00Z'), trocadaPor: null },
      }),
    )
    expect(document.body.innerHTML).not.toContain(CHAVE_INTEIRA)
    expect(document.body.innerHTML).not.toMatch(/sk-ant-[A-Za-z0-9_-]{20,}/)
    expect(screen.getByText('termina em …aaaa · trocada em 03/12')).toBeInTheDocument()
  })
})

describe('FolhaDaConta (envios)', () => {
  test('"Subir na fila" chama mover com a conta e a direção', async () => {
    renderizar(cartao({}))
    fireEvent.click(screen.getByRole('button', { name: 'Subir na fila' }))
    await waitFor(() => expect(moverMock).toHaveBeenCalledTimes(1))
    const form = moverMock.mock.calls[0]![1]
    expect(form.get('conta')).toBe('fabrica-reserva')
    expect(form.get('direcao')).toBe('acima')
    // o envio anterior termina antes do segundo clique (o botão fica desabilitado enquanto envia)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Descer na fila' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Descer na fila' }))
    await waitFor(() => expect(moverMock).toHaveBeenCalledTimes(2))
    expect(moverMock.mock.calls[1]![1].get('direcao')).toBe('abaixo')
  })

  test('depois de mover, o que foi editado continua na tela e vai no Salvar', async () => {
    renderizar(cartao({}))
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome' }), {
      target: { value: 'Reserva nova' },
    })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Haiku' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Modelo padrão' }), {
      target: { value: 'haiku' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Subir na fila' }))
    await waitFor(() => expect(moverMock).toHaveBeenCalled())
    expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveValue('Reserva nova')
    expect(screen.getByRole('checkbox', { name: 'Haiku' })).toBeChecked()
    expect(screen.getByRole('combobox', { name: 'Modelo padrão' })).toHaveValue('haiku')

    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(editarMock).toHaveBeenCalledTimes(1))
    const form = editarMock.mock.calls[0]![1]
    expect(form.get('conta')).toBe('fabrica-reserva')
    expect(form.get('rotulo')).toBe('Reserva nova')
    expect(form.getAll('modelos')).toEqual(['opus', 'sonnet', 'haiku'])
    expect(form.get('modeloPadrao')).toBe('haiku')
  })

  test('depois de um Salvar com erro, os campos ficam como estavam e o erro aparece', async () => {
    editarMock.mockResolvedValue({ erro: 'O modelo padrão precisa estar liberado.' })
    renderizar(cartao({}))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Opus' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(await screen.findByText('O modelo padrão precisa estar liberado.')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Opus' })).not.toBeChecked()
  })

  test('erro ao mover aparece na folha; o envio seguinte troca a mensagem', async () => {
    moverMock.mockResolvedValue({ erro: 'Sem permissão para esta ação.' })
    editarMock.mockResolvedValue({ erro: 'Nome muito longo.' })
    renderizar(cartao({}))
    fireEvent.click(screen.getByRole('button', { name: 'Subir na fila' }))
    expect(await screen.findByText('Sem permissão para esta ação.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(await screen.findByText('Nome muito longo.')).toBeInTheDocument()
    expect(screen.queryByText('Sem permissão para esta ação.')).not.toBeInTheDocument()
  })
})

describe('FolhaDaConta (remover vaga)', () => {
  const vaga = (c: Partial<CartaoDeCota> = {}) =>
    cartao({
      chave: 'fabrica-api-2',
      rotulo: 'Chave do cliente X',
      tipo: 'api',
      chaveApi: { final: '9c1e', trocadaEm: new Date('2026-12-03T12:00:00Z'), trocadaPor: null },
      ...c,
    })

  test('a conta de API original não tem "Remover conta"', () => {
    renderizar(vaga({ chave: 'fabrica-api', rotulo: 'Chave de API' }))
    expect(screen.queryByRole('button', { name: 'Remover conta' })).toBeNull()
  })

  test('conta de assinatura não tem "Remover conta"', () => {
    renderizar(cartao({}))
    expect(screen.queryByRole('button', { name: 'Remover conta' })).toBeNull()
  })

  test('na vaga, pede confirmação e remove', async () => {
    renderizar(vaga())
    fireEvent.click(screen.getByRole('button', { name: 'Remover conta' }))
    expect(screen.getByText('Remover "Chave do cliente X"?')).toBeInTheDocument()
    expect(screen.getByText('A chave é apagada e a vaga fica livre de novo.')).toBeInTheDocument()
    expect(removerMock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }))
    await waitFor(() => expect(removerMock).toHaveBeenCalledTimes(1))
    const form = removerMock.mock.calls[0]![1] as FormData
    expect(form.get('conta')).toBe('fabrica-api-2')
  })

  test('cancelar fecha a confirmação sem remover', () => {
    renderizar(vaga())
    fireEvent.click(screen.getByRole('button', { name: 'Remover conta' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar remoção' }))
    expect(screen.queryByText('A chave é apagada e a vaga fica livre de novo.')).toBeNull()
    expect(removerMock).not.toHaveBeenCalled()
  })

  test('o erro de "em uso" aparece na folha', async () => {
    removerMock.mockResolvedValue({ erro: 'Em uso na fila de: Painel novo.' })
    renderizar(vaga())
    fireEvent.click(screen.getByRole('button', { name: 'Remover conta' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }))
    expect(await screen.findByText('Em uso na fila de: Painel novo.')).toBeInTheDocument()
  })

  test('o erro de "em uso" some ao cancelar e reabrir a confirmação', async () => {
    removerMock.mockResolvedValue({ erro: 'Em uso na fila de: Painel novo.' })
    renderizar(vaga())
    fireEvent.click(screen.getByRole('button', { name: 'Remover conta' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }))
    expect(await screen.findByText('Em uso na fila de: Painel novo.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar remoção' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remover conta' }))
    expect(screen.queryByText('Em uso na fila de: Painel novo.')).toBeNull()
  })
})
