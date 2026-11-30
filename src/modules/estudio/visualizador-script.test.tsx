import { afterEach, describe, expect, test, vi } from 'vitest'
import { SCRIPT_DO_VISUALIZADOR } from './visualizador'

const TOKEN = 'quadro_0123456789abcdef'

// O script do visualizador rodando de verdade (jsdom): o que ele posta ao pai em cada modo.
function rodar(modo: 'selecionar' | 'navegar', corpo: string) {
  document.body.innerHTML = corpo
  const postMessage = vi.fn()
  vi.spyOn(window, 'parent', 'get').mockReturnValue({ postMessage } as unknown as Window)
  new Function(`${SCRIPT_DO_VISUALIZADOR}(${JSON.stringify({ modo, token: TOKEN })});`)()
  return postMessage
}

const ouvintes: [string, EventListener][] = []
const adicionar = document.addEventListener.bind(document)
document.addEventListener = ((tipo: string, f: EventListener, o?: boolean) => {
  ouvintes.push([tipo, f])
  adicionar(tipo, f, o)
}) as typeof document.addEventListener

afterEach(() => {
  for (const [tipo, f] of ouvintes.splice(0)) {
    document.removeEventListener(tipo, f, true)
  }
  vi.restoreAllMocks()
})

describe('SCRIPT_DO_VISUALIZADOR', () => {
  test('selecionar posta o data-doop-id do ancestral, o seletor, o nome e o texto', () => {
    const post = rodar(
      'selecionar',
      '<main><div data-doop-id="cta_1"><button aria-label="Botão Confirmar"><span>Confirmar horário</span></button></div></main>',
    )
    document.querySelector('span')!.click()
    expect(post).toHaveBeenCalledWith(
      {
        tipo: 'selecionado',
        doopId: 'cta_1',
        seletor: 'body>main:nth-child(1)>div:nth-child(1)>button:nth-child(1)>span:nth-child(1)',
        nome: 'Confirmar horário',
        texto: 'Confirmar horário',
        token: TOKEN,
      },
      '*',
    )
  })

  test('selecionar sem data-doop-id manda null e não segue o link', () => {
    const post = rodar('selecionar', '<p>a</p><a href="https://exemplo.invalid/">Sair</a>')
    const clique = new MouseEvent('click', { bubbles: true, cancelable: true })
    document.querySelector('a')!.dispatchEvent(clique)
    expect(clique.defaultPrevented).toBe(true)
    expect(post.mock.calls[0]![0]).toMatchObject({ doopId: null, nome: 'Sair', token: TOKEN })
  })

  test('navegar posta telaId de data-ir e frameId de navigate:; o resto é ignorado', () => {
    const post = rodar(
      'navegar',
      '<button data-ir="t2">Continuar</button><button data-doop-on="click" data-doop-action="navigate:frm_3">Ir</button><button data-doop-action="back">Voltar</button>',
    )
    const [ir, doop, voltar] = document.querySelectorAll('button')
    ir!.click()
    doop!.click()
    voltar!.click()
    expect(post.mock.calls.map((c) => c[0])).toEqual([
      { tipo: 'navegar', telaId: 't2', token: TOKEN },
      { tipo: 'navegar', frameId: 'frm_3', token: TOKEN },
    ])
  })
})
