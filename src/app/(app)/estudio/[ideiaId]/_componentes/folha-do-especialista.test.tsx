import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  pedirEspecialistaAction: vi.fn(async () => ({ enviadoEm: 1 })),
  cancelarEspecialistaAction: vi.fn(async () => ({})),
}))

import {
  cancelarEspecialistaAction,
  pedirEspecialistaAction,
} from '@/app/(app)/estudio/[ideiaId]/actions'
import type { TelaDaConversa } from '@/modules/estudio/queries'
import { ChamarEspecialista, PedidoNaFilaLinha } from './folha-do-especialista'

const ID = '11111111-1111-4111-8111-111111111111'

const ESPECIALISTAS: TelaDaConversa['especialistas'] = {
  papeis: [
    { valor: 'seguranca', rotulo: 'Segurança', ajuda: 'Dados, acesso, riscos' },
    { valor: 'dados', rotulo: 'Dados', ajuda: 'Banco, relatórios' },
    { valor: 'interface', rotulo: 'Interface', ajuda: 'Telas, uso no celular' },
    { valor: 'segunda_opiniao', rotulo: 'Segunda opinião', ajuda: 'Revê a proposta toda' },
  ],
  modelos: [
    { valor: 'claude:sonnet', rotulo: 'Claude · Sonnet', nota: 'Padrão', ligado: true },
    { valor: 'claude:opus', rotulo: 'Claude · Opus', nota: 'Mais cuidadoso', ligado: true },
    { valor: 'codex', rotulo: 'Codex · GPT', nota: 'Conta desligada', ligado: false },
    { valor: 'agy', rotulo: 'Antigravity · Gemini', nota: 'Conta desligada', ligado: false },
  ],
  padrao: 'claude:sonnet',
  fila: [],
}

afterEach(() => vi.clearAllMocks())

async function abrir() {
  render(<ChamarEspecialista ideiaId={ID} especialistas={ESPECIALISTAS} />)
  await userEvent.click(screen.getByRole('button', { name: 'Especialista' }))
  return screen.getByRole('dialog')
}

describe('folha do especialista (E12, desenho 9 A)', () => {
  test('folha: Sonnet vem marcado; Codex desligado com "Conta desligada"', async () => {
    await abrir()
    expect(screen.getByText('Chamar especialista')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Claude · Sonnet/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Segurança/ })).toBeChecked()
    const codex = screen.getByRole('radio', { name: /Codex · GPT/ })
    expect(codex).toBeDisabled()
    expect(codex.closest('label')).toHaveTextContent('Conta desligada')
  })

  test('Chamar envia o papel, o modelo e a pergunta e fecha a folha', async () => {
    await abrir()
    await userEvent.click(screen.getByRole('radio', { name: /^Dados/ }))
    await userEvent.click(screen.getByRole('radio', { name: /Claude · Opus/ }))
    await userEvent.type(screen.getByLabelText('O que perguntar (opcional)'), 'E o relatório?')
    await userEvent.click(screen.getByRole('button', { name: 'Chamar' }))
    await waitFor(() => expect(pedirEspecialistaAction).toHaveBeenCalled())
    const form = vi.mocked(pedirEspecialistaAction).mock.calls[0]![1]
    expect(Object.fromEntries(form)).toEqual({
      ideiaId: ID,
      papel: 'dados',
      modelo: 'claude:opus',
      pergunta: 'E o relatório?',
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  test('folha sem papel não envia', async () => {
    render(<ChamarEspecialista ideiaId={ID} especialistas={{ ...ESPECIALISTAS, papeis: [] }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Especialista' }))
    expect(screen.getByRole('button', { name: 'Chamar' })).toBeDisabled()
  })

  test('sem conta ligada, Chamar fica desligado', async () => {
    render(<ChamarEspecialista ideiaId={ID} especialistas={{ ...ESPECIALISTAS, padrao: null }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Especialista' }))
    expect(screen.getByRole('button', { name: 'Chamar' })).toBeDisabled()
    expect(screen.getByText('Nenhuma conta ligada responde agora.')).toBeInTheDocument()
  })
})

describe('pedido na fila', () => {
  test('pedido aberto mostra "está na fila" e Cancelar', async () => {
    render(
      <PedidoNaFilaLinha
        ideiaId={ID}
        p={{ id: 'p1', papel: 'seguranca', rotulo: 'Especialista em segurança', estado: 'aberto' }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('Especialista em segurança está na fila…')
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(cancelarEspecialistaAction).toHaveBeenCalled())
    const form = vi.mocked(cancelarEspecialistaAction).mock.calls[0]![1]
    expect(form.get('pedidoId')).toBe('p1')
  })

  test('pedido em curso não se cancela', () => {
    render(
      <PedidoNaFilaLinha
        ideiaId={ID}
        p={{ id: 'p1', papel: 'critico', rotulo: 'Crítico', estado: 'em_curso' }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('Crítico está respondendo…')
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull()
  })
})
