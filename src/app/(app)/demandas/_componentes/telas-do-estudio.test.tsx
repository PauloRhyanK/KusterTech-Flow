import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { TelasDoEstudio } from './telas-do-estudio'

const D = '11111111-1111-4111-8111-111111111111'
const V1 = '22222222-2222-4222-8222-222222222222'
const V2 = '33333333-3333-4333-8333-333333333333'

describe('TelasDoEstudio', () => {
  test('mostra cada tela aprovada ("Tela N · nome · vM") num quadro isolado sem scripts', () => {
    render(
      <TelasDoEstudio
        demandaId={D}
        telas={[
          {
            versaoId: V1,
            posicao: 1,
            nome: 'Escolher horário',
            numero: 2,
            largura: 1440,
            altura: 900,
          },
          { versaoId: V2, posicao: 2, nome: 'Seus dados', numero: 1, largura: 390, altura: 844 },
        ]}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Desenho' })).toBeInTheDocument()
    expect(
      screen.getByText('Telas aprovadas no Estúdio. É protótipo, não código pronto.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Tela 1 · Escolher horário · v2')).toBeInTheDocument()
    expect(screen.getByText('Tela 2 · Seus dados · v1')).toBeInTheDocument()
    const quadro = screen.getByTitle('Tela 1 · Escolher horário · v2')
    expect(quadro.tagName).toBe('IFRAME')
    expect(quadro.getAttribute('sandbox')).toBe('')
    expect(quadro.getAttribute('src')).toContain(`/demandas/${D}/telas/${V1}`)
  })
})
