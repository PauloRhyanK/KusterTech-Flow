import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { CitacaoDaFonte, SeletorDeReuniao, type ReuniaoNaLista } from './anexar-reuniao'

const PRONTA: ReuniaoNaLista = {
  id: 'r1',
  titulo: 'Reunião com a clínica',
  data: new Date('2026-11-12T13:00:00Z'),
  duracaoSeg: 1200,
  pronta: true,
  itens: 3,
}
const DA_NOITE: ReuniaoNaLista = {
  ...PRONTA,
  id: 'r2',
  titulo: 'Reunião de 20/11',
  pronta: false,
  itens: 0,
}

describe('SeletorDeReuniao', () => {
  test('reunião não pronta aparece desligada com "ainda não transcrita"', () => {
    render(
      <SeletorDeReuniao reunioes={[PRONTA, DA_NOITE]} onEscolher={vi.fn()} onFechar={vi.fn()} />,
    )
    const desligada = screen.getByRole('button', { name: /Reunião de 20\/11/ })
    expect(desligada).toBeDisabled()
    expect(desligada).toHaveAttribute('title', expect.stringMatching(/ainda não transcrita/i))
    // o que o "Planejar comigo" mostrava continua igual
    expect(desligada).toHaveTextContent('transcreve à noite')
    expect(screen.getByRole('button', { name: /Reunião com a clínica/ })).toHaveTextContent(
      '12/11 · 20 min · 3 itens',
    )
  })

  test('escolher uma reunião pronta devolve a reunião; Esc fecha', async () => {
    const onEscolher = vi.fn()
    const onFechar = vi.fn()
    render(<SeletorDeReuniao reunioes={[PRONTA]} onEscolher={onEscolher} onFechar={onFechar} />)
    await userEvent.click(screen.getByRole('button', { name: /Reunião com a clínica/ }))
    expect(onEscolher).toHaveBeenCalledWith(PRONTA)
    await userEvent.keyboard('{Escape}')
    expect(onFechar).toHaveBeenCalled()
  })
})

describe('CitacaoDaFonte', () => {
  test('mostra "reunião 12/11 · min 14" e, ao tocar, o trecho daquele minuto', async () => {
    render(
      <CitacaoDaFonte
        rotulo="reunião 12/11 · min 14"
        trecho={{
          revisaoId: 'rev-1',
          inicioSeg: 840,
          fimSeg: 900,
          texto: 'Retorno só até 30 dias da consulta.',
          audio: true,
        }}
      />,
    )
    const fonte = screen.getByRole('button', { name: 'reunião 12/11 · min 14' })
    expect(fonte).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Retorno só até 30 dias da consulta.')).toBeNull()
    await userEvent.click(fonte)
    expect(fonte).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Retorno só até 30 dias da consulta.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ouvir reunião 12/11 · min 14' })).toBeInTheDocument()
  })

  test('sem trecho é só o rótulo', () => {
    render(<CitacaoDaFonte rotulo="documento 12/11" trecho={null} />)
    expect(screen.getByText('documento 12/11')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
