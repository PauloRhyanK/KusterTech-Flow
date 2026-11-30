import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { CartaoDaCuradoria } from './cartao-da-curadoria'
import { FormularioDaFonte } from './formulario-da-fonte'
import { RemoverFonte } from './remover-fonte'

vi.mock('../actions', () => ({
  adicionarTextoAction: vi.fn(),
  removerFonteAction: vi.fn(),
  decidirItemAction: vi.fn(),
}))

const item = {
  id: 'i1',
  titulo: 'Quem pode ver reuniões',
  resumo: 'Só o responsável.',
  tipo: 'regra',
  situacao: 'contestado',
  versao: '1',
  aprovadoEm: null,
  atualizadoEm: new Date('2026-12-01'),
  evidencias: 0,
}

describe('telas do Conhecimento', () => {
  test('curadoria: contestado sem fonte explica e oferece confirmar ou arquivar; quem só lê não vê botões', () => {
    const { rerender } = render(<CartaoDaCuradoria item={item} podeCurar />)
    expect(screen.getByText(/evidência dele saiu/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirmar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Arquivar' })).toBeInTheDocument()
    rerender(
      <CartaoDaCuradoria item={{ ...item, situacao: 'proposta', evidencias: 1 }} podeCurar />,
    )
    expect(screen.getByRole('button', { name: 'Rejeitar' })).toBeInTheDocument()
    rerender(<CartaoDaCuradoria item={item} podeCurar={false} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('remover fonte pede o motivo antes', () => {
    render(<RemoverFonte fonteId="f1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }))
    expect(screen.getByRole('textbox', { name: 'Por que a fonte sai' })).toBeRequired()
    expect(screen.getByRole('button', { name: 'Remover de vez' })).toBeInTheDocument()
  })

  test('nova fonte: título, projeto, classificação, autorização e texto ou arquivo', () => {
    render(<FormularioDaFonte projetos={[{ id: 'p1', nome: 'Portal' }]} />)
    const form = screen.getByRole('form', { name: 'Adicionar fonte' })
    expect(form).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Título' })).toBeRequired()
    expect(screen.getByRole('combobox', { name: 'Projeto' })).toBeRequired()
    expect(screen.getByRole('checkbox', { name: /autorização/ })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Ou cole o texto' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Restrita/ })).toBeInTheDocument()
  })
})
