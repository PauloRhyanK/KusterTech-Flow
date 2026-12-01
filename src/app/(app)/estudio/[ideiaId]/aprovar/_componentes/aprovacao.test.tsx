import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/[ideiaId]/aprovar/actions', () => ({
  aprovarPlanoMestreAction: vi.fn(async () => ({})),
}))

import { aprovarPlanoMestreAction } from '@/app/(app)/estudio/[ideiaId]/aprovar/actions'
import type { AprovacaoNaTela } from '@/modules/estudio/plano-mestre-queries'
import { Aprovacao } from './aprovacao'

const ID = '11111111-1111-4111-8111-111111111111'
const HASH = 'a'.repeat(64)

const PROTOTIPO: AprovacaoNaTela = {
  ideia: { id: ID, titulo: 'Agenda online da Clínica Exemplo' },
  conferencias: [
    {
      texto: '6 decisões aprovadas',
      detalhe: '1 pendência fecha antes da demanda 4',
      tom: 'ok',
      href: `/estudio/${ID}`,
    },
    {
      texto: '4 de 4 desenhos aprovados',
      detalhe: 'É protótipo, não código pronto',
      tom: 'ok',
      href: `/estudio/${ID}/canvas`,
    },
    {
      texto: 'Plano mestre com 4 demandas',
      detalhe: '13 critérios de aceite',
      tom: 'ok',
      href: `/estudio/${ID}/plano`,
    },
    {
      texto: 'Crítico: nenhum bloqueador',
      detalhe: '2 riscos aceitos por você',
      tom: 'warn',
      href: `/estudio/${ID}/critica`,
    },
  ],
  quemFaz: {
    implementacao: 'Claude · Sonnet',
    revisao: 'Independente, pela regra de sempre',
    cota: 'Espera e avisa. Nada troca sozinho.',
  },
  pedidoDoCliente: false,
  botao: 'Aprovar e liberar a demanda 1',
  depois: 'As demandas 2 e 3 começam sozinhas quando a 1 estiver no ar.',
  revisao: { id: '22222222-2222-4222-8222-222222222222', hash: HASH },
  pode: { ok: true },
  aprovado: null,
}

beforeEach(() => {
  vi.mocked(aprovarPlanoMestreAction).mockClear()
})

describe('Aprovacao (tela 8)', () => {
  test('conferências e botão do protótipo; aprovar manda a versão e o hash vistos', async () => {
    render(<Aprovacao tela={PROTOTIPO} />)
    expect(screen.getByText('Agenda online da Clínica Exemplo')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Aprovar o plano' })).toBeInTheDocument()
    const lista = within(screen.getByRole('list', { name: 'Conferências' }))
    const itens = lista.getAllByRole('listitem')
    expect(itens).toHaveLength(4)
    expect(within(itens[0]!).getByText('6 decisões aprovadas')).toBeInTheDocument()
    expect(within(itens[0]!).getByText('1 pendência fecha antes da demanda 4')).toBeInTheDocument()
    expect(within(itens[3]!).getByRole('link', { name: /Ver/ })).toHaveAttribute(
      'href',
      `/estudio/${ID}/critica`,
    )
    const quem = within(screen.getByRole('table', { name: 'Quem faz' }))
    expect(quem.getByText('Implementação')).toBeInTheDocument()
    expect(quem.getByText('Claude · Sonnet')).toBeInTheDocument()
    expect(quem.getByText('Se a cota acabar')).toBeInTheDocument()
    expect(quem.getByText('Espera e avisa. Nada troca sozinho.')).toBeInTheDocument()
    expect(
      screen.getByText('As demandas 2 e 3 começam sozinhas quando a 1 estiver no ar.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Ideia de cliente')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Aprovar e liberar a demanda 1' }))
    await waitFor(() => expect(aprovarPlanoMestreAction).toHaveBeenCalled())
    const form = vi.mocked(aprovarPlanoMestreAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('ideiaId')).toBe(ID)
    expect(form.get('revisaoId')).toBe(PROTOTIPO.revisao.id)
    expect(form.get('hash')).toBe(HASH)
  })

  test('pedido de cliente mostra a linha com "Mudar"', () => {
    render(<Aprovacao tela={{ ...PROTOTIPO, pedidoDoCliente: true }} />)
    const linha = screen.getByText('Ideia de cliente').closest('li')!
    expect(
      within(linha).getByText('Cada demanda passa por você antes de começar.'),
    ).toBeInTheDocument()
    expect(within(linha).getByRole('link', { name: /Mudar/ })).toHaveAttribute(
      'href',
      `/estudio/nova?ideia=${ID}`,
    )
  })

  test('aprovado mostra o bloco de sucesso e esconde o botão', () => {
    render(
      <Aprovacao
        tela={{
          ...PROTOTIPO,
          aprovado: { demandas: 4 },
          pode: { ok: false, motivo: 'Este plano já foi aprovado.' },
        }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Aprovado. A Fábrica recebeu a demanda 1 com as decisões, os desenhos e os critérios.',
    )
    expect(
      screen.getByText('O Canvas continua aberto para as próximas evoluções.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Aprovar/ })).toBeNull()
  })

  test('motivo quando não pode', () => {
    render(
      <Aprovacao
        tela={{
          ...PROTOTIPO,
          pode: { ok: false, motivo: 'Decida os importantes: corrigir ou aceitar como risco.' },
        }}
      />,
    )
    expect(screen.getByRole('button', { name: 'Aprovar e liberar a demanda 1' })).toBeDisabled()
    expect(
      screen.getByText('Decida os importantes: corrigir ou aceitar como risco.'),
    ).toBeInTheDocument()
  })
})
