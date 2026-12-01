import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const aprovar = vi.fn()
const manter = vi.fn()
vi.mock('@/app/(app)/estudio/[ideiaId]/canvas/[telaId]/actions', () => ({
  aprovarVersaoAction: (...a: unknown[]) => aprovar(...a),
  manterVersaoAction: (...a: unknown[]) => manter(...a),
}))

import type { ComparacaoNaTela } from '@/modules/estudio/canvas-queries'
import { Comparar } from './comparar'

const IDEIA = '11111111-1111-4111-8111-111111111111'

const dados = (extra: Partial<ComparacaoNaTela> = {}): ComparacaoNaTela => ({
  ideiaId: IDEIA,
  canvasTitulo: 'Agenda online',
  tela: { id: 'tela-2', n: 2, nome: 'Seus dados', largura: 390, altura: 844 },
  a: { id: 'v-2', numero: 2, estado: 'aprovada', rotulo: 'Aprovada em 28/11', marcar: [] },
  b: {
    id: 'v-3',
    numero: 3,
    estado: 'proposta',
    rotulo: 'Proposta',
    autor: 'parceiro',
    observacao: null,
    marcar: ['convenio', 'confirmar'],
    mudancas: [
      { sinal: '+', texto: 'Campo "Convênio", opcional', doPedido: true },
      { sinal: '~', texto: 'Botão maior, texto "Confirmar horário"', doPedido: false },
    ],
  },
  aprovada: 2,
  avisoDeAprovada: 'Esta tela já estava aprovada na v2. A v3 só vale depois do seu ok.',
  podeAprovar: { ok: true },
  podeManter: true,
  ...extra,
})

beforeEach(() => {
  aprovar.mockReset()
  manter.mockReset()
})

describe('Comparar versões (tela 5)', () => {
  test('mostra os dois lados com os rótulos e as diferenças marcadas', () => {
    render(<Comparar dados={dados()} />)
    expect(screen.getByText('Canvas · Agenda online')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Tela 2 · Seus dados' })).toBeInTheDocument()
    expect(screen.getByText('Aprovada em 28/11')).toBeInTheDocument()
    expect(screen.getByText('Proposta')).toBeInTheDocument()
    const quadros = screen.getAllByTitle(/^v\d · /)
    expect(quadros.map((q) => q.getAttribute('src'))).toEqual([
      `/estudio/${IDEIA}/canvas/versoes/v-2/html?modo=ver`,
      `/estudio/${IDEIA}/canvas/versoes/v-3/html?modo=ver&marcar=convenio%2Cconfirmar`,
    ])
    for (const q of quadros) expect(q.getAttribute('sandbox')).toBe('')
    expect(screen.getByRole('link', { name: 'Voltar ao Canvas' })).toHaveAttribute(
      'href',
      `/estudio/${IDEIA}/canvas?tela=tela-2`,
    )
  })

  test('lista as mudanças com "seu pedido"', () => {
    render(<Comparar dados={dados()} />)
    const itens = screen.getAllByRole('listitem')
    expect(itens.map((i) => i.textContent)).toEqual([
      '+Campo "Convênio", opcionalseu pedido',
      '~Botão maior, texto "Confirmar horário"',
    ])
  })

  test('alerta quando já havia aprovada', () => {
    render(<Comparar dados={dados()} />)
    expect(screen.getByRole('note')).toHaveTextContent(
      'Esta tela já estava aprovada na v2. A v3 só vale depois do seu ok.',
    )
    render(<Comparar dados={dados({ avisoDeAprovada: null })} />)
    expect(screen.getAllByRole('note')).toHaveLength(1)
  })

  test('Manter só com aprovada', () => {
    const { unmount } = render(<Comparar dados={dados()} />)
    expect(screen.getByRole('button', { name: 'Manter a v2' })).toBeInTheDocument()
    unmount()
    render(<Comparar dados={dados({ podeManter: false, aprovada: null, avisoDeAprovada: null })} />)
    expect(screen.queryByRole('button', { name: /Manter/ })).not.toBeInTheDocument()
  })

  test('edição do Doop mostra a nota no lugar da lista', () => {
    const d = dados()
    render(<Comparar dados={{ ...d, b: { ...d.b, autor: 'dono_no_doop', mudancas: [] } }} />)
    expect(screen.getByText('Editada por você no Doop')).toBeInTheDocument()
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
  })

  test('aprovar envia a versão e confirma', async () => {
    aprovar.mockResolvedValue({ feito: 'v3 aprovada.' })
    render(<Comparar dados={dados()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar a v3' }))
    await waitFor(() => expect(aprovar).toHaveBeenCalled())
    expect(Object.fromEntries(aprovar.mock.calls[0]![1] as FormData)).toEqual({
      ideiaId: IDEIA,
      versaoId: 'v-3',
    })
    expect(await screen.findByText('v3 aprovada.')).toBeInTheDocument()
  })

  test('sem poder aprovar mostra o motivo e não o botão', () => {
    render(
      <Comparar
        dados={dados({ podeAprovar: { ok: false, motivo: 'Há uma versão mais nova desta tela.' } })}
      />,
    )
    expect(screen.queryByRole('button', { name: /Aprovar/ })).not.toBeInTheDocument()
    expect(screen.getByText('Há uma versão mais nova desta tela.')).toBeInTheDocument()
  })

  test('versão já decidida não mostra motivo nem botão', () => {
    const d = dados()
    render(
      <Comparar
        dados={{
          ...d,
          b: { ...d.b, estado: 'aprovada', rotulo: 'Aprovada em 30/11' },
          podeAprovar: { ok: false, motivo: 'Só uma versão proposta pode ser aprovada.' },
          podeManter: false,
          avisoDeAprovada: null,
        }}
      />,
    )
    expect(screen.queryByText('Só uma versão proposta pode ser aprovada.')).not.toBeInTheDocument()
  })

  test('Pedir outra mudança volta ao Canvas com a tela escolhida', () => {
    render(<Comparar dados={dados()} />)
    expect(screen.getByRole('link', { name: 'Pedir outra mudança' })).toHaveAttribute(
      'href',
      `/estudio/${IDEIA}/canvas?tela=tela-2`,
    )
  })
})
