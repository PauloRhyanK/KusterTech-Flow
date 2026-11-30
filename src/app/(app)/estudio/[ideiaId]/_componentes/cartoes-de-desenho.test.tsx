import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { CartoesDeDesenho } from './cartoes-de-desenho'

const ID = '11111111-1111-4111-8111-111111111111'
const MATERIAL = '22222222-2222-4222-8222-222222222222'

describe('cartões de desenho na conversa (E9)', () => {
  test('cartão do Canvas com as contagens', () => {
    render(
      <CartoesDeDesenho
        ideiaId={ID}
        desenhos={{ telas: 2, diagramas: [] }}
        canvas={{ telas: 4, aprovadas: 3, emRevisao: 1, versao: 3 }}
      />,
    )
    const link = screen.getByRole('link', { name: /Canvas · 4 telas · v3/ })
    expect(link).toHaveAttribute('href', `/estudio/${ID}/canvas`)
    expect(link).toHaveTextContent('3 aprovadas, 1 em revisão')
  })

  test('cartão do diagrama abre em nova aba com rel noopener', () => {
    render(
      <CartoesDeDesenho
        ideiaId={ID}
        desenhos={{
          telas: 0,
          diagramas: [{ materialId: MATERIAL, titulo: 'Diagrama da jornada' }],
        }}
        canvas={null}
      />,
    )
    const link = screen.getByRole('link', { name: /Diagrama da jornada/ })
    expect(link).toHaveAttribute('href', `/estudio/${ID}/materiais/${MATERIAL}`)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    expect(link).toHaveTextContent('Archify')
    expect(screen.queryByRole('link', { name: /Canvas/ })).toBeNull()
  })

  test('sem telas nem diagramas não mostra nada', () => {
    const { container } = render(
      <CartoesDeDesenho ideiaId={ID} desenhos={{ telas: 0, diagramas: [] }} canvas={null} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
