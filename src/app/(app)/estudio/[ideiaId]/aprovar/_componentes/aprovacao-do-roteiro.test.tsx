import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/[ideiaId]/aprovar/actions', () => ({
  aprovarRoteiroAction: vi.fn(async () => ({})),
}))

import { aprovarRoteiroAction } from '@/app/(app)/estudio/[ideiaId]/aprovar/actions'
import type { RoteiroNaTela } from '@/modules/estudio/roteiro-queries'
import { AprovacaoDoRoteiro } from './aprovacao-do-roteiro'

const ID = '11111111-1111-4111-8111-111111111111'
const ROTEIRO_ID = '33333333-3333-4333-8333-333333333333'
const REVISAO_ID = '22222222-2222-4222-8222-222222222222'

const VALIDO: RoteiroNaTela = {
  ideia: { id: ID, titulo: 'CAIS V2' },
  roteiroId: ROTEIRO_ID,
  versao: 2,
  revisaoId: REVISAO_ID,
  etapas: [
    {
      chave: 'e1',
      titulo: 'Levantamento e canvas',
      objetivo: 'Mapear tudo.',
      depois: 'Começa livre',
      telas: [],
      criterios: ['Canvas aprovado.', 'Projeto criado.'],
    },
    {
      chave: 'e2',
      titulo: 'Carteira e orçamento',
      objetivo: 'Orçamento por carteira.',
      depois: 'Depois de e1',
      telas: [{ id: 't1', nome: 'Carteira' }],
      criterios: ['Orçamento salvo.', 'Igual ao desenho aprovado.', 'Limite bloqueia gasto.'],
    },
  ],
  arquivosFora: [
    { caminho: 'legado/cais-v1-telas.pdf', motivo: 'Versão antiga, trocada pelo canvas.' },
    { caminho: 'atas/reuniao.md', motivo: 'Assunto do v1, já resolvido.' },
  ],
  critica: {
    texto: 'Crítico: nenhum bloqueador',
    tom: 'ok',
    cobertura: 'Cobertura: 34 de 37 arquivos em etapas',
  },
  invalida: null,
  pode: { ok: true },
  comecam: ['e1'],
  aprovado: false,
}

beforeEach(() => {
  vi.mocked(aprovarRoteiroAction).mockClear()
})

describe('AprovacaoDoRoteiro (tela 12)', () => {
  test('etapas em ordem com dependências, telas e critérios recolhidos', () => {
    render(<AprovacaoDoRoteiro tela={VALIDO} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Aprovar o roteiro' })).toBeInTheDocument()
    expect(screen.getByText('CAIS V2 · roteiro v2')).toBeInTheDocument()
    const itens = within(screen.getByRole('list', { name: 'Etapas' }))
      .getAllByRole('listitem')
      .filter((li) => li.parentElement?.getAttribute('aria-label') === 'Etapas')
    expect(itens).toHaveLength(2)
    expect(within(itens[0]!).getByText('e1')).toBeInTheDocument()
    expect(within(itens[0]!).getByText(/Começa livre/)).toBeInTheDocument()
    expect(within(itens[0]!).getByText(/sem tela/)).toBeInTheDocument()
    expect(within(itens[1]!).getByText(/Depois de e1/)).toBeInTheDocument()
    expect(within(itens[1]!).getByText('Carteira')).toBeInTheDocument()
    const resumo = within(itens[1]!).getByText('3 critérios de saída')
    const detalhes = resumo.closest('details')!
    expect(detalhes).not.toHaveAttribute('open')
    expect(within(detalhes).getByText('Igual ao desenho aprovado.')).toBeInTheDocument()
  })

  test('arquivos fora em destaque com o motivo; crítico e cobertura', () => {
    render(<AprovacaoDoRoteiro tela={VALIDO} />)
    const fora = screen.getByRole('region', { name: '2 arquivos ficam fora' })
    expect(within(fora).getByText('legado/cais-v1-telas.pdf')).toBeInTheDocument()
    expect(within(fora).getByText('Versão antiga, trocada pelo canvas.')).toBeInTheDocument()
    expect(screen.getByText('Crítico: nenhum bloqueador')).toBeInTheDocument()
    expect(screen.getByText('Cobertura: 34 de 37 arquivos em etapas')).toBeInTheDocument()
  })

  test('sem arquivos fora, o bloco não aparece', () => {
    render(<AprovacaoDoRoteiro tela={{ ...VALIDO, arquivosFora: [] }} />)
    expect(screen.queryByRole('region', { name: /ficam fora|fica fora/ })).not.toBeInTheDocument()
  })

  test('aprovar manda o roteiro e a versão vistos', async () => {
    render(<AprovacaoDoRoteiro tela={VALIDO} />)
    expect(screen.getByText('A e1 começa a detalhar na hora.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Aprovar roteiro' }))
    const form = vi.mocked(aprovarRoteiroAction).mock.calls[0]![1]
    expect(form.get('ideiaId')).toBe(ID)
    expect(form.get('roteiroId')).toBe(ROTEIRO_ID)
    expect(form.get('revisaoId')).toBe(REVISAO_ID)
  })

  test('versão inválida: problemas listados, aprovação travada e a última válida esmaecida', () => {
    render(
      <AprovacaoDoRoteiro
        tela={{
          ...VALIDO,
          invalida: {
            numero: 3,
            problemas: ['e5 depende de e9, que não existe.', 'A tela Carteira está em e2 e em e7.'],
          },
          pode: { ok: false, motivo: 'A versão 3 tem problemas. O parceiro está refazendo.' },
        }}
      />,
    )
    const alerta = screen.getByRole('alert')
    expect(within(alerta).getByText(/A v3 voltou com 2 problemas/)).toBeInTheDocument()
    expect(within(alerta).getByText('e5 depende de e9, que não existe.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aprovar roteiro' })).toBeDisabled()
    expect(screen.getByTestId('roteiro-valido')).toHaveAttribute('data-esmaecido', 'true')
  })

  test('sucesso: aviso e sem botão', () => {
    render(<AprovacaoDoRoteiro tela={{ ...VALIDO, aprovado: true }} />)
    expect(screen.getByRole('status')).toHaveTextContent('Roteiro aprovado.')
    expect(screen.getByRole('status')).toHaveTextContent('A e1 está detalhando.')
    expect(screen.queryByRole('button', { name: 'Aprovar roteiro' })).not.toBeInTheDocument()
  })

  test('aprovado sem etapa livre: não cita etapas vazias', () => {
    render(<AprovacaoDoRoteiro tela={{ ...VALIDO, aprovado: true, comecam: [] }} />)
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Roteiro aprovado.')
    expect(status).not.toHaveTextContent(/estão detalhando|está detalhando/)
  })

  test('leitor sem permissão de aprovar: botão desligado com o motivo', () => {
    render(
      <AprovacaoDoRoteiro
        tela={{
          ...VALIDO,
          pode: { ok: false, motivo: 'Só quem administra o Flow aprova o roteiro.' },
        }}
      />,
    )
    expect(screen.getByRole('button', { name: 'Aprovar roteiro' })).toBeDisabled()
    expect(screen.getByText('Só quem administra o Flow aprova o roteiro.')).toBeInTheDocument()
  })
})
