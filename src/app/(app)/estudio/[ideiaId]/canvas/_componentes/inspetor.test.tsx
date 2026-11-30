import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { TELAS } from './dados-de-teste'
import { Inspetor } from './inspetor'

const DOOP = 'https://oficina.exemplo.invalid:8445/c/cnv_exemplo'

describe('Inspetor', () => {
  test('sem seleção pede o toque; com Doop oferece o link do elemento', () => {
    render(
      <Inspetor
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
      seletor: '',
      nome: 'Elemento do Doop',
      texto: '',
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('selecionado mostra o nome, a tela, a caixa e o botão ainda desabilitado', () => {
    render(
      <Inspetor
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

  test('lista Esta tela com Revisar, Aprovada e Antiga', () => {
    render(
      <Inspetor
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
    expect(screen.queryByRole('link', { name: /Revisar v3|Comparar/ })).not.toBeInTheDocument()
  })
})
