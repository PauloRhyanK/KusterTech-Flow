import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  retomarAoVivoAction: vi.fn(async () => ({})),
}))

import { retomarAoVivoAction } from '@/app/(app)/estudio/[ideiaId]/actions'
import type { AoVivoNaTela } from '@/modules/estudio/queries'
import { BalaoAoVivo } from './balao-ao-vivo'

const AGORA = new Date('2026-12-07T19:03:40.000Z')
const RESPOSTA: NonNullable<AoVivoNaTela['resposta']> = {
  estado: 'Desenhando a tela Núcleo · Pedido de compra',
  texto: 'Comecei pela tela de **Pedido de compra**.',
  passos: [
    { rotulo: 'Leu design-system.md', estado: 'feito' },
    { rotulo: 'Desenhando saida/telas/nucleo-pedido.html', estado: 'em_curso' },
  ],
  iniciadaEm: '2026-12-07T19:02:00.000Z',
  ultimoEventoEm: '2026-12-07T19:03:30.000Z',
  semSinal: false,
}

beforeEach(() => {
  vi.useFakeTimers({ now: AGORA, shouldAdvanceTime: true })
  vi.mocked(retomarAoVivoAction).mockClear()
})
afterEach(() => vi.useRealTimers())

const balao = (r: Partial<typeof RESPOSTA> = {}, atendenteNoAr = true) =>
  render(
    <BalaoAoVivo
      ideiaId="i-1"
      quem="Claude Opus"
      atendenteNoAr={atendenteNoAr}
      resposta={{ ...RESPOSTA, ...r }}
    />,
  )

describe('BalaoAoVivo', () => {
  test('mostra o estado com o tempo, os passos abertos e o texto em markdown', () => {
    const { container } = balao()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Desenhando a tela Núcleo · Pedido de compra · 1 min 40 s',
    )
    expect(container.querySelector('details')!.open).toBe(true)
    expect(container.querySelector('summary')).toHaveTextContent(/^Passos \(2\)$/)
    expect(screen.getByText('Desenhando saida/telas/nucleo-pedido.html')).toBeInTheDocument()
    expect(screen.getByText('Pedido de compra').tagName).toBe('STRONG')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('sem sinal: o aviso e o Retomar', async () => {
    const { container } = balao({ semSinal: true, ultimoEventoEm: '2026-12-07T19:01:00.000Z' })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Sem sinal do parceiro há 2 min. O que ele já escreveu está guardado.',
    )
    expect(container.querySelector('details')!.open).toBe(false)
    expect(container.querySelector('summary')).toHaveTextContent(
      'Passos (2) · último: Desenhando saida/telas/nucleo-pedido.html',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Retomar' }))
    expect(vi.mocked(retomarAoVivoAction).mock.calls[0]![1].get('ideiaId')).toBe('i-1')
  })

  test('sem atendente: "Parceiro fora do ar"', () => {
    balao({}, false)
    expect(screen.getByRole('status')).toHaveTextContent('Parceiro fora do ar')
    expect(screen.queryByText(/1 min 40 s/)).toBeNull()
  })
})
