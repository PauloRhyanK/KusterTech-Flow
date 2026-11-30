import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/lib/ui/gravador-de-audio', () => ({ GravadorDeAudio: () => null }))
vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  responderAction: vi.fn(async () => ({})),
  liberarWebAction: vi.fn(async () => ({})),
}))

import { responderAction } from '@/app/(app)/estudio/[ideiaId]/actions'
import { Compositor, type PropsDoCompositor } from './compositor'

const PROPS: PropsDoCompositor = {
  ideiaId: 'i-1',
  ferramentasManuais: [],
  desenhos: 'auto',
  webLiberada: true,
  fechada: false,
}

beforeEach(() => vi.mocked(responderAction).mockClear())

describe('chips Diagrama e Desenhar tela (E9)', () => {
  test('chip Diagrama marca a ferramenta no envio em manual', async () => {
    render(
      <Compositor
        {...PROPS}
        desenhos="manual"
        ferramentasManuais={[{ nome: 'diagramas_e_telas', rotulo: 'Diagramas e Canvas' }]}
      />,
    )
    // a ferramenta de desenhos não vira um chip genérico: são os dois chips dela
    expect(screen.queryByRole('button', { name: 'Diagramas e Canvas' })).toBeNull()
    const chip = screen.getByRole('button', { name: 'Diagrama' })
    await userEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Desenhar tela' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.type(screen.getByLabelText('Mensagem'), 'Fluxo do agendamento')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    const form = vi.mocked(responderAction).mock.calls[0]![1]
    expect(form.getAll('ferramentasPedidas')).toEqual(['diagramas_e_telas'])
  })

  test('chip Desenhar tela começa a mensagem no automático', async () => {
    render(<Compositor {...PROPS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Desenhar tela' }))
    const caixa = screen.getByLabelText('Mensagem')
    expect(caixa).toHaveValue('Desenhe a tela ')
    expect(caixa).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Diagrama' }))
    expect(caixa).toHaveValue('Desenhe um diagrama de ')
    await userEvent.type(caixa, 'agendamento')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    const form = vi.mocked(responderAction).mock.calls[0]![1]
    expect(form.get('texto')).toBe('Desenhe um diagrama de agendamento')
    expect(form.getAll('ferramentasPedidas')).toEqual([])
  })

  test('com a ferramenta em Não os chips não aparecem', () => {
    render(<Compositor {...PROPS} desenhos="nao" />)
    expect(screen.queryByRole('button', { name: 'Diagrama' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Desenhar tela' })).toBeNull()
  })
})
