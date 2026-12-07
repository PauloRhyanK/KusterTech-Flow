import { RESPOSTA_PADRAO_DA_RECUSA } from '@/modules/demandas/model'
import { inicialDaResposta } from './tela-decidir'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { ItemDaPilha } from '@/modules/decidir/model'
import {
  abrirItemAcao,
  amanhaAcao,
  confirmarCartaoAcao,
  enviarMensagemAcao,
  responderRapidoAcao,
  retomarEtapaAcao,
} from '../actions'
import { TelaDecidir } from './tela-decidir'

const { roteador } = vi.hoisted(() => ({ roteador: { refresh: vi.fn(), replace: vi.fn() } }))
// O useRouter do Next devolve sempre o mesmo objeto.
vi.mock('next/navigation', () => ({ useRouter: () => roteador }))
vi.mock('../actions', () => ({
  abrirItemAcao: vi.fn(async () => ({ conversaId: 'conv-novo' })),
  enviarMensagemAcao: vi.fn(async () => ({})),
  responderRapidoAcao: vi.fn(async () => ({})),
  ajustarCartaoAcao: vi.fn(async () => ({})),
  confirmarCartaoAcao: vi.fn(async () => ({ proximaChave: null })),
  pularAcao: vi.fn(async () => ({})),
  amanhaAcao: vi.fn(async () => ({})),
  trazerDeVoltaAcao: vi.fn(async () => ({})),
  retomarEtapaAcao: vi.fn(async () => ({})),
}))

function item(n: number): ItemDaPilha {
  return {
    chave: `demanda:d${n}:decidir_destino:${n}`,
    tipo: 'pedido',
    titulo: `Pedido ${n}`,
    pergunta: 'Fazemos isso agora, depois, ou não fazemos?',
    projeto: 'Projeto Alfa',
    repositorio: 'kustertech-exemplo/alfa',
    linha: 'Ideia · Usuário · há 2 h',
    desde: new Date('2026-11-21T12:00:00Z'),
    fatos: [],
    relato: null,
    ref: {
      tipo: 'demanda',
      demandaId: `d${n}`,
      espera: 'decidir_destino',
      nivel: 'aprovar_desenho',
      tipoDeDemanda: 'ideia',
      versaoDoDesenho: 0,
      etapaAtual: 'triagem',
      rotuloDaEtapa: 'Triagem',
      prDaTrava: null,
      desfecho: null,
    },
  }
}

const ITENS = [item(1), item(2), item(3)]
const CONVERSAS = {
  [ITENS[0]!.chave]: 'conv-1',
  [ITENS[1]!.chave]: 'conv-2',
  [ITENS[2]!.chave]: 'conv-3',
}

function corpo(extra: object = {}) {
  return {
    mensagens: [
      {
        seq: '1',
        id: 'm1',
        autor: 'flow',
        texto: 'A triagem pede a sua decisão.',
        respostaRapida: null,
        respostasRapidas: [],
        anexos: [],
        em: '2026-11-21T14:00:00.000Z',
      },
    ],
    cartao: null,
    aguardaAgenteDesde: null,
    atendenteBuscouEm: null,
    encerrada: false,
    ...extra,
  }
}

const fetchMock = vi.fn<(url: string) => Promise<Response>>(
  async () => new Response(JSON.stringify(corpo()), { status: 200 }),
)

function visibilidade(estado: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: estado, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const atual = () =>
  screen.getAllByRole('button').find((b) => b.getAttribute('aria-current') === 'true')

describe('TelaDecidir', () => {
  test('TelaDecidir: ↓ fora da caixa de texto vai ao próximo item; dentro da caixa não; consulta a cada 2 s com a aba visível e para com a aba escondida (timers falsos)', async () => {
    render(
      <TelaDecidir itens={ITENS} guardados={[]} conversas={CONVERSAS} inicial={null} podeAgir />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getAllByText('1 de 3 · faltam 3').length).toBeGreaterThan(0)
    expect(atual()).toHaveTextContent('Pedido 1')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![0]).toBe('/decidir/conversas/conv-1?depois=0')
    expect(screen.getByText('A triagem pede a sua decisão.')).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]![0]).toBe('/decidir/conversas/conv-1?depois=1')

    // Dentro da caixa de texto a seta não troca de item.
    const caixa = screen.getByPlaceholderText('Escreva ou cole uma imagem…')
    caixa.focus()
    fireEvent.keyDown(caixa, { key: 'ArrowDown' })
    expect(atual()).toHaveTextContent('Pedido 1')
    caixa.blur()

    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'ArrowDown' })
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(atual()).toHaveTextContent('Pedido 2')
    expect(screen.getAllByText('2 de 3 · faltam 2').length).toBeGreaterThan(0)
    // Trocou de item: a consulta passa para a conversa nova.
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/decidir/conversas/conv-2?depois=0')

    const antes = fetchMock.mock.calls.length
    visibilidade('hidden')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(fetchMock.mock.calls.length).toBe(antes)

    await act(async () => {
      visibilidade('visible')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(fetchMock.mock.calls.length).toBe(antes + 1)
    // Nenhuma consulta à conversa antiga depois da troca.
    expect(fetchMock.mock.calls.slice(2).every((c) => c[0].includes('conv-2'))).toBe(true)
  })

  test('item sem conversa chama abrirItemAcao; confirmação recusada mostra o erro e mantém o item', async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify(
            corpo({
              cartao: {
                id: 'cartao-1',
                conteudo: {
                  acao: 'destino',
                  destino: 'fila_de_agentes',
                  nivel: 'aprovar_desenho',
                  tipoDeDemanda: 'ideia',
                  escopo: null,
                  resposta: null,
                },
                erro: null,
                estado: 'PROPOSTO',
              },
            }),
          ),
          { status: 200 },
        ),
    )
    vi.mocked(confirmarCartaoAcao).mockResolvedValueOnce({
      erro: 'Este cartão foi trocado por outro.',
    })
    render(
      <TelaDecidir
        itens={ITENS}
        guardados={[]}
        conversas={{}}
        inicial={ITENS[1]!.chave}
        podeAgir
      />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(abrirItemAcao).toHaveBeenCalledWith(ITENS[1]!.chave)
    expect(fetchMock.mock.calls[0]![0]).toBe('/decidir/conversas/conv-novo?depois=0')
    expect(atual()).toHaveTextContent('Pedido 2')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar e ir para a próxima' }))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(confirmarCartaoAcao).toHaveBeenCalledWith('cartao-1')
    expect(screen.getByRole('alert')).toHaveTextContent('Este cartão foi trocado por outro.')
    expect(atual()).toHaveTextContent('Pedido 2')
  })

  test('consulta respondida com 401 ou 403 para de consultar', async () => {
    for (const status of [401, 403]) {
      fetchMock.mockReset()
      fetchMock.mockImplementation(
        async () => new Response(JSON.stringify({ erro: 'Sem permissão.' }), { status }),
      )
      const { unmount } = render(
        <TelaDecidir itens={ITENS} guardados={[]} conversas={CONVERSAS} inicial={null} podeAgir />,
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      unmount()
    }
    fetchMock.mockReset()
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(corpo()), { status: 200 }))
  })

  test('"Pular esta" e "Deixar para amanhã" ficam desabilitados enquanto a confirmação está em curso', async () => {
    let soltar: (v: { proximaChave: null }) => void = () => {}
    vi.mocked(confirmarCartaoAcao).mockImplementationOnce(
      () => new Promise((resolve) => (soltar = resolve)),
    )
    const cartao = (estado: 'PROPOSTO' | 'CONFIRMANDO') => ({
      id: 'cartao-1',
      conteudo: {
        acao: 'destino',
        destino: 'fila_de_agentes',
        nivel: 'aprovar_desenho',
        tipoDeDemanda: 'ideia',
        escopo: null,
        resposta: null,
      },
      erro: null,
      estado,
    })
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify(corpo({ cartao: cartao('PROPOSTO') })), { status: 200 }),
    )
    const { unmount } = render(
      <TelaDecidir itens={ITENS} guardados={[]} conversas={CONVERSAS} inicial={null} podeAgir />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByRole('button', { name: 'Pular esta' })).toBeEnabled()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar e ir para a próxima' }))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByRole('button', { name: 'Pular esta' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Deixar para amanhã' })).toBeDisabled()
    await act(async () => {
      soltar({ proximaChave: null })
      await vi.advanceTimersByTimeAsync(0)
    })
    unmount()

    // Outra aba confirmando: o cartão chega em CONFIRMANDO.
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify(corpo({ cartao: cartao('CONFIRMANDO') })), { status: 200 }),
    )
    render(
      <TelaDecidir itens={ITENS} guardados={[]} conversas={CONVERSAS} inicial={null} podeAgir />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByRole('button', { name: 'Pular esta' })).toBeDisabled()
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(corpo()), { status: 200 }))
  })

  test('aviso da publicação que não conferiu: título, o que fazer, run e Publicação; sem conversa nem compositor', async () => {
    const RUN = 'https://github.com/kustertech-exemplo/cais/actions/runs/88'
    const aviso: ItemDaPilha = {
      chave: 'publicacao:parado-r1:1795600000000',
      tipo: 'publicacao',
      titulo:
        'CAIS parou: o deploy terminou, mas o site no ar mostra a versão 1111111, não 2222222',
      pergunta: 'Confira o servidor e retome a fila na tela Publicação.',
      projeto: 'CAIS',
      repositorio: 'kustertech-exemplo/cais',
      linha: 'Publicação · há 3 min',
      desde: new Date('2026-11-21T14:57:00Z'),
      fatos: [],
      relato: {
        resumo:
          'o workflow ficou verde, mas o site não trocou de versão; confira o servidor e retome a fila',
        href: RUN,
        externo: true,
      },
      ref: { tipo: 'publicacao', repositorioId: 'r1', avisoId: 'parado-r1', tom: 'erro' },
    }
    vi.mocked(abrirItemAcao).mockClear()
    render(
      <TelaDecidir
        itens={[aviso, item(1)]}
        guardados={[]}
        conversas={{}}
        inicial={null}
        podeAgir
      />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500)
    })

    expect(
      screen.getByRole('heading', { level: 2, name: /o site no ar mostra a versão 1111111/ }),
    ).toBeVisible()
    expect(screen.getByText('Confira o servidor e retome a fila na tela Publicação.')).toBeVisible()
    const run = screen.getByRole('link', { name: /Ver o run no GitHub/ })
    expect(run).toHaveAttribute('href', RUN)
    expect(run).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: 'Abrir a Publicação' })).toHaveAttribute(
      'href',
      '/publicacao#r1',
    )
    expect(screen.getByRole('button', { name: 'Pular esta' })).toBeEnabled()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(abrirItemAcao).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test.each([
    {
      momento: 'pergunta' as const,
      pergunta: 'Por onde avisamos?',
      contexto: 'O cadastro não avisa ninguém.',
      opcoes: [
        { rotulo: 'Só e-mail', consequencia: 'Sai mais rápido.', recomendada: true },
        { rotulo: 'E-mail e SMS', consequencia: 'Custa mais.', recomendada: false },
      ],
    },
    {
      momento: 'aprovar' as const,
      pergunta: 'Aprovo a versão 3 do plano?',
      contexto: 'Avisar quem se cadastra.',
      opcoes: [],
    },
  ])(
    'planejamento ($momento): opções só para leitura, link da conversa, sem conversa nem compositor',
    async ({ momento, pergunta, contexto, opcoes }) => {
      const planejamento: ItemDaPilha = {
        ...item(7),
        chave: `planejamento:d7:${momento}:1795600000000`,
        tipo: 'planejamento',
        titulo: 'Avisos do cadastro',
        pergunta,
        linha: 'Planejamento · há 2 h',
        planejamento: { contexto, opcoes },
        ref: { tipo: 'planejamento', demandaId: 'd7', momento, href: '/fabrica/planejar/d7' },
      }
      vi.mocked(abrirItemAcao).mockClear()
      render(
        <TelaDecidir
          itens={[planejamento, item(1)]}
          guardados={[]}
          conversas={{}}
          inicial={null}
          podeAgir
        />,
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500)
      })

      expect(screen.getByRole('heading', { level: 2, name: 'Avisos do cadastro' })).toBeVisible()
      expect(screen.getByText(pergunta)).toBeVisible()
      expect(screen.getByText(contexto)).toBeVisible()
      const lista = screen.queryByRole('list', { name: 'Opções da pergunta' })
      if (opcoes.length === 0) expect(lista).toBeNull()
      else {
        const linhas = within(lista!).getAllByRole('listitem')
        expect(linhas).toHaveLength(2)
        expect(linhas[0]).toHaveTextContent('Só e-mail')
        expect(linhas[0]).toHaveTextContent('Recomendada')
        expect(linhas[0]).toHaveTextContent('Sai mais rápido.')
        expect(linhas[1]).not.toHaveTextContent('Recomendada')
        expect(within(lista!).queryByRole('button')).toBeNull()
      }
      expect(screen.getByRole('link', { name: 'Abrir a conversa' })).toHaveAttribute(
        'href',
        '/fabrica/planejar/d7',
      )
      expect(screen.getByRole('button', { name: 'Pular esta' })).toBeEnabled()
      expect(screen.queryByRole('textbox')).toBeNull()
      expect(abrirItemAcao).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  test('etapa parada: o motivo, o link da ideia e "Retomar etapa", sem conversa nem compositor', async () => {
    const etapa: ItemDaPilha = {
      ...item(8),
      chave: 'etapa:et1:1795600000000',
      tipo: 'etapa_parada',
      titulo: 'Etapa e2: Painel da recepção',
      pergunta: 'A etapa parou. Resolva o motivo e retome.',
      projeto: 'Projeto Alfa',
      repositorio: 'Estúdio',
      linha: 'Estúdio · Agenda online · há 2 h',
      planejamento: {
        contexto: 'A etapa precisa de uma tela que ainda não foi aprovada.',
        opcoes: [],
        rotulo: 'POR QUE PAROU',
      },
      ref: { tipo: 'etapa', etapaId: 'et1', href: '/estudio/id1' },
    }
    vi.mocked(abrirItemAcao).mockClear()
    vi.mocked(retomarEtapaAcao).mockClear()
    render(
      <TelaDecidir
        itens={[etapa, item(1)]}
        guardados={[]}
        conversas={{}}
        inicial={null}
        podeAgir
      />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500)
    })
    expect(
      screen.getByRole('heading', { level: 2, name: 'Etapa e2: Painel da recepção' }),
    ).toBeVisible()
    expect(
      screen.getByText('A etapa precisa de uma tela que ainda não foi aprovada.'),
    ).toBeVisible()
    expect(screen.getByText('POR QUE PAROU')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Abrir a ideia' })).toHaveAttribute(
      'href',
      '/estudio/id1',
    )
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(abrirItemAcao).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retomar etapa' }))
    })
    expect(retomarEtapaAcao).toHaveBeenCalledWith('et1')
  })

  test('etapa parada: o erro do Retomar aparece no cartão', async () => {
    vi.mocked(retomarEtapaAcao).mockResolvedValueOnce({ erro: 'Esta etapa não está parada.' })
    const etapa: ItemDaPilha = {
      ...item(8),
      chave: 'etapa:et1:1795600000000',
      tipo: 'etapa_parada',
      titulo: 'Etapa e2: Painel da recepção',
      planejamento: { contexto: 'Motivo.', opcoes: [], rotulo: 'POR QUE PAROU' },
      ref: { tipo: 'etapa', etapaId: 'et1', href: '/estudio/id1' },
    }
    render(<TelaDecidir itens={[etapa]} guardados={[]} conversas={{}} inicial={null} podeAgir />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retomar etapa' }))
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Esta etapa não está parada.')
  })

  test('decisão da Fábrica: o cabeçalho usa a frase do corpo; o toque numa opção envia a resposta e pede o cartão, uma vez só', async () => {
    const decisao: ItemDaPilha = {
      ...item(9),
      chave: 'issue:kustertech-exemplo/alfa:42',
      tipo: 'decisao_da_fabrica',
      titulo: 'Em que ordem?',
      pergunta: 'Em que ordem?',
      ref: {
        tipo: 'issue',
        url: 'https://github.com/kustertech-exemplo/alfa/issues/42',
        repositorio: 'kustertech-exemplo/alfa',
        numero: 42,
      } as ItemDaPilha['ref'],
    }
    const texto =
      '# Em que ordem?\n\n**O que preciso de você:** escolher a ordem.\n\n**Opções:**\n\n1. **Ordem alfabética** — pronto hoje.\n2. **Ordem do formulário** — mais meio dia.'
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify(corpo({ mensagens: [{ ...corpo().mensagens[0]!, texto }] })), {
          status: 200,
        }),
    )
    let liberar: (v: object) => void = () => {}
    vi.mocked(enviarMensagemAcao).mockImplementationOnce(
      () => new Promise((resolve) => (liberar = resolve)),
    )
    vi.mocked(enviarMensagemAcao).mockClear()
    vi.mocked(responderRapidoAcao).mockClear()

    render(
      <TelaDecidir
        itens={[decisao]}
        guardados={[]}
        conversas={{ [decisao.chave]: 'conv-9' }}
        inicial={decisao.chave}
        podeAgir
      />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByRole('region', { name: 'O que preciso de você' })).toHaveTextContent(
      'Escolher a ordem.',
    )

    const opcao = screen.getByRole('button', { name: '1. Ordem alfabética' })
    fireEvent.click(opcao)
    fireEvent.click(opcao)
    expect(enviarMensagemAcao).toHaveBeenCalledTimes(1)
    const form = vi.mocked(enviarMensagemAcao).mock.calls[0]![0] as FormData
    expect(form.get('texto')).toBe('1. Ordem alfabética')
    expect(responderRapidoAcao).not.toHaveBeenCalled()

    await act(async () => {
      liberar({})
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(responderRapidoAcao).toHaveBeenCalledTimes(1)
    expect(vi.mocked(responderRapidoAcao).mock.calls[0]![0]).toBe('conv-9')
    expect(vi.mocked(responderRapidoAcao).mock.calls[0]![2]).toBe('responder_com_mensagem')
  })

  test('trava com cartão: os botões ficam só no cartão e o toque responde pela conversa', async () => {
    const trava: ItemDaPilha = {
      ...item(7),
      chave: 'demanda:d7:travada:7',
      tipo: 'trava',
      pergunta: 'Tento de novo?',
      trava: {
        pergunta: 'Tento de novo?',
        recomendacao: 'Recomendo tentar de novo.',
        acoes: [
          { chave: 'retomar', rotulo: 'Tentar de novo' },
          { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
        ],
        prUrl: null,
        fatos: { oQueE: 'a', oQueAconteceu: 'b', oQueJaTentei: [] },
        tecnico: 'b',
      },
      ref: { ...item(7).ref, espera: 'travada' } as ItemDaPilha['ref'],
    }
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify(
            corpo({
              mensagens: [
                {
                  ...corpo().mensagens[0],
                  respostasRapidas: ['Retomar', 'Encerrar a demanda'],
                  texto: 'A etapa travou.',
                },
              ],
              aguardaAgenteDesde: '2026-11-21T10:00:00.000Z',
            }),
          ),
          { status: 200 },
        ),
    )
    vi.mocked(responderRapidoAcao).mockClear()
    render(
      <TelaDecidir
        itens={[trava]}
        guardados={[]}
        conversas={{ [trava.chave]: 'conv-7' }}
        inicial={trava.chave}
        podeAgir
      />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getAllByRole('button', { name: 'Encerrar a demanda' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Retomar' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(vi.mocked(responderRapidoAcao).mock.calls[0]![0]).toBe('conv-7')
    expect(vi.mocked(responderRapidoAcao).mock.calls[0]![2]).toBe('retomar')
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(corpo()), { status: 200 }))
  })

  test('"Adiar" da parte que não sai deixa o item para amanhã, sem passar pela conversa (F3)', async () => {
    const parte: ItemDaPilha = {
      ...item(9),
      chave: 'demanda:d9:travada:9',
      tipo: 'trava',
      pergunta: 'Esta parte não sai. Como seguimos?',
      trava: {
        pergunta: 'Esta parte não sai. Como seguimos?',
        recomendacao: 'Recomendo: dividir em partes menores.',
        acoes: [
          { chave: 'dividir', rotulo: 'Dividir mais' },
          { chave: 'adiar', rotulo: 'Adiar' },
          { chave: 'descartar', rotulo: 'Descartar' },
        ],
        prUrl: null,
        fatos: { oQueE: 'a', oQueAconteceu: 'b', oQueJaTentei: [] },
        tecnico: 'b',
      },
      ref: { ...item(9).ref, espera: 'travada' } as ItemDaPilha['ref'],
    }
    vi.mocked(responderRapidoAcao).mockClear()
    vi.mocked(amanhaAcao).mockClear()
    render(
      <TelaDecidir
        itens={[parte]}
        guardados={[]}
        conversas={{ [parte.chave]: 'conv-9' }}
        inicial={parte.chave}
        podeAgir
      />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Adiar' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(amanhaAcao).toHaveBeenCalledWith(parte.chave)
    expect(responderRapidoAcao).not.toHaveBeenCalled()
  })

  test('"Tentar de novo com uma instrução" abre o cartão de retomar pedindo a instrução (D6)', async () => {
    const trava: ItemDaPilha = {
      ...item(8),
      chave: 'demanda:d8:travada:8',
      tipo: 'trava',
      pergunta: 'O que eu mudo?',
      trava: {
        pergunta: 'O que eu mudo?',
        recomendacao: null,
        acoes: [
          { chave: 'retomar_com_instrucao', rotulo: 'Tentar de novo com uma instrução' },
          { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
        ],
        prUrl: null,
        fatos: { oQueE: 'a', oQueAconteceu: 'b', oQueJaTentei: [] },
        tecnico: 'b',
      },
      ref: { ...item(8).ref, espera: 'travada' } as ItemDaPilha['ref'],
    }
    vi.mocked(responderRapidoAcao).mockResolvedValueOnce({ faltam: ['resposta'] })
    render(
      <TelaDecidir
        itens={[trava]}
        guardados={[]}
        conversas={{ [trava.chave]: 'conv-8' }}
        inicial={trava.chave}
        podeAgir
      />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo com uma instrução' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByLabelText('Instrução para o agente (opcional)')).toBeInTheDocument()
  })

  test('a trava da demanda inteira mostra a pergunta e "Explicar de novo" pede o texto', async () => {
    const pergunta = 'A Fábrica terminou o plano sem mudar código. O pedido já está atendido?'
    const trava: ItemDaPilha = {
      ...item(7),
      chave: 'demanda:d7:travada:7',
      tipo: 'trava',
      pergunta,
      fatos: [],
      trava: {
        pergunta,
        recomendacao: 'Leia na conversa do planejamento o que a Fábrica concluiu.',
        acoes: [
          { chave: 'explicar', rotulo: 'Explicar de novo' },
          { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
        ],
        prUrl: null,
        fatos: {
          oQueE: 'a',
          oQueAconteceu: 'O plano terminou sem nenhuma mudança de código para publicar.',
          oQueJaTentei: [],
        },
        tecnico: 'O plano terminou sem nenhuma mudança de código para publicar.',
      },
      ref: { ...item(7).ref, espera: 'travada' } as ItemDaPilha['ref'],
    }
    vi.mocked(responderRapidoAcao).mockClear()
    vi.mocked(responderRapidoAcao).mockResolvedValueOnce({ faltam: ['texto'] })
    render(
      <TelaDecidir
        itens={[trava]}
        guardados={[]}
        conversas={{ [trava.chave]: 'conv-7' }}
        inicial={trava.chave}
        podeAgir
      />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getAllByText(pergunta).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Explicar de novo' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(vi.mocked(responderRapidoAcao).mock.calls[0]![2]).toBe('explicar')
    expect(screen.getByLabelText('O que a Fábrica deve fazer')).toBeInTheDocument()
  })

  test('o botão que o atendente sugere na trava com cartão chama a ação (D8)', async () => {
    const trava: ItemDaPilha = {
      ...item(9),
      chave: 'demanda:d9:travada:9',
      tipo: 'trava',
      pergunta: 'Tento de novo?',
      trava: {
        pergunta: 'Tento de novo?',
        recomendacao: null,
        acoes: [
          { chave: 'retomar_mais_forte', rotulo: 'Tentar com o Opus' },
          { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
        ],
        prUrl: null,
        fatos: { oQueE: 'a', oQueAconteceu: 'b', oQueJaTentei: [] },
        tecnico: 'b',
      },
      ref: { ...item(9).ref, espera: 'travada' } as ItemDaPilha['ref'],
    }
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify(
            corpo({
              mensagens: [
                {
                  ...corpo().mensagens[0],
                  id: 'm2',
                  seq: '2',
                  autor: 'agente',
                  texto: 'O Opus costuma resolver esse tipo de teste.',
                  respostasRapidas: ['Tentar com o Opus'],
                },
              ],
            }),
          ),
          { status: 200 },
        ),
    )
    vi.mocked(responderRapidoAcao).mockClear()
    vi.mocked(enviarMensagemAcao).mockClear()
    render(
      <TelaDecidir
        itens={[trava]}
        guardados={[]}
        conversas={{ [trava.chave]: 'conv-9' }}
        inicial={trava.chave}
        podeAgir
      />,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const botoes = screen.getAllByRole('button', { name: 'Tentar com o Opus' })
    expect(botoes).toHaveLength(2) // o do cartão e o sugerido na mensagem
    fireEvent.click(botoes[1]!)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(vi.mocked(responderRapidoAcao).mock.calls[0]![2]).toBe('retomar_mais_forte')
    expect(enviarMensagemAcao).not.toHaveBeenCalled()
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(corpo()), { status: 200 }))
  })

  test('pilha vazia mostra "Nada esperando por você." com "Voltar ao Início"', () => {
    render(<TelaDecidir itens={[]} guardados={[]} conversas={{}} inicial={null} podeAgir />)
    expect(screen.getByText('Nada esperando por você.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Voltar ao Início' })).toHaveAttribute('href', '/')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('pedido de usuário: o que vem preenchido (revisão da F4)', () => {
  const base = {
    tipo: 'triagem',
    pedido: 'curto…',
    pedidoCompleto: 'o pedido inteiro, sem corte',
    analiseDoPedido: { analise: 'x', falhou: false, recomendacao: 'aceitar', acoes: [] },
    ref: { tipo: 'demanda', nivel: null },
  } as unknown as Parameters<typeof inicialDaResposta>[0]

  test('ajustar parte da descrição inteira, não da cortada', () => {
    expect(inicialDaResposta(base, 'ajustar_pedido')).toEqual({
      acao: 'ajustar_pedido',
      texto: 'o pedido inteiro, sem corte',
    })
  })

  test('recusar sem resposta proposta já mostra a padrão que o usuário vai receber', () => {
    expect(inicialDaResposta(base, 'recusar_pedido')).toEqual({
      acao: 'recusar_pedido',
      resposta: RESPOSTA_PADRAO_DA_RECUSA,
    })
  })
})
