import { act, render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { TELAS, IDEIA } from './dados-de-teste'
import { Visualizador } from './visualizador'

const tokenDe = (f: HTMLIFrameElement) =>
  new URL(f.getAttribute('src')!, 'http://localhost').searchParams.get('t')!

/** Como o script do Flow posta: origem opaca e o token do quadro (objetos); texto vai como está. */
const postar = (iframe: HTMLIFrameElement, data: unknown, source?: MessageEventSource | null) =>
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data:
          typeof data === 'object' && data !== null ? { token: tokenDe(iframe), ...data } : data,
        origin: 'null',
        source: source === undefined ? iframe.contentWindow : source,
      }),
    )
  })

describe('Visualizador (modo Navegar)', () => {
  test('mostra a tela escolhida no modo navegar com a frase do protótipo', () => {
    render(<Visualizador ideiaId={IDEIA} telas={TELAS} escolhida="tela-1" aoIr={vi.fn()} />)
    expect(
      screen.getByText('Modo navegar: toque nos botões como o paciente faria.'),
    ).toBeInTheDocument()
    const iframe = screen.getByTitle('1 · Escolher horário')
    expect(iframe.getAttribute('src')).toMatch(
      new RegExp(`^/estudio/${IDEIA}/canvas/versoes/v-1-2/html\\?modo=navegar&t=[0-9a-f]{36}$`),
    )
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts')
  })

  test('Navegar troca a tela quando chega navegar com telaId ou frameId', () => {
    const aoIr = vi.fn()
    render(<Visualizador ideiaId={IDEIA} telas={TELAS} escolhida="tela-1" aoIr={aoIr} />)
    const iframe = screen.getByTitle('1 · Escolher horário') as HTMLIFrameElement
    postar(iframe, { tipo: 'navegar', telaId: 'tela-2' })
    postar(iframe, { tipo: 'navegar', frameId: 'frm_4' })
    expect(aoIr.mock.calls).toEqual([['tela-2'], ['tela-4']])
  })

  test('alvo desconhecido é ignorado', () => {
    const aoIr = vi.fn()
    render(<Visualizador ideiaId={IDEIA} telas={TELAS} escolhida="tela-1" aoIr={aoIr} />)
    const iframe = screen.getByTitle('1 · Escolher horário') as HTMLIFrameElement
    postar(iframe, { tipo: 'navegar', telaId: 'tela-99' })
    postar(iframe, { tipo: 'navegar', frameId: 'frm_99' })
    expect(aoIr).not.toHaveBeenCalled()
  })

  test('mensagem de outro source é ignorada', () => {
    const aoIr = vi.fn()
    render(<Visualizador ideiaId={IDEIA} telas={TELAS} escolhida="tela-1" aoIr={aoIr} />)
    const iframe = screen.getByTitle('1 · Escolher horário') as HTMLIFrameElement
    postar(iframe, { tipo: 'navegar', telaId: 'tela-2' }, window)
    postar(iframe, { tipo: 'navegar', telaId: 'tela-2' }, null)
    expect(aoIr).not.toHaveBeenCalled()
  })

  test('mensagem fora do esquema é ignorada', () => {
    const aoIr = vi.fn()
    render(<Visualizador ideiaId={IDEIA} telas={TELAS} escolhida="tela-1" aoIr={aoIr} />)
    const iframe = screen.getByTitle('1 · Escolher horário') as HTMLIFrameElement
    postar(iframe, { tipo: 'navegar', telaId: 'tela-2', url: 'https://exemplo.invalid' })
    postar(iframe, 'navegar:tela-2')
    postar(iframe, { tipo: 'navegar', telaId: '<img>' })
    expect(aoIr).not.toHaveBeenCalled()
  })

  test('tela sem versão mostra Rascunho', () => {
    const vazia = { ...TELAS[0]!, versoes: [], atualId: null }
    render(<Visualizador ideiaId={IDEIA} telas={[vazia]} escolhida={vazia.id} aoIr={vi.fn()} />)
    expect(screen.getByText('Esta tela ainda não tem versão.')).toBeInTheDocument()
  })
})
