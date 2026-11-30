import { render, screen, within } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { OndeEntraAMudanca } from './onde-entra-a-mudanca'

vi.mock('@/app/(app)/fabrica/planejar/[demandaId]/actions', () => ({
  aprovarVersaoAction: vi.fn(),
  responderAction: vi.fn(),
}))

const mudanca = {
  numero: 5,
  pendente: true,
  aprovar: { revisaoId: 'r5', hash: 'a'.repeat(64), numero: 5 },
  quadro: {
    resumo: 'Entra na etapa 3, que ainda não começou, e cria a etapa 5.',
    etapas: [
      { chave: 'dados', nome: 'Dados do relatório', marca: 'pronta' as const },
      { chave: 'envio', nome: 'Envio', marca: 'muda' as const },
      { chave: 'pdf', nome: 'Pdf', marca: 'nova' as const },
      { chave: 'cabecalho', nome: 'Cabecalho', marca: 'segurada' as const },
    ],
  },
}

describe('OndeEntraAMudanca', () => {
  test('mostra o resumo, a marca de cada etapa e o botão de aprovar a versão', () => {
    render(<OndeEntraAMudanca demandaId="d1" mudanca={mudanca} podeAgir />)
    const quadro = screen.getByRole('region', { name: 'Onde entra a mudança' })
    expect(quadro).toHaveTextContent('Entra na etapa 3')
    const linhas = within(quadro).getAllByRole('listitem')
    expect(linhas.map((l) => l.textContent)).toEqual([
      expect.stringContaining('pronta'),
      expect.stringContaining('muda'),
      expect.stringContaining('nova'),
      expect.stringContaining('espera a sua aprovação'),
    ])
    expect(
      within(quadro).getByRole('button', { name: 'Aprovar a versão 5 e continuar' }),
    ).toBeInTheDocument()
  })

  test('mudança já aprovada não pede nada; quem só lê não vê o botão', () => {
    render(
      <OndeEntraAMudanca
        demandaId="d1"
        mudanca={{ ...mudanca, pendente: false, aprovar: null }}
        podeAgir
      />,
    )
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText(/aprovada/i)).toBeInTheDocument()
  })
})
