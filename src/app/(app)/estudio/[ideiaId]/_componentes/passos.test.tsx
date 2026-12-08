import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { Passos, resumoDosPassos } from './passos'

const PASSOS = [
  { rotulo: 'Leu 02-canvas/01-design/design-system.md', estado: 'feito' as const },
  { rotulo: 'Leu 02-canvas/02-inventario/SUP.md', estado: 'feito' as const },
  { rotulo: 'Leu 02-canvas/03-jornadas/navegacao.md', estado: 'feito' as const },
  { rotulo: 'Propôs a decisão "Pedido de compra abre pelo fornecedor"', estado: 'feito' as const },
  { rotulo: 'Desenhou saida/telas/nucleo-pedido.html', estado: 'feito' as const },
  { rotulo: 'Publicou no Canvas: Núcleo · Pedido de compra (v1)', estado: 'feito' as const },
]

describe('resumoDosPassos', () => {
  test('conta leituras, telas e decisões pelo prefixo do rótulo', () => {
    expect(resumoDosPassos(PASSOS)).toBe('leu 3 arquivos, desenhou 1 tela, propôs 1 decisão')
  })

  test('só o que aconteceu, no plural certo', () => {
    expect(
      resumoDosPassos([
        { rotulo: 'Leu a.md', estado: 'feito' },
        { rotulo: 'Propôs a decisão "x"', estado: 'feito' },
        { rotulo: 'Propôs a decisão "y"', estado: 'feito' },
      ]),
    ).toBe('leu 1 arquivo, propôs 2 decisões')
    // sem publicar no Canvas, a tela desenhada conta pelo "Desenhou"
    expect(resumoDosPassos([{ rotulo: 'Desenhando a tela X', estado: 'em_curso' }])).toBe(
      'desenhou 1 tela',
    )
    expect(resumoDosPassos([{ rotulo: 'Chamou: Segurança', estado: 'feito' }])).toBe('')
  })
})

describe('Passos', () => {
  test('na mensagem gravada, o resumo fica recolhido com a contagem', () => {
    const { container } = render(<Passos passos={PASSOS} />)
    const detalhes = container.querySelector('details')!
    expect(detalhes.open).toBe(false)
    expect(screen.getByText(/^Passos \(6\)/)).toHaveTextContent(
      'Passos (6) · leu 3 arquivos, desenhou 1 tela, propôs 1 decisão',
    )
  })

  test('aberto ao vivo, com o passo em curso destacado', () => {
    const { container } = render(
      <Passos
        aberto
        detalhe={null}
        passos={[
          { rotulo: 'Leu a.md', estado: 'feito' },
          { rotulo: 'Desenhando saida/telas/x.html', estado: 'em_curso' },
        ]}
      />,
    )
    expect(container.querySelector('details')!.open).toBe(true)
    expect(container.querySelector('summary')).toHaveTextContent(/^Passos \(2\)$/)
    expect(screen.getByText('Desenhando saida/telas/x.html').closest('li')).toHaveAttribute(
      'data-estado',
      'em_curso',
    )
  })

  test('sem sinal, o resumo diz o último passo', () => {
    const { container } = render(
      <Passos detalhe="ultimo" passos={[{ rotulo: 'Desenhando x.html', estado: 'em_curso' }]} />,
    )
    expect(container.querySelector('summary')).toHaveTextContent(
      'Passos (1) · último: Desenhando x.html',
    )
  })
})
