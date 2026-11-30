import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { CartaoDeOpcao } from './cartao-de-opcao'

describe('CartaoDeOpcao', () => {
  test('clicar no cartão marca a opção', async () => {
    render(
      <CartaoDeOpcao
        tipo="radio"
        nome="parceiro"
        valor="claude:sonnet"
        titulo="Claude Code · Sonnet"
        ajuda="Mais rápido."
        marcado={false}
      />,
    )
    await userEvent.click(screen.getByText('Claude Code · Sonnet'))
    expect(screen.getByRole('radio', { name: /Claude Code · Sonnet/ })).toBeChecked()
  })

  test('desabilitado não marca e mostra o selo', async () => {
    render(
      <CartaoDeOpcao
        tipo="radio"
        nome="parceiro"
        valor="codex:gpt"
        titulo="Codex · GPT"
        ajuda="Conta desligada em Contas e cotas."
        selo={{ texto: 'Desligado', tom: 'neutro' }}
        desabilitado
        marcado={false}
      />,
    )
    const radio = screen.getByRole('radio', { name: /Codex · GPT/ })
    expect(radio).toBeDisabled()
    await userEvent.click(screen.getByText('Codex · GPT'))
    expect(radio).not.toBeChecked()
    expect(screen.getByText('Desligado')).toBeInTheDocument()
  })

  test('checkbox marcado e desabilitado continua marcado', () => {
    render(
      <CartaoDeOpcao
        tipo="checkbox"
        nome="conversa"
        valor="sim"
        titulo="O que eu mandar"
        ajuda="Conversa, anexos e áudios."
        desabilitado
        marcado
      />,
    )
    const caixa = screen.getByRole('checkbox', { name: /O que eu mandar/ })
    expect(caixa).toBeChecked()
    expect(caixa).toBeDisabled()
  })
})
