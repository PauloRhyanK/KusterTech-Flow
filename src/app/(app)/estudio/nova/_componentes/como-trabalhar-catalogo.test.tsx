import { render, screen, within } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/nova/actions', () => ({
  configurarIdeiaAction: vi.fn(async () => ({})),
}))
vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  sessaoAoVivoAction: vi.fn(async () => ({})),
}))

// um catálogo de teste: a tela lê o catálogo, então uma ferramenta nova aparece sem mudar o componente
vi.mock('@/modules/estudio/ferramentas', async (original) => {
  const real = await original<typeof import('@/modules/estudio/ferramentas')>()
  return {
    ...real,
    FERRAMENTAS_DO_PARCEIRO: [
      {
        nome: 'ferramenta_nova',
        rotulo: 'Ferramenta nova',
        ajuda: 'Só para o teste',
        modoPadrao: 'manual',
        naConfiguracao: true,
        perfis: ['parceiro'],
        modos: ['manual', 'nao'],
      },
      {
        nome: 'escondida',
        rotulo: 'Fora da configuração',
        ajuda: 'Não aparece',
        modoPadrao: 'auto',
        naConfiguracao: false,
        perfis: ['parceiro'],
      },
    ],
  }
})

import { ComoTrabalhar } from './como-trabalhar'

describe('Como vamos trabalhar lê o catálogo', () => {
  test('ferramenta nova no catálogo aparece em "Como vamos trabalhar" sem mudar o componente', () => {
    render(
      <ComoTrabalhar
        ideia={{
          id: 'i-1',
          origem: 'ideia',
          estado: 'explorando',
          projetoId: null,
          parceiro: 'claude:opus',
          autonomiaDoPlanejamento: 'assistido',
          aprovacaoVisual: 'cada_tela',
          nivelDeExecucao: 'aprovar_desenho',
          escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
          ferramentas: { ferramenta_nova: 'manual' } as never,
          pedidoDoCliente: false,
          pedidoDoClienteFixo: false,
        }}
        clientes={[]}
        projetos={[]}
        parceiros={[
          { valor: 'claude:opus', rotulo: 'Claude Code · Opus', ajuda: 'x', ligado: true },
        ]}
      />,
    )
    const grupo = screen.getByRole('radiogroup', { name: 'Ferramenta nova' })
    expect(screen.getByText('Só para o teste')).toBeInTheDocument()
    expect(within(grupo).getByRole('radio', { name: 'Manual' })).toBeChecked()
    expect(within(grupo).queryByRole('radio', { name: 'Auto' })).toBeNull()
    expect(screen.queryByText('Fora da configuração')).toBeNull()
  })
})
