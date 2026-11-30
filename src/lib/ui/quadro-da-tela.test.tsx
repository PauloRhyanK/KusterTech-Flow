import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { QuadroDaTela } from './quadro-da-tela'

const SRC = '/estudio/i/canvas/versoes/v/html?modo=selecionar'

const quadro = () => screen.getByTitle('Seus dados') as HTMLIFrameElement
const tokenDe = (f: HTMLIFrameElement) =>
  new URL(f.getAttribute('src')!, 'http://localhost').searchParams.get('t')

function postarDoIframe(
  iframe: HTMLIFrameElement,
  data: unknown,
  e: { source?: MessageEventSource | null; origin?: string } = {},
) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data,
        origin: e.origin ?? 'null',
        source: e.source === undefined ? iframe.contentWindow : e.source,
      }),
    )
  })
}

function montar(aoMensagem = vi.fn()) {
  render(
    <QuadroDaTela
      src={SRC}
      titulo="Seus dados"
      largura={390}
      altura={844}
      scripts
      aoMensagem={aoMensagem}
    />,
  )
  return aoMensagem
}

describe('QuadroDaTela', () => {
  test('sandbox vazio sem scripts e allow-scripts com scripts, nunca allow-same-origin', () => {
    const { unmount } = render(
      <QuadroDaTela src={SRC} titulo="Seus dados" largura={390} altura={844} scripts={false} />,
    )
    expect(quadro().getAttribute('sandbox')).toBe('')
    expect(quadro().getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(quadro().getAttribute('src')).toBe(SRC)
    expect(quadro()).not.toHaveAttribute('srcdoc')
    unmount()
    montar()
    expect(quadro().getAttribute('sandbox')).toBe('allow-scripts')
    expect(quadro().getAttribute('sandbox')).not.toContain('allow-same-origin')
  })

  test('com scripts, a src leva um token aleatório do quadro', () => {
    montar()
    const token = tokenDe(quadro())
    expect(token).toMatch(/^[A-Za-z0-9_-]{16,64}$/)
    expect(quadro().getAttribute('src')).toBe(`${SRC}&t=${token}`)
  })

  test('aoMensagem recebe só mensagem válida, com o token, da origem opaca do próprio iframe', () => {
    const aoMensagem = montar()
    const token = tokenDe(quadro())!
    const valida = { tipo: 'navegar', telaId: 'tela_2', token }
    postarDoIframe(quadro(), valida, { source: window })
    postarDoIframe(quadro(), valida, { origin: 'https://exemplo.invalid' })
    postarDoIframe(quadro(), { tipo: 'navegar', telaId: 'tela_2' })
    postarDoIframe(quadro(), { ...valida, token: 'outro_token_0123456789' })
    postarDoIframe(quadro(), { tipo: 'navegar', token })
    postarDoIframe(quadro(), { ...valida, extra: true })
    expect(aoMensagem).not.toHaveBeenCalled()
    postarDoIframe(quadro(), valida)
    expect(aoMensagem).toHaveBeenCalledExactlyOnceWith({ tipo: 'navegar', telaId: 'tela_2' })
  })

  test('segundo load (o quadro navegou) recarrega com token novo e ignora o token velho', () => {
    const aoMensagem = montar()
    const primeiro = quadro()
    const tokenVelho = tokenDe(primeiro)!
    fireEvent.load(primeiro)
    expect(quadro()).toBe(primeiro)
    fireEvent.load(primeiro)
    const novo = quadro()
    expect(novo).not.toBe(primeiro)
    expect(tokenDe(novo)).not.toBe(tokenVelho)
    postarDoIframe(novo, { tipo: 'navegar', telaId: 'tela_2', token: tokenVelho })
    expect(aoMensagem).not.toHaveBeenCalled()
    postarDoIframe(novo, { tipo: 'navegar', telaId: 'tela_2', token: tokenDe(novo)! })
    expect(aoMensagem).toHaveBeenCalledTimes(1)
  })

  test('quadro que insiste em navegar para de recarregar depois de 3 vezes', () => {
    montar()
    for (let i = 0; i < 4; i++) {
      fireEvent.load(quadro())
      fireEvent.load(quadro())
    }
    expect(screen.queryByTitle('Seus dados')).not.toBeInTheDocument()
    expect(screen.getByText('Não consegui mostrar esta tela.')).toBeInTheDocument()
  })
})
