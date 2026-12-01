import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/(app)/estudio/[ideiaId]/canvas/actions', () => ({
  abrirCanvasAction: vi.fn(async () => ({})),
  pedirMudancaAction: vi.fn(async () => ({})),
}))
vi.mock('@/app/(app)/estudio/[ideiaId]/canvas/[telaId]/actions', () => ({
  aprovarTodasAction: vi.fn(async () => ({})),
}))

import { Canvas } from './canvas'
import { dadosDoCanvas, IDEIA, simularTela } from './dados-de-teste'

beforeEach(() => simularTela(true))
afterEach(() => vi.useRealTimers())

const tokenDe = (f: HTMLIFrameElement) =>
  new URL(f.getAttribute('src')!, 'http://localhost').searchParams.get('t')!

/** Como o script do Flow posta: origem opaca, o próprio iframe e o token do quadro. */
const mensagem = (iframe: HTMLIFrameElement, data: Record<string, unknown>) =>
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { ...data, token: tokenDe(iframe) },
        origin: 'null',
        source: iframe.contentWindow,
      }),
    )
  })

describe('Canvas (tela 4)', () => {
  test('mostra o mapa por trilha com as bolinhas', () => {
    render(<Canvas dados={dadosDoCanvas()} />)
    expect(screen.getByRole('heading', { name: 'Canvas · Agenda online' })).toBeInTheDocument()
    const mapa = screen.getByRole('navigation', { name: 'Mapa de telas' })
    expect(within(mapa).getByText('Paciente')).toBeInTheDocument()
    expect(within(mapa).getByText('Recepção')).toBeInTheDocument()
    const botoes = within(mapa).getAllByRole('button')
    expect(botoes.map((b) => b.textContent)).toEqual([
      '1Escolher horário',
      '2Seus dados',
      '3Pronto',
      '4Painel do dia',
    ])
    expect(botoes[1]!.querySelector('[data-bola]')).toHaveAttribute('data-bola', 'warn')
    expect(botoes[1]).toHaveAccessibleName(/v3 em revisão/)
    expect(screen.getByText('Identidade: Clínica Exemplo')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Conversa' })).toHaveAttribute(
      'href',
      `/estudio/${IDEIA}`,
    )
  })

  test('com Doop mostra o iframe do editor com o frame da tela escolhida', () => {
    render(<Canvas dados={dadosDoCanvas()} />)
    const editor = screen.getByTitle('Editor do Canvas (Doop)')
    expect(editor).toHaveAttribute(
      'src',
      'https://oficina.exemplo.invalid:8445/c/cnv_exemplo?frame=frm_1',
    )
    expect(editor).not.toHaveAttribute('sandbox')
    fireEvent.click(screen.getByRole('button', { name: /Seus dados/ }))
    expect(screen.getByTitle('Editor do Canvas (Doop)')).toHaveAttribute(
      'src',
      'https://oficina.exemplo.invalid:8445/c/cnv_exemplo?frame=frm_2',
    )
    expect(screen.queryByTitle(/^1 · /)).not.toBeInTheDocument()
  })

  test('sem Doop mostra as pranchas', () => {
    render(<Canvas dados={dadosDoCanvas({ doop: null })} />)
    expect(screen.queryByTitle('Editor do Canvas (Doop)')).not.toBeInTheDocument()
    const prancha = screen.getByTitle('2 · Seus dados') as HTMLIFrameElement
    expect(prancha).toHaveAttribute('src', `/estudio/${IDEIA}/canvas/versoes/v-2-3/html?modo=ver`)
    expect(prancha.getAttribute('sandbox')).toBe('')
    expect(screen.getByText('v3')).toBeInTheDocument()
  })

  test('no celular o editor do Doop não aparece: pranchas que selecionam', () => {
    simularTela(false)
    render(<Canvas dados={dadosDoCanvas()} />)
    expect(screen.queryByTitle('Editor do Canvas (Doop)')).not.toBeInTheDocument()
    expect(screen.getByTitle('1 · Escolher horário').getAttribute('src')).toMatch(
      new RegExp(`^/estudio/${IDEIA}/canvas/versoes/v-1-2/html\\?modo=selecionar&t=[0-9a-f]{36}$`),
    )
  })

  test('editor que não carrega em 8 s cai no quadro com o link "Abrir o editor em outra aba"', () => {
    vi.useFakeTimers()
    render(<Canvas dados={dadosDoCanvas()} />)
    expect(screen.getByTitle('Editor do Canvas (Doop)')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(8000)
    })
    expect(screen.queryByTitle('Editor do Canvas (Doop)')).not.toBeInTheDocument()
    expect(screen.getByText('Não consegui abrir o editor aqui.')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /Abrir o editor em outra aba/ })
    expect(link).toHaveAttribute(
      'href',
      'https://oficina.exemplo.invalid:8445/c/cnv_exemplo?frame=frm_1',
    )
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByTitle('1 · Escolher horário')).toBeInTheDocument()
  })

  test('editor que carrega fica', () => {
    vi.useFakeTimers()
    render(<Canvas dados={dadosDoCanvas()} />)
    fireEvent.load(screen.getByTitle('Editor do Canvas (Doop)'))
    act(() => {
      vi.advanceTimersByTime(9000)
    })
    expect(screen.getByTitle('Editor do Canvas (Doop)')).toBeInTheDocument()
  })

  test('Selecionar mostra "Selecionado · Botão Confirmar · Tela 2"', () => {
    render(<Canvas dados={dadosDoCanvas()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar' }))
    const prancha = screen.getByTitle('2 · Seus dados') as HTMLIFrameElement
    expect(prancha).toHaveAttribute('sandbox', 'allow-scripts')
    expect(prancha.getAttribute('src')).toContain('modo=selecionar')
    mensagem(prancha, {
      tipo: 'selecionado',
      doopId: 'cta_1',
      seletor: 'body>main:nth-child(1)>button:nth-child(4)',
      nome: 'Botão Confirmar',
      texto: 'Confirmar horário',
    })
    const insp = screen.getAllByRole('complementary', { name: 'Pedir mudança' })[0]!
    expect(within(insp).getByText('Selecionado')).toBeInTheDocument()
    expect(within(insp).getByText('Botão Confirmar')).toBeInTheDocument()
    expect(within(insp).getByText('Tela 2')).toBeInTheDocument()
    expect(within(insp).getByRole('button', { name: 'Pedir ao parceiro' })).toBeDisabled()
  })

  test('sem canvas mostra Abrir o Canvas', () => {
    render(<Canvas dados={dadosDoCanvas({ canvas: null, doop: null, mapa: [], telas: [] })} />)
    expect(screen.getByText('Ainda não há telas.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Abrir o Canvas' })).toBeInTheDocument()
  })

  test('aviso da sincronia aparece numa linha discreta', () => {
    const dados = dadosDoCanvas()
    dados.canvas!.aviso = 'O Doop não respondeu; mostrando as telas guardadas no Flow.'
    render(<Canvas dados={dados} />)
    expect(screen.getByRole('status')).toHaveTextContent(
      'O Doop não respondeu; mostrando as telas guardadas no Flow.',
    )
  })

  test('Comparar versões leva à tela escolhida; tela pela URL já vem escolhida', () => {
    render(<Canvas dados={dadosDoCanvas()} telaInicial="tela-2" />)
    expect(screen.getByRole('link', { name: 'Comparar versões' })).toHaveAttribute(
      'href',
      `/estudio/${IDEIA}/canvas/tela-2`,
    )
  })

  test('Aprovar todas só com "aprovar o conjunto"', () => {
    const { unmount } = render(<Canvas dados={dadosDoCanvas()} />)
    expect(screen.queryByRole('button', { name: 'Aprovar todas' })).not.toBeInTheDocument()
    unmount()
    const d = dadosDoCanvas()
    render(<Canvas dados={{ ...d, ideia: { ...d.ideia, aprovacaoVisual: 'conjunto' } }} />)
    expect(screen.getByRole('button', { name: 'Aprovar todas' })).toBeInTheDocument()
  })
})
