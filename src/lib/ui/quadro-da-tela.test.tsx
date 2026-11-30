import { act, render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { QuadroDaTela } from './quadro-da-tela'

const SRC = '/estudio/i/canvas/versoes/v/html?modo=selecionar'

function postarDoIframe(
  iframe: HTMLIFrameElement,
  data: unknown,
  source?: MessageEventSource | null,
) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data,
        source: source === undefined ? iframe.contentWindow : source,
      }),
    )
  })
}

describe('QuadroDaTela', () => {
  test('sandbox vazio sem scripts e allow-scripts com scripts, nunca allow-same-origin', () => {
    const { rerender } = render(
      <QuadroDaTela src={SRC} titulo="Seus dados" largura={390} altura={844} scripts={false} />,
    )
    const iframe = screen.getByTitle('Seus dados') as HTMLIFrameElement
    expect(iframe.getAttribute('sandbox')).toBe('')
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(iframe.getAttribute('src')).toBe(SRC)
    expect(iframe).not.toHaveAttribute('srcdoc')
    rerender(<QuadroDaTela src={SRC} titulo="Seus dados" largura={390} altura={844} scripts />)
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin')
  })

  test('aoMensagem recebe só mensagem válida do próprio iframe', () => {
    const aoMensagem = vi.fn()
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
    const iframe = screen.getByTitle('Seus dados') as HTMLIFrameElement
    const valida = { tipo: 'navegar', telaId: 'tela_2' }
    postarDoIframe(iframe, valida, window)
    postarDoIframe(iframe, { tipo: 'navegar' })
    postarDoIframe(iframe, { tipo: 'navegar', telaId: 'x', extra: true })
    expect(aoMensagem).not.toHaveBeenCalled()
    postarDoIframe(iframe, valida)
    expect(aoMensagem).toHaveBeenCalledExactlyOnceWith(valida)
  })
})
