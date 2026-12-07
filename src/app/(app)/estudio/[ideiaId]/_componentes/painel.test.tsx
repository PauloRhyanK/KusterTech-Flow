import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  responderAction: vi.fn(async () => ({})),
  decidirAction: vi.fn(async () => ({})),
  resolverAction: vi.fn(async () => ({})),
  liberarWebAction: vi.fn(async () => ({})),
}))

import { decidirAction, resolverAction } from '@/app/(app)/estudio/[ideiaId]/actions'
import type { TelaDaConversa } from '@/modules/estudio/queries'
import { Painel, resumoDoRegistro } from './painel'

const PAINEL: TelaDaConversa['painel'] = {
  decisoes: [
    {
      id: 'd1',
      texto: 'Paciente marca sem criar conta.',
      selo: { texto: 'Aprovada', tom: 'sucesso' },
      detalhe: 'você · 09:20',
      decidir: false,
      resolver: false,
    },
    {
      id: 'd2',
      texto: 'Retorno só até 30 dias da consulta.',
      selo: { texto: 'Do cliente', tom: 'sucesso' },
      detalhe: 'conhecimento · reunião 12/11',
      decidir: false,
      resolver: false,
    },
    {
      id: 'd3',
      texto: 'Não pedir o motivo da consulta.',
      selo: { texto: 'Proposta', tom: 'atencao' },
      detalhe: 'proposta do parceiro',
      decidir: true,
      resolver: false,
      mensagemId: 'm-7',
    },
  ],
  pendencias: [
    {
      id: 'p1',
      texto: 'Quem pode cancelar?',
      selo: { texto: 'Aberta', tom: 'neutro' },
      detalhe: null,
      decidir: false,
      resolver: true,
    },
  ],
  materiais: [{ id: 'mt1', titulo: 'Pesquisa: agendas de clínicas', selo: 'Pesquisa' }],
}

const linha = (texto: string) => screen.getByText(texto).closest('li') as HTMLElement

describe('Painel', () => {
  test('na folha do celular, ver na conversa avisa quem abriu (para fechar) em vez de só pular', async () => {
    const aoIr = vi.fn()
    render(<Painel ideiaId="i-1" painel={PAINEL} aoIrParaConversa={aoIr} />)
    await userEvent.click(
      within(linha('Não pedir o motivo da consulta.')).getByRole('link', {
        name: /ver na conversa/i,
      }),
    )
    expect(aoIr).toHaveBeenCalledWith('m-7')
  })

  test('no computador, ver na conversa rola até a mensagem e a destaca (sem depender do #)', async () => {
    const alvo = document.createElement('article')
    alvo.id = 'mensagem-m-7'
    alvo.scrollIntoView = vi.fn()
    document.body.append(alvo)
    render(<Painel ideiaId="i-1" painel={PAINEL} />)
    await userEvent.click(
      within(linha('Não pedir o motivo da consulta.')).getByRole('link', {
        name: /ver na conversa/i,
      }),
    )
    expect(alvo.scrollIntoView).toHaveBeenCalled()
    expect(alvo.getAttribute('data-destacada')).toBe('true')
    alvo.remove()
  })
  test('decisão proposta leva à mensagem do parceiro de onde veio', () => {
    render(<Painel ideiaId="i-1" painel={PAINEL} />)
    const link = within(linha('Não pedir o motivo da consulta.')).getByRole('link', {
      name: /ver na conversa/i,
    })
    expect(link.getAttribute('href')).toBe('#mensagem-m-7')
    expect(
      within(linha('Paciente marca sem criar conta.')).queryByRole('link', {
        name: /ver na conversa/i,
      }),
    ).toBeNull()
  })
  test('abas com contadores; Desenhos não aparece', () => {
    render(<Painel ideiaId="i-1" painel={PAINEL} />)
    expect(screen.getByRole('tab', { name: /Decisões\s*3/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: /Pendências\s*1/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Materiais\s*1/ })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Desenhos/ })).toBeNull()
  })

  test('decisão proposta tem Aprovar e Recusar; aprovada e do cliente não', async () => {
    render(<Painel ideiaId="i-1" painel={PAINEL} />)
    expect(within(linha('Paciente marca sem criar conta.')).queryByRole('button')).toBeNull()
    const doCliente = linha('Retorno só até 30 dias da consulta.')
    expect(within(doCliente).getByText('Do cliente')).toBeInTheDocument()
    expect(within(doCliente).getByText('conhecimento · reunião 12/11')).toBeInTheDocument()
    expect(within(doCliente).queryByRole('button')).toBeNull()
    const proposta = linha('Não pedir o motivo da consulta.')
    expect(within(proposta).getByRole('button', { name: 'Recusar' })).toBeInTheDocument()
    await userEvent.click(within(proposta).getByRole('button', { name: 'Aprovar' }))
    await waitFor(() => expect(decidirAction).toHaveBeenCalled())
    const form = vi.mocked(decidirAction).mock.calls.at(-1)![1] as FormData
    expect([form.get('registroId'), form.get('decisao'), form.get('ideiaId')]).toEqual([
      'd3',
      'aprovar',
      'i-1',
    ])
  })

  test('pendência aberta pode ser resolvida', async () => {
    render(<Painel ideiaId="i-1" painel={PAINEL} />)
    await userEvent.click(screen.getByRole('tab', { name: /Pendências\s*1/ }))
    expect(screen.getByText('Aberta')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Marcar como resolvida' }))
    await waitFor(() => expect(resolverAction).toHaveBeenCalled())
  })

  test('aba Desenhos com 4 e os selos; Abrir o Canvas leva ao Canvas', async () => {
    render(
      <Painel
        ideiaId="i-1"
        painel={PAINEL}
        desenhos={{
          telas: 4,
          aprovadas: 3,
          emRevisao: 1,
          versao: 3,
          lista: [
            { id: 't1', n: 1, nome: 'Escolher horário', rotulo: 'Aprovada v2', bola: 'ok' },
            { id: 't2', n: 2, nome: 'Seus dados', rotulo: 'v3 em revisão', bola: 'warn' },
            { id: 't3', n: 3, nome: 'Pronto', rotulo: 'Aprovada v1', bola: 'ok' },
            { id: 't4', n: 4, nome: 'Painel do dia', rotulo: 'Aprovada v2', bola: 'ok' },
          ],
        }}
      />,
    )
    await userEvent.click(screen.getByRole('tab', { name: /Desenhos\s*4/ }))
    expect(within(linha('1 · Escolher horário')).getByText('Aprovada v2')).toHaveAttribute(
      'data-tom',
      'sucesso',
    )
    expect(within(linha('2 · Seus dados')).getByText('v3 em revisão')).toHaveAttribute(
      'data-tom',
      'atencao',
    )
    expect(screen.getByRole('link', { name: 'Abrir o Canvas' })).toHaveAttribute(
      'href',
      '/estudio/i-1/canvas',
    )
  })

  test('com Desenhos, as abas rolam dentro da lista e não alargam a página', () => {
    render(
      <Painel
        ideiaId="i-1"
        painel={PAINEL}
        desenhos={{ telas: 0, aprovadas: 0, emRevisao: 0, versao: null, lista: [] }}
      />,
    )
    const lista = screen.getByRole('tablist', { name: 'Painel do planejamento' })
    expect(lista).toHaveClass('overflow-x-auto')
    for (const aba of screen.getAllByRole('tab')) {
      expect(aba).toHaveClass('shrink-0', 'whitespace-nowrap')
    }
  })

  test('decisão que cita a reunião mostra "reunião 12/11 · min 14" e abre o trecho (E16)', async () => {
    render(
      <Painel
        ideiaId="i-1"
        painel={{
          ...PAINEL,
          decisoes: [
            {
              ...PAINEL.decisoes[2]!,
              fonte: {
                rotulo: 'reunião 12/11 · min 14',
                trecho: {
                  revisaoId: 'rev-1',
                  inicioSeg: 840,
                  fimSeg: 900,
                  texto: 'Retorno só até 30 dias.',
                  audio: false,
                },
              },
            },
          ],
        }}
      />,
    )
    const proposta = linha('Não pedir o motivo da consulta.')
    expect(within(proposta).getByText(/proposta do parceiro/)).toBeInTheDocument()
    await userEvent.click(within(proposta).getByRole('button', { name: 'reunião 12/11 · min 14' }))
    expect(within(proposta).getByText('Retorno só até 30 dias.')).toBeInTheDocument()
  })

  test('material de reunião mostra os trechos (E16)', async () => {
    render(
      <Painel
        ideiaId="i-1"
        painel={{
          ...PAINEL,
          materiais: [{ id: 'mt2', titulo: 'Reunião com a clínica · 12/11', selo: '3 trechos' }],
        }}
      />,
    )
    await userEvent.click(screen.getByRole('tab', { name: /Materiais\s*1/ }))
    expect(
      within(linha('Reunião com a clínica · 12/11')).getByText('3 trechos'),
    ).toBeInTheDocument()
  })

  test('materiais com o selo do tipo', async () => {
    render(<Painel ideiaId="i-1" painel={PAINEL} />)
    await userEvent.click(screen.getByRole('tab', { name: /Materiais\s*1/ }))
    expect(within(linha('Pesquisa: agendas de clínicas')).getByText('Pesquisa')).toBeInTheDocument()
  })

  test('painel mostra a origem "especialista em segurança" (E12)', () => {
    render(
      <Painel
        ideiaId="i-1"
        painel={{
          ...PAINEL,
          decisoes: [{ ...PAINEL.decisoes[2]!, detalhe: 'especialista em segurança' }],
        }}
      />,
    )
    const proposta = linha('Não pedir o motivo da consulta.')
    expect(within(proposta).getByText('especialista em segurança')).toHaveClass(
      'text-text-tertiary',
    )
  })
})

describe('resumo do registro', () => {
  const LONGO =
    'Divisão por perfil (proposta): Essencial = Início, Comercial, Compra, Estoque e Celular. Expansão adiciona Cadastros e Fiscal, e Avançado adiciona Gestão e Implantação.'

  test('texto curto fica inteiro; longo vira a primeira frase', () => {
    expect(resumoDoRegistro('Quem pode cancelar?')).toBe('Quem pode cancelar?')
    expect(resumoDoRegistro(LONGO)).toBe(
      'Divisão por perfil (proposta): Essencial = Início, Comercial, Compra, Estoque e Celular.',
    )
  })

  test('primeira frase longa demais é cortada na palavra, com reticências', () => {
    const r = resumoDoRegistro(`${'palavra '.repeat(30)}fim.`)
    expect(r.length).toBeLessThanOrEqual(111)
    expect(r.endsWith('palavra…')).toBe(true)
  })

  test('decisão longa mostra o resumo, a ajuda da aba e o texto inteiro em "Ver tudo"', async () => {
    render(
      <Painel
        ideiaId="i-1"
        painel={{ ...PAINEL, decisoes: [{ ...PAINEL.decisoes[2]!, texto: LONGO }] }}
      />,
    )
    expect(screen.getByText(/O parceiro propõe; você decide/)).toBeVisible()
    expect(
      screen.getByText(
        'Divisão por perfil (proposta): Essencial = Início, Comercial, Compra, Estoque e Celular.',
      ),
    ).toBeVisible()
    await userEvent.click(screen.getByText('Ver tudo'))
    expect(screen.getByText(LONGO)).toBeVisible()
  })
})
