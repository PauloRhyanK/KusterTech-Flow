import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  consolidarAction: vi.fn(async () => ({})),
}))

import { consolidarAction } from '@/app/(app)/estudio/[ideiaId]/actions'
import { MOTIVO_SEM_PROJETO } from '@/modules/estudio/model'
import type { DadosDaConsolidacao } from '@/modules/estudio/queries'
import { Consolidar } from './consolidar'

const ID = '11111111-1111-4111-8111-111111111111'

const PORTAL = {
  id: 'p-portal',
  nome: 'Portal Exemplo',
  repositorios: [{ id: 'r-1', nome: 'exemplo/portal' }],
}
const AGENDA = {
  id: 'p-agenda',
  nome: 'Agenda Exemplo',
  repositorios: [
    { id: 'r-2', nome: 'exemplo/agenda-api' },
    { id: 'r-3', nome: 'exemplo/agenda-web' },
  ],
}

const COM_PROJETO: DadosDaConsolidacao = {
  demandaId: null,
  tituloPadrao: 'Agenda online da Clínica Exemplo',
  temTela: null,
  projetoDaIdeia: { id: PORTAL.id, nome: PORTAL.nome },
  projetos: [PORTAL],
  telas: null,
}
const SEM_PROJETO: DadosDaConsolidacao = {
  demandaId: null,
  tituloPadrao: 'Agenda online da Clínica Exemplo',
  temTela: null,
  projetoDaIdeia: null,
  projetos: [PORTAL, AGENDA],
  telas: null,
}

const enviado = () => vi.mocked(consolidarAction).mock.calls.at(-1)![1] as FormData

beforeEach(() => {
  vi.mocked(consolidarAction).mockClear()
})

describe('Consolidar', () => {
  test('ideia que nasceu de uma demanda: a folha não pede projeto, repositório nem tela', async () => {
    const dados = { ...SEM_PROJETO, demandaId: 'd-1', projetos: [PORTAL, AGENDA] }
    render(<Consolidar ideiaId={ID} motivo={null} dados={dados} />)
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar plano' }))
    expect(screen.queryByLabelText('Projeto')).toBeNull()
    expect(screen.queryByLabelText('Repositório')).toBeNull()
    expect(screen.queryByLabelText('Título da demanda')).toBeNull()
    expect(screen.queryByRole('radio')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar' }))
    await waitFor(() => expect(consolidarAction).toHaveBeenCalled())
    expect(enviado().get('ideiaId')).toBe(ID)
  })

  test('abre a folha "Consolidar plano" com o título da ideia, "Tem tela?" e a nota do plano', async () => {
    render(<Consolidar ideiaId={ID} motivo={null} dados={COM_PROJETO} />)
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar plano' }))
    expect(screen.getByRole('dialog', { name: 'Consolidar plano' })).toBeInTheDocument()
    expect(screen.getByLabelText('Título da demanda')).toHaveValue(
      'Agenda online da Clínica Exemplo',
    )
    expect(screen.getByRole('radio', { name: 'Sim' })).toBeChecked()
    expect(
      screen.getByText(
        'O parceiro decide: pedido pequeno sai como uma demanda só; grande vira um plano mestre.',
      ),
    ).toBeInTheDocument()
    // a ideia já tem projeto com um repositório: nada a escolher
    expect(screen.queryByLabelText('Projeto')).toBeNull()
    expect(screen.queryByLabelText('Repositório')).toBeNull()

    await userEvent.click(screen.getByRole('radio', { name: 'Não' }))
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar' }))
    await waitFor(() => expect(consolidarAction).toHaveBeenCalled())
    const form = enviado()
    expect(form.get('ideiaId')).toBe(ID)
    expect(form.get('temTela')).toBe('nao')
    expect(form.get('titulo')).toBe('Agenda online da Clínica Exemplo')
  })

  test('com plano mestre, o botão vira o link do plano', () => {
    render(<Consolidar ideiaId={ID} motivo={null} dados={COM_PROJETO} planoMestre />)
    expect(screen.queryByRole('button', { name: 'Consolidar plano' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Plano mestre' })).toHaveAttribute(
      'href',
      `/estudio/${ID}/plano`,
    )
  })

  test('com o roteiro aprovado, nada de consolidar: o link do roteiro em andamento (C1)', () => {
    render(
      <Consolidar ideiaId={ID} motivo={null} dados={COM_PROJETO} planoMestre roteiro="aprovado" />,
    )
    expect(screen.queryByRole('button', { name: 'Consolidar plano' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Plano mestre' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Roteiro em andamento' })).toHaveAttribute(
      'href',
      `/estudio/${ID}/aprovar`,
    )
  })

  test('com o roteiro concluído, o link diz que concluiu', () => {
    render(<Consolidar ideiaId={ID} motivo={null} dados={COM_PROJETO} roteiro="concluido" />)
    expect(screen.queryByRole('button', { name: 'Consolidar plano' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Roteiro concluído' })).toHaveAttribute(
      'href',
      `/estudio/${ID}/aprovar`,
    )
  })

  test('"Tem tela?" vem preenchido com o que o dono disse no formulário', async () => {
    render(<Consolidar ideiaId={ID} motivo={null} dados={{ ...COM_PROJETO, temTela: false }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar plano' }))
    expect(screen.getByRole('radio', { name: 'Não' })).toBeChecked()
  })

  test('consolidar pede projeto quando a ideia não tem', async () => {
    render(<Consolidar ideiaId={ID} motivo={MOTIVO_SEM_PROJETO} dados={SEM_PROJETO} />)
    const botao = screen.getByRole('button', { name: 'Consolidar plano' })
    expect(botao).toBeEnabled()
    await userEvent.click(botao)
    const projeto = screen.getByLabelText('Projeto')
    expect(projeto).toHaveValue('')
    await userEvent.selectOptions(projeto, PORTAL.id)
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar' }))
    await waitFor(() => expect(consolidarAction).toHaveBeenCalled())
    expect(enviado().get('projetoId')).toBe(PORTAL.id)
  })

  test('consolidar pede repositório quando há mais de um', async () => {
    render(<Consolidar ideiaId={ID} motivo={MOTIVO_SEM_PROJETO} dados={SEM_PROJETO} />)
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar plano' }))
    expect(screen.queryByLabelText('Repositório')).toBeNull()
    await userEvent.selectOptions(screen.getByLabelText('Projeto'), AGENDA.id)
    const repo = screen.getByLabelText('Repositório')
    expect(repo).toHaveValue('r-2')
    await userEvent.selectOptions(repo, 'r-3')
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar' }))
    await waitFor(() => expect(consolidarAction).toHaveBeenCalled())
    expect(enviado().get('repositorioId')).toBe('r-3')
  })

  test('motivo de podeConsolidar desabilita o botão', () => {
    render(
      <Consolidar
        ideiaId={ID}
        motivo="Responda o que está esperando você antes de consolidar."
        dados={COM_PROJETO}
      />,
    )
    const b = screen.getByRole('button', { name: 'Consolidar plano' })
    expect(b).toBeDisabled()
    expect(b).toHaveAttribute('title', 'Responda o que está esperando você antes de consolidar.')
  })

  test('sem projeto do motor novo para escolher, o botão diz como resolver', () => {
    render(
      <Consolidar
        ideiaId={ID}
        motivo={MOTIVO_SEM_PROJETO}
        dados={{ ...SEM_PROJETO, projetos: [] }}
      />,
    )
    const b = screen.getByRole('button', { name: 'Consolidar plano' })
    expect(b).toBeDisabled()
    expect(b).toHaveAttribute(
      'title',
      'Nenhum projeto usa o motor novo; mude o motor de um projeto para consolidar.',
    )
  })

  describe('Telas desta demanda (E10)', () => {
    const COM_TELAS: DadosDaConsolidacao = {
      ...COM_PROJETO,
      telas: [
        { id: 't-1', n: 1, nome: 'Escolher horário', versao: 2, motivo: null },
        {
          id: 't-2',
          n: 2,
          nome: 'Seus dados',
          versao: null,
          motivo: 'A tela 2 tem uma versão esperando você.',
        },
        { id: 't-3', n: 3, nome: 'Confirmação', versao: 1, motivo: null },
      ],
    }

    test('lista as telas aprovadas marcadas', async () => {
      render(<Consolidar ideiaId={ID} motivo={null} dados={COM_TELAS} />)
      await userEvent.click(screen.getByRole('button', { name: 'Consolidar plano' }))
      expect(screen.getByRole('group', { name: 'Telas desta demanda' })).toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: /Tela 1 · Escolher horário · v2/ })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: /Tela 3 · Confirmação · v1/ })).toBeChecked()
      expect(screen.getByText('É protótipo, não código pronto.')).toBeInTheDocument()
      // com telas, "Tem tela?" já está respondido
      expect(screen.queryByRole('radio', { name: 'Sim' })).toBeNull()

      await userEvent.click(screen.getByRole('checkbox', { name: /Tela 3/ }))
      await userEvent.click(screen.getByRole('button', { name: 'Consolidar' }))
      await waitFor(() => expect(consolidarAction).toHaveBeenCalled())
      expect(enviado().getAll('telas')).toEqual(['t-1'])
      expect(enviado().get('temTela')).toBe('sim')
    })

    test('não aprovada desabilitada com o motivo', async () => {
      render(<Consolidar ideiaId={ID} motivo={null} dados={COM_TELAS} />)
      await userEvent.click(screen.getByRole('button', { name: 'Consolidar plano' }))
      const t2 = screen.getByRole('checkbox', { name: /Tela 2 · Seus dados/ })
      expect(t2).toBeDisabled()
      expect(t2).not.toBeChecked()
      expect(screen.getByText('A tela 2 tem uma versão esperando você.')).toBeInTheDocument()
    })

    test('desmarcar todas devolve a pergunta "Tem tela?"', async () => {
      render(<Consolidar ideiaId={ID} motivo={null} dados={COM_TELAS} />)
      await userEvent.click(screen.getByRole('button', { name: 'Consolidar plano' }))
      await userEvent.click(screen.getByRole('checkbox', { name: /Tela 1/ }))
      await userEvent.click(screen.getByRole('checkbox', { name: /Tela 3/ }))
      expect(screen.getByRole('radio', { name: 'Sim' })).toBeChecked()
    })

    test('sem canvas não há a seção', async () => {
      render(<Consolidar ideiaId={ID} motivo={null} dados={COM_PROJETO} />)
      await userEvent.click(screen.getByRole('button', { name: 'Consolidar plano' }))
      expect(screen.queryByRole('group', { name: 'Telas desta demanda' })).toBeNull()
    })
  })
})
