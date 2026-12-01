import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { FolhaCurta } from './folha-curta'

describe('FolhaCurta', () => {
  test('aberta mostra o rótulo, o título e o conteúdo num diálogo', () => {
    render(
      <FolhaCurta aberta aoMudar={() => {}} rotulo="Importante" titulo="Aceitar como risco?">
        <p>conteúdo</p>
      </FolhaCurta>,
    )
    const folha = screen.getByRole('dialog')
    expect(folha).toHaveTextContent('Importante')
    expect(screen.getByText('Aceitar como risco?')).toBeInTheDocument()
    expect(screen.getByText('conteúdo')).toBeInTheDocument()
  })

  test('fechada não mostra nada', () => {
    render(
      <FolhaCurta aberta={false} aoMudar={() => {}} titulo="Chamar especialista">
        <p>conteúdo</p>
      </FolhaCurta>,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
