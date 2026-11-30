import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import type { SituacaoDoModelo } from '@/modules/fabrica-operacao/contas'
import { EsperaDoModelo, EtiquetaDoModelo, quandoVolta } from './modelo-escolhido'

const AGORA = new Date('2026-12-01T15:00:00Z') // 12:00 em São Paulo
const CODEX: SituacaoDoModelo = { rotulo: 'Codex · GPT-6.2 Astra', estado: 'livre', voltaEm: null }

describe('modelo escolhido na demanda', () => {
  test('etiqueta mostra executor e modelo', () => {
    render(<EtiquetaDoModelo situacao={CODEX} />)
    expect(screen.getByText('Modelo: Codex · GPT-6.2 Astra')).toBeInTheDocument()
  })

  test('livre, nenhuma faixa', () => {
    const { container } = render(<EsperaDoModelo situacao={CODEX} agora={AGORA} />)
    expect(container).toBeEmptyDOMElement()
  })

  test('sem cota, a faixa diz quando volta e que nada troca', () => {
    const volta = new Date('2026-12-02T12:40:00Z')
    render(
      <EsperaDoModelo situacao={{ ...CODEX, estado: 'sem_cota', voltaEm: volta }} agora={AGORA} />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Esperando a cota do Codex voltar (amanhã, 09:40).',
    )
    expect(screen.getByText(/a Fábrica não troca sozinha/)).toBeInTheDocument()
  })

  test.each([
    ['desligado', 'O Codex está desligado. A demanda espera ele ser ligado.'],
    ['modelo_fora', 'O GPT-6.2 Astra não está mais liberado no Codex. A demanda espera.'],
    ['fora_do_ar', 'O Codex está fora do ar na oficina. A demanda espera ele voltar.'],
  ] as const)('%s tem o texto próprio', (estado, texto) => {
    render(<EsperaDoModelo situacao={{ ...CODEX, estado }} agora={AGORA} />)
    expect(screen.getByRole('status')).toHaveTextContent(texto)
  })

  test('quandoVolta: hoje, amanhã ou a data', () => {
    expect(quandoVolta(new Date('2026-12-01T17:05:00Z'), AGORA)).toBe('hoje, 14:05')
    expect(quandoVolta(new Date('2026-12-03T17:05:00Z'), AGORA)).toBe('03/12, 14:05')
  })
})
