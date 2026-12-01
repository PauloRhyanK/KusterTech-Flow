import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const pedir = vi.fn()
vi.mock('@/app/(app)/estudio/[ideiaId]/canvas/actions', () => ({
  pedirMudancaAction: (...a: unknown[]) => pedir(...a),
}))

import { IDEIA, TELAS } from './dados-de-teste'
import { Inspetor } from './inspetor'

beforeEach(() => {
  pedir.mockReset()
})

const DOOP = 'https://oficina.exemplo.invalid:8445/c/cnv_exemplo'

describe('Inspetor', () => {
  test('sem seleção pede o toque; com Doop oferece o link do elemento', () => {
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={TELAS[1]!}
        telas={TELAS}
        selecao={null}
        doopUrl={DOOP}
        aoSelecionar={vi.fn()}
      />,
    )
    expect(
      screen.getByText('Toque num elemento da tela para pedir uma mudança só nele.'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Ou cole o link do elemento do Doop')).toBeInTheDocument()
  })

  test('sem Doop não há campo de link', () => {
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={TELAS[1]!}
        telas={TELAS}
        selecao={null}
        doopUrl={null}
        aoSelecionar={vi.fn()}
      />,
    )
    expect(screen.queryByLabelText('Ou cole o link do elemento do Doop')).not.toBeInTheDocument()
  })

  test('link do Doop válido seleciona o elemento; inválido mostra o erro', () => {
    const aoSelecionar = vi.fn()
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={TELAS[1]!}
        telas={TELAS}
        selecao={null}
        doopUrl={DOOP}
        aoSelecionar={aoSelecionar}
      />,
    )
    const campo = screen.getByLabelText('Ou cole o link do elemento do Doop')
    const usar = screen.getByRole('button', { name: 'Usar o link' })
    for (const ruim of [
      'https://outro.exemplo.invalid/c/cnv_exemplo?frame=frm_2&element=el_9',
      `${DOOP.replace('cnv_exemplo', 'cnv_outro')}?frame=frm_2&element=el_9`,
      `${DOOP}?frame=frm_99&element=el_9`,
      'javascript:alert(1)',
    ]) {
      fireEvent.change(campo, { target: { value: ruim } })
      fireEvent.click(usar)
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Esse link não é de um elemento deste Canvas.',
      )
    }
    expect(aoSelecionar).not.toHaveBeenCalled()
    fireEvent.change(campo, { target: { value: `${DOOP}?frame=frm_4&element=el_9` } })
    fireEvent.click(usar)
    expect(aoSelecionar).toHaveBeenCalledExactlyOnceWith({
      telaId: 'tela-4',
      doopId: 'el_9',
      seletor: '[data-doop-id="el_9"]',
      nome: 'Elemento do Doop',
      texto: '',
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('selecionado mostra o nome, a tela, a caixa e o botão (desabilitado sem texto)', () => {
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={TELAS[1]!}
        telas={TELAS}
        selecao={{
          telaId: 'tela-2',
          doopId: 'cta_1',
          seletor: 'body>button:nth-child(1)',
          nome: 'Botão Confirmar',
          texto: 'Confirmar horário',
        }}
        doopUrl={DOOP}
        aoSelecionar={vi.fn()}
      />,
    )
    expect(screen.getByText('Selecionado')).toBeInTheDocument()
    expect(screen.getByText('Botão Confirmar')).toBeInTheDocument()
    expect(screen.getByText('Tela 2')).toBeInTheDocument()
    expect(
      screen.getByPlaceholderText("Ex.: deixar maior e escrever 'Quero este horário'"),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pedir ao parceiro' })).toBeDisabled()
    expect(screen.getByText('Gera uma nova versão só desta tela.')).toBeInTheDocument()
  })

  const SELECAO = {
    telaId: 'tela-2',
    doopId: 'cta_1',
    seletor: 'body>button:nth-child(1)',
    nome: 'Botão Confirmar',
    texto: 'Confirmar horário',
  }

  const pedirAoParceiro = async (texto = 'Deixar maior') => {
    fireEvent.change(
      screen.getByPlaceholderText("Ex.: deixar maior e escrever 'Quero este horário'"),
      { target: { value: texto } },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Pedir ao parceiro' }))
    await waitFor(() => expect(pedir).toHaveBeenCalled())
  }

  test('envia texto, elemento e versão base', async () => {
    pedir.mockResolvedValue({ enviado: { versao: 4, tela: 2 } })
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={TELAS[1]!}
        telas={TELAS}
        selecao={SELECAO}
        doopUrl={null}
        aoSelecionar={vi.fn()}
      />,
    )
    await pedirAoParceiro()
    const form = pedir.mock.calls[0]![1] as FormData
    expect(Object.fromEntries(form)).toEqual({
      ideiaId: IDEIA,
      telaId: 'tela-2',
      versaoBaseId: 'v-2-3',
      texto: 'Deixar maior',
      elemento: JSON.stringify({
        doopId: 'cta_1',
        seletor: 'body>button:nth-child(1)',
        nome: 'Botão Confirmar',
        texto: 'Confirmar horário',
      }),
    })
  })

  test('mostra a confirmação com a próxima versão', async () => {
    pedir.mockResolvedValue({ enviado: { versao: 4, tela: 2 } })
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={TELAS[1]!}
        telas={TELAS}
        selecao={SELECAO}
        doopUrl={null}
        aoSelecionar={vi.fn()}
      />,
    )
    await pedirAoParceiro()
    expect(
      await screen.findByText('Pedido enviado. A v4 da tela 2 aparece aqui.'),
    ).toBeInTheDocument()
  })

  test('o motivo do erro aparece no inspetor', async () => {
    pedir.mockResolvedValue({ erro: 'Já há um pedido nesta tela; espere o parceiro.' })
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={TELAS[1]!}
        telas={TELAS}
        selecao={SELECAO}
        doopUrl={null}
        aoSelecionar={vi.fn()}
      />,
    )
    await pedirAoParceiro()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Já há um pedido nesta tela; espere o parceiro.',
    )
  })

  test('pedido pendente mostra a espera do parceiro', () => {
    const comPedido = TELAS.map((t) =>
      t.id === 'tela-2'
        ? { ...t, pedido: { estado: 'em_curso' as const, espera: 'O parceiro está pensando…' } }
        : t,
    )
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={comPedido[1]!}
        telas={comPedido}
        selecao={null}
        doopUrl={null}
        aoSelecionar={vi.fn()}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('O parceiro está pensando…')
  })

  test('lista Esta tela com Revisar, Aprovada e Antiga', () => {
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={TELAS[1]!}
        telas={TELAS}
        selecao={null}
        doopUrl={null}
        aoSelecionar={vi.fn()}
      />,
    )
    const lista = screen.getByRole('list', { name: 'Esta tela' })
    const itens = within(lista).getAllByRole('listitem')
    expect(itens.map((i) => i.textContent)).toEqual([
      'v3Campo convênio, botão maiorRevisar',
      'v2Sem motivo da consultaAprovada',
      'v1Primeira propostaAntiga',
    ])
    expect(screen.queryByText('Componentes reutilizáveis')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Revisar v3' })).toHaveAttribute(
      'href',
      `/estudio/${IDEIA}/canvas/tela-2`,
    )
    expect(screen.getByRole('link', { name: 'Comparar com v2' })).toHaveAttribute(
      'href',
      `/estudio/${IDEIA}/canvas/tela-2?a=2&b=3`,
    )
  })

  test('tela só com a aprovada não tem Revisar nem Comparar', () => {
    render(
      <Inspetor
        ideiaId={IDEIA}
        tela={TELAS[0]!}
        telas={TELAS}
        selecao={null}
        doopUrl={null}
        aoSelecionar={vi.fn()}
      />,
    )
    expect(screen.queryByRole('link', { name: /Revisar|Comparar/ })).not.toBeInTheDocument()
  })
})
