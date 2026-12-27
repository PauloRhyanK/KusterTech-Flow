import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { RevogarSistema } from './acoes-do-sistema'

test('revogar avisa que não tem volta, que duplica tickets e que o token se troca no formulário', () => {
  render(<RevogarSistema sistemaId="s1" action={async () => ({})} />)
  const aviso = screen.getByText(/Revogar não tem volta/)
  expect(aviso).toHaveTextContent('os tickets e as tarefas ficam duplicados')
  expect(aviso).toHaveTextContent('Para trocar o token, salve o novo no formulário acima')
})
