import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { TocadorDoTrecho, tempoDoTrecho } from './tocador-do-trecho'

const TRECHO = { revisaoId: 'rev-1', inicioSeg: 840, fimSeg: 900, texto: 'Retorno.', audio: true }

describe('TocadorDoTrecho', () => {
  test('tempo do trecho: início e fim; sem fim, só o início; sem início, nada', () => {
    expect(tempoDoTrecho(TRECHO)).toBe('14:00 – 15:00')
    expect(tempoDoTrecho({ inicioSeg: 840, fimSeg: null })).toBe('14:00')
    expect(tempoDoTrecho({ inicioSeg: null, fimSeg: 900 })).toBeNull()
  })

  test('com o original guardado, o botão de ouvir aponta para a rota de áudio do K2', () => {
    const { container } = render(<TocadorDoTrecho trecho={TRECHO} rotulo="Ouvir a reunião" />)
    expect(screen.getByRole('button', { name: 'Ouvir a reunião' })).toBeInTheDocument()
    expect(container.querySelector('audio')).toHaveAttribute(
      'src',
      '/api/conhecimento/revisoes/rev-1/audio',
    )
  })

  test('sem o original, fica o minuto e o aviso', () => {
    render(<TocadorDoTrecho trecho={{ ...TRECHO, audio: false }} />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('o áudio original já foi apagado')).toBeInTheDocument()
  })
})
