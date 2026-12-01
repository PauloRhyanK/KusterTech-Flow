import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import {
  cancelarPedidoDeEspecialista,
  pedirEspecialista,
} from '@/modules/estudio/especialista-service'
import { obterConversa } from '@/modules/estudio/queries'
import { configurarIdeia, criarIdeia, liberarWeb, TRAVA_DA_IDEIA } from '@/modules/estudio/service'
import {
  AVISO_DA_AUDITORIA_CANCELADA,
  AVISO_DO_ESPECIALISTA_FALHO,
  AVISO_DO_MODELO_FORA_DO_AR,
} from '@/modules/estudio/turno'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import {
  AGORA,
  cenario as criarCenario,
  enviar,
  min,
  pedir as pedirDo,
  prepararAmbiente,
  type Ambiente,
} from './estudio-canvas-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-especialista@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

/** Ideia em conversa (a fala do dono ainda não lida), sem pedido de mudança nas telas. */
const ideiaEmConversa = async () => (await criarCenario(a, { pedido: false })).ideiaId
const pedir = (agora: Date = AGORA) => pedirDo(a, agora)
const seguranca = {
  papel: 'seguranca' as const,
  modelo: 'claude:sonnet',
  pergunta: 'Dado de saúde?',
}

async function semCotaNaPrincipal() {
  await db.turnoDePlanejamento.create({
    data: {
      ideiaId: (await db.ideia.findFirstOrThrow()).id,
      finalidade: 'conversar',
      conta: 'fabrica',
      iniciadoEm: min(-10),
      encerradoEm: min(-9),
      falhou: false,
      resultado: { tipo: 'limite_de_uso', retornoEm: '2026-11-30T16:30:00.000Z' },
    },
  })
}

const RESPOSTA = {
  mensagem: 'O agendamento guarda dado de saúde; peça só o necessário.',
  propostas: {
    decisoes: [{ texto: 'Não pedir o motivo da consulta no agendamento' }],
    pendencias: [{ texto: 'Quem pode ver a agenda da clínica?', bloqueia: true }],
  },
}

describe('pedir especialista (E12)', () => {
  test('o dono pede segurança com Sonnet e o turno sai com modelo sonnet', async () => {
    const ideiaId = await ideiaEmConversa()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    const t = await pedir()
    expect(t).toMatchObject({
      finalidade: 'especialista',
      papel: 'especialista',
      tipoDaEtapa: 'leitura',
      modelo: 'sonnet',
      conta: 'fabrica',
      executor: 'claude',
    })
    expect(t?.conversa).toBeUndefined()
    expect(t?.especialista).toMatchObject({
      papel: 'seguranca',
      pergunta: 'Dado de saúde?',
      ideia: { titulo: 'Portal Exemplo' },
      limites: { rodadasDeFerramenta: 3, pedidosPorRodada: 3 },
    })
    expect(t?.especialista?.ferramentas.liberadas).not.toContain('diagramas_e_telas')
    for (const tela of t!.especialista!.canvas!.telas) expect(tela).not.toHaveProperty('html')
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({
      finalidade: 'especialista',
      motivo: 'seguranca',
      podePerguntar: false,
      modelo: 'sonnet',
      ideiaId,
    })
    expect(
      await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } }),
    ).toMatchObject({ estado: 'em_curso', turnoId: t!.execucaoId, pedidoPor: 'dono' })
  })

  test('especialista vem antes do conversar e depois do desenhar na mesma ideia', async () => {
    const { ideiaId } = await criarCenario(a)
    await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    const t1 = await pedir()
    expect(t1?.finalidade).toBe('desenhar')
    // um turno do Estúdio por ideia por vez
    expect(await pedir(min(0.1))).toBeNull()
    await enviar(
      a,
      t1!,
      {
        tipo: 'turno',
        modelo: 'opus',
        saida: {
          mensagem: '',
          resumo: 'Botão maior',
          mudancas: [{ sinal: '~', texto: 'Botão Confirmar maior' }],
          html: '<main><button>Confirmar</button></main>',
        },
      },
      min(1),
    )
    const t2 = await pedir(min(2))
    expect(t2?.finalidade).toBe('especialista')
    expect(await pedir(min(2.1))).toBeNull()
    await enviar(a, t2!, { tipo: 'turno', modelo: 'sonnet', saida: RESPOSTA }, min(3))
    expect((await pedir(min(4)))?.finalidade).toBe('conversar')
  })

  test('modelo sem conta ligada recusa o pedido', async () => {
    const ideiaId = await ideiaEmConversa()
    await db.contaDeExecucao.updateMany({
      where: { executor: 'claude' },
      data: { modelos: ['opus', 'sonnet'] },
    })
    for (const modelo of ['claude:haiku', 'codex:gpt-6.2-sol', 'claude:inexistente']) {
      await expect(
        pedirEspecialista(a.admin, ideiaId, { ...seguranca, modelo }, AGORA),
      ).rejects.toThrow('Esse modelo não está disponível.')
    }
    expect(await db.pedidoDeEspecialista.count()).toBe(0)
  })

  test('cota acabou: a ideia espera e avisa uma vez; o turno não sai com outro modelo', async () => {
    const ideiaId = await ideiaEmConversa()
    await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    await semCotaNaPrincipal()
    expect(await pedir()).toBeNull()
    expect(await pedir(min(1))).toBeNull()
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.map((m) => m.texto)).toEqual(['A conta principal está sem cota; volto às 13:30.'])
    expect(await db.turnoDePlanejamento.count({ where: { workerId: a.workerId } })).toBe(0)
    expect((await db.pedidoDeEspecialista.findFirstOrThrow()).estado).toBe('aberto')
    // depois da volta, sai com o modelo do pedido
    expect(await pedir(min(91))).toMatchObject({ finalidade: 'especialista', modelo: 'sonnet' })
  })

  test('conta trocada dentro do mesmo modelo grava contaPrevista e a mensagem mostra "outra conta"', async () => {
    const ideiaId = await ideiaEmConversa()
    await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    await semCotaNaPrincipal()
    const r = await pedirTarefa(
      `Bearer ${a.token}`,
      AGORA,
      'planejamento,estudio',
      null,
      'fabrica,fabrica-reserva',
    )
    const t = (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
    expect(t).toMatchObject({
      finalidade: 'especialista',
      conta: 'fabrica-reserva',
      modelo: 'sonnet',
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ conta: 'fabrica-reserva', contaPrevista: 'fabrica' })
    await enviar(a, t!, { tipo: 'turno', modelo: 'sonnet', saida: RESPOSTA }, min(1))
    const tela = await obterConversa(a.admin, ideiaId, min(2))
    const fala = tela!.mensagens.find((m) => m.autor === 'especialista')
    expect(fala).toMatchObject({
      papel: 'seguranca',
      rotulo: 'Especialista em segurança · Claude Sonnet · segunda opinião · outra conta',
      quem: 'Especialista em segurança · Claude Sonnet · segunda opinião · outra conta',
    })
  })

  test('resposta vira mensagem de especialista com papel e as propostas entram como propostas com a origem', async () => {
    const ideiaId = await ideiaEmConversa()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    const t = await pedir()
    expect(await enviar(a, t!, { tipo: 'turno', modelo: 'sonnet', saida: RESPOSTA }, min(1))).toBe(
      'aplicado',
    )
    const m = await db.mensagemDaIdeia.findUniqueOrThrow({ where: { turnoId: t!.execucaoId } })
    expect(m).toMatchObject({ autor: 'especialista', papel: 'seguranca', texto: RESPOSTA.mensagem })
    const decisao = await db.registroDaIdeia.findFirstOrThrow({
      where: { ideiaId, tipo: 'decisao', texto: 'Não pedir o motivo da consulta no agendamento' },
    })
    expect(decisao).toMatchObject({
      estado: 'proposta',
      origem: { especialista: 'seguranca', mensagemId: m.id },
    })
    const pendencia = await db.registroDaIdeia.findFirstOrThrow({
      where: { ideiaId, tipo: 'pendencia' },
    })
    expect(pendencia).toMatchObject({ estado: 'aberta', bloqueia: true })
    expect(
      await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } }),
    ).toMatchObject({ estado: 'atendido', mensagemId: m.id })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ encerradoEm: min(1), falhou: false })
  })

  test('resposta fora do contrato conta como saída inválida e o pedido volta à fila', async () => {
    const ideiaId = await ideiaEmConversa()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    const t = await pedir()
    const decisoes = [1, 2, 3, 4].map((n) => ({ texto: `Decisão ${n}` }))
    await enviar(
      a,
      t!,
      { tipo: 'turno', modelo: 'sonnet', saida: { mensagem: 'x', propostas: { decisoes } } },
      min(1),
    )
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.falhou).toBe(true)
    expect(
      await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } }),
    ).toMatchObject({ estado: 'aberto', turnoId: null })
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, autor: 'especialista' } })).toBe(0)
  })

  test('resultado repetido não duplica a mensagem', async () => {
    const ideiaId = await ideiaEmConversa()
    await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    const t = await pedir()
    const id = randomUUID()
    const r = { tipo: 'turno' as const, modelo: 'sonnet', saida: RESPOSTA }
    expect(await enviar(a, t!, r, min(1), id)).toBe('aplicado')
    expect(await enviar(a, t!, r, min(1), id)).toBe('repetido')
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, autor: 'especialista' } })).toBe(1)
  })

  test('pedido cancelado antes do turno não roda', async () => {
    const ideiaId = await ideiaEmConversa()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    await cancelarPedidoDeEspecialista(a.admin, pedidoId, AGORA)
    expect((await pedir())?.finalidade).toBe('conversar')
    expect(
      (await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } })).estado,
    ).toBe('cancelado')
  })

  test('pedido já em curso não se cancela; a resposta tardia de um pedido cancelado é obsoleta', async () => {
    const ideiaId = await ideiaEmConversa()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    const t = await pedir()
    await expect(cancelarPedidoDeEspecialista(a.admin, pedidoId, AGORA)).rejects.toThrow(
      'O especialista já começou a responder.',
    )
    await db.ideia.update({ where: { id: ideiaId }, data: { estado: 'arquivada' } })
    expect(await enviar(a, t!, { tipo: 'turno', modelo: 'sonnet', saida: RESPOSTA }, min(1))).toBe(
      'aplicado',
    )
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, autor: 'especialista' } })).toBe(0)
    expect(
      (await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } })).estado,
    ).toBe('cancelado')
  })

  test('leitor sem permissão ou sem podeVerIdeia não pede (Ideia não encontrada.)', async () => {
    const ideiaId = await ideiaEmConversa()
    const leitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: null }] }
    await expect(pedirEspecialista(leitor, ideiaId, seguranca, AGORA)).rejects.toBeInstanceOf(
      ErroDeAutorizacao,
    )
    await expect(
      pedirEspecialista(a.admin, '00000000-0000-4000-8000-000000000000', seguranca, AGORA),
    ).rejects.toThrow('Ideia não encontrada.')
  })

  test('o crítico não entra pelo chip', async () => {
    const ideiaId = await ideiaEmConversa()
    await expect(
      pedirEspecialista(a.admin, ideiaId, { ...seguranca, papel: 'critico' }, AGORA),
    ).rejects.toThrow('Escolha um especialista.')
  })

  test('o parceiro pede segunda opinião e o pedido nasce com o modelo do crítico', async () => {
    const ideiaId = await ideiaEmConversa()
    const t = await pedir()
    expect(t?.finalidade).toBe('conversar')
    await enviar(
      a,
      t!,
      {
        tipo: 'turno',
        modelo: 'opus',
        saida: {
          mensagem: 'Vou pedir uma segunda opinião.',
          especialista: { papel: 'segunda_opiniao', pergunta: 'A agenda só online basta?' },
        },
      },
      min(1),
    )
    const pedido = await db.pedidoDeEspecialista.findFirstOrThrow({ where: { ideiaId } })
    // parceiro Opus → segunda opinião com Sonnet
    expect(pedido).toMatchObject({
      papel: 'segunda_opiniao',
      modelo: 'claude:sonnet',
      pedidoPor: 'parceiro',
      pergunta: 'A agenda só online basta?',
      estado: 'aberto',
    })
    expect(await pedir(min(2))).toMatchObject({ finalidade: 'especialista', modelo: 'sonnet' })
  })

  test('quarto pedido aberto é recusado; o do parceiro com a fila cheia é descartado', async () => {
    const ideiaId = await ideiaEmConversa()
    for (const papel of ['seguranca', 'dados', 'interface'] as const) {
      await pedirEspecialista(a.admin, ideiaId, { ...seguranca, papel }, AGORA)
    }
    await expect(
      pedirEspecialista(a.admin, ideiaId, { ...seguranca, papel: 'segunda_opiniao' }, AGORA),
    ).rejects.toThrow('Espere os especialistas que já estão pensando.')
    expect(await db.pedidoDeEspecialista.count({ where: { ideiaId } })).toBe(3)
  })

  test('três falhas seguidas marcam o pedido falhou e avisam', async () => {
    const ideiaId = await ideiaEmConversa()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    let agora = AGORA
    for (let i = 1; i <= 3; i++) {
      const t = await pedir(agora)
      expect(t?.finalidade).toBe('especialista')
      expect(await enviar(a, t!, { tipo: 'falha_tecnica', motivo: 'caiu' }, agora)).toBe('aplicado')
      const p = await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } })
      expect(p.estado).toBe(i < 3 ? 'aberto' : 'falhou')
      agora = new Date(agora.getTime() + 60 * 60_000)
    }
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.map((m) => m.texto)).toEqual([AVISO_DO_ESPECIALISTA_FALHO])
    // a conversa segue
    expect((await pedir(agora))?.finalidade).toBe('conversar')
  })

  test('o modelo saiu das contas ligadas depois do pedido: o pedido falha com aviso e a conversa segue', async () => {
    const ideiaId = await ideiaEmConversa()
    const { pedidoId } = await pedirEspecialista(
      a.admin,
      ideiaId,
      { ...seguranca, modelo: 'claude:haiku' },
      AGORA,
    )
    await db.contaDeExecucao.updateMany({
      where: { executor: 'claude' },
      data: { modelos: ['opus', 'sonnet'] },
    })
    expect((await pedir())?.finalidade).toBe('conversar')
    expect(
      (await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } })).estado,
    ).toBe('falhou')
  })
})

describe('revisão do #376', () => {
  test('cancelar entre a leitura e a reserva: nada roda, nada é gravado', async () => {
    const ideiaId = await ideiaEmConversa()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    let reserva: Promise<TarefaParaWorker | null> | null = null
    // como o cancelar: trava da ideia → linha da ideia; a reserva lê o pedido aberto e espera a trava
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
        await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
        reserva = pedir()
        await new Promise((r) => setTimeout(r, 800))
        await tx.pedidoDeEspecialista.update({
          where: { id: pedidoId },
          data: { estado: 'cancelado' },
        })
      },
      { timeout: 20_000 },
    )
    const t = await reserva!
    expect(t?.finalidade).not.toBe('especialista')
    expect(
      await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } }),
    ).toMatchObject({ estado: 'cancelado', turnoId: null })
    expect(await db.turnoDePlanejamento.count({ where: { finalidade: 'especialista' } })).toBe(0)
  })

  test('limite de uso não conta nas 3 falhas seguidas do especialista', async () => {
    const ideiaId = await ideiaEmConversa()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, seguranca, AGORA)
    let agora = AGORA
    for (let i = 1; i <= 3; i++) {
      const t = await pedir(agora)
      expect(t?.finalidade).toBe('especialista')
      const retornoEm = new Date(agora.getTime() + 30 * 60_000).toISOString()
      expect(await enviar(a, t!, { tipo: 'limite_de_uso', retornoEm }, agora)).toBe('aplicado')
      expect(
        (await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } })).estado,
      ).toBe('aberto')
      agora = new Date(agora.getTime() + 2 * 60 * 60_000)
    }
    expect(
      await db.mensagemDaIdeia.count({ where: { ideiaId, texto: AVISO_DO_ESPECIALISTA_FALHO } }),
    ).toBe(0)
    expect((await pedir(agora))?.finalidade).toBe('especialista')
  })

  test('limite de uso não conta nas 3 falhas seguidas do desenhar', async () => {
    const { pedidoId } = await criarCenario(a)
    let agora = AGORA
    for (let i = 1; i <= 3; i++) {
      const t = await pedir(agora)
      expect(t?.finalidade).toBe('desenhar')
      const retornoEm = new Date(agora.getTime() + 30 * 60_000).toISOString()
      await enviar(a, t!, { tipo: 'limite_de_uso', retornoEm }, agora)
      expect((await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId! } })).estado).toBe(
        'aberto',
      )
      agora = new Date(agora.getTime() + 2 * 60 * 60_000)
    }
    expect((await pedir(agora))?.finalidade).toBe('desenhar')
  })

  test('modelo ligado sem máquina que o declare: o pedido espera, o dono é avisado uma vez e o parceiro segue', async () => {
    const ideiaId = await ideiaEmConversa()
    // só a reserva (que nenhum worker declara) tem haiku
    await db.contaDeExecucao.update({
      where: { chave: 'fabrica' },
      data: { modelos: ['opus', 'sonnet'] },
    })
    const { pedidoId } = await pedirEspecialista(
      a.admin,
      ideiaId,
      { ...seguranca, modelo: 'claude:haiku' },
      AGORA,
    )
    // E22: o especialista espera a máquina dele; a conversa com o parceiro não fica presa
    expect((await pedir())?.finalidade).toBe('conversar')
    expect(await pedir(min(1))).toBeNull()
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.map((m) => m.texto)).toEqual([AVISO_DO_MODELO_FORA_DO_AR])
    expect(
      (await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } })).estado,
    ).toBe('aberto')
    expect(await db.turnoDePlanejamento.count({ where: { finalidade: 'especialista' } })).toBe(0)
  })
})

describe('auditoria de segurança como especialista (E17)', () => {
  const auditoria = { papel: 'auditoria' as const, modelo: 'claude:sonnet', pergunta: '' }
  let repos = 0
  beforeEach(() => {
    repos = 0
  })

  /** Ideia em conversa com o projeto (e o repositório) no escopo; `ferramentas`: os modos guardados. */
  async function ideiaComProjeto(
    e: { noEscopo?: boolean; repositorio?: boolean; ferramentas?: Record<string, string> } = {},
  ) {
    const projetoId = (
      await db.projeto.create({
        data: {
          nome: 'Agenda online',
          nomeNormalizado: `agenda online ${randomUUID()}`,
          clientes: { create: { clienteId: a.clinica } },
        },
      })
    ).id
    if (e.repositorio !== false) {
      await db.repositorioGitHub.create({
        data: {
          githubId: BigInt(9400 + ++repos),
          instalacaoId: BigInt(1),
          nomeCompleto: repos === 1 ? 'exemplo/agenda' : `exemplo/agenda-${repos}`,
          urlHtml: 'https://github.com/exemplo/agenda',
          privado: false,
          projetoId,
          vinculadoEm: AGORA,
          catalogadoEm: AGORA,
        } as never,
      })
    }
    const { ideiaId } = await criarIdeia(
      a.admin,
      { origem: 'ideia', texto: 'Agenda online', clienteId: a.clinica, projetoId },
      min(-60),
    )
    await configurarIdeia(
      a.admin,
      ideiaId,
      {
        parceiro: 'claude:opus',
        autonomiaDoPlanejamento: 'assistido',
        aprovacaoVisual: 'cada_tela',
        nivelDeExecucao: 'aprovar_desenho',
        escopo: {
          clientes: [a.clinica],
          projetos: e.noEscopo === false ? [] : [projetoId],
          padroes: false,
        },
        ferramentas: (e.ferramentas ?? {}) as never,
      },
      min(-60),
    )
    if (e.noEscopo === false) {
      // a ideia continua do projeto, mas o dono tirou o projeto do escopo
      await db.ideia.update({
        where: { id: ideiaId },
        data: { escopo: { conversa: true, clientes: [a.clinica], projetos: [], padroes: false } },
      })
    }
    return ideiaId
  }

  test('a auditoria nunca fica automática e não vira chip do parceiro', async () => {
    await expect(ideiaComProjeto({ ferramentas: { auditoria_seguranca: 'auto' } })).rejects.toThrow(
      'Ferramenta inválida.',
    )
    const ideiaId = await ideiaComProjeto()
    const tela = await obterConversa(a.admin, ideiaId, AGORA)
    expect(tela?.ferramentasManuais.map((f) => f.nome)).not.toContain('auditoria_seguranca')
  })

  test('auditoria desligada recusa', async () => {
    const ideiaId = await ideiaComProjeto({ ferramentas: { auditoria_seguranca: 'nao' } })
    await expect(pedirEspecialista(a.admin, ideiaId, auditoria, AGORA)).rejects.toThrow(
      'Ligue a auditoria de segurança em "Como vamos trabalhar".',
    )
    expect(await db.pedidoDeEspecialista.count({ where: { ideiaId } })).toBe(0)
  })

  test('auditoria sem projeto no escopo recusa', async () => {
    const semProjeto = await ideiaEmConversa()
    await expect(pedirEspecialista(a.admin, semProjeto, auditoria, AGORA)).rejects.toThrow(
      'A auditoria precisa de um projeto com repositório no escopo.',
    )
    const foraDoEscopo = await ideiaComProjeto({ noEscopo: false })
    await expect(pedirEspecialista(a.admin, foraDoEscopo, auditoria, AGORA)).rejects.toThrow(
      'A auditoria precisa de um projeto com repositório no escopo.',
    )
  })

  test('auditoria de projeto sem repositório recusa', async () => {
    const ideiaId = await ideiaComProjeto({ repositorio: false })
    await expect(pedirEspecialista(a.admin, ideiaId, auditoria, AGORA)).rejects.toThrow(
      'A auditoria precisa de um projeto com repositório no escopo.',
    )
  })

  test('auditoria ligada vira turno especialista na cópia do repositório, sem web mesmo liberada', async () => {
    const ideiaId = await ideiaComProjeto()
    await liberarWeb(a.admin, ideiaId, min(-30))
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, auditoria, AGORA)
    const t = await pedir()
    expect(t).toMatchObject({ finalidade: 'especialista', modelo: 'sonnet' })
    expect(t?.especialista).toMatchObject({
      papel: 'auditoria',
      repositorio: 'exemplo/agenda',
      ferramentas: { web: false },
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ motivo: 'auditoria', ferramentas: { web: false } })
    expect(
      await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } }),
    ).toMatchObject({ papel: 'auditoria', estado: 'em_curso' })
  })

  test('desligou a auditoria depois de pedir: não reserva, o pedido é cancelado com um aviso', async () => {
    const ideiaId = await ideiaComProjeto()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, auditoria, AGORA)
    await db.ideia.update({
      where: { id: ideiaId },
      data: { ferramentas: { auditoria_seguranca: 'nao' } },
    })
    const t = await pedir()
    expect(t?.finalidade).not.toBe('especialista')
    expect(await db.turnoDePlanejamento.count({ where: { finalidade: 'especialista' } })).toBe(0)
    expect(
      await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } }),
    ).toMatchObject({ estado: 'cancelado', turnoId: null })
    await pedir(min(5))
    expect(
      await db.mensagemDaIdeia.count({
        where: { ideiaId, autor: 'sistema', texto: AVISO_DA_AUDITORIA_CANCELADA },
      }),
    ).toBe(1)
    expect(AVISO_DA_AUDITORIA_CANCELADA).toBe(
      'Auditoria desligada ou sem repositório; o pedido foi cancelado.',
    )
  })

  test('o repositório saiu da instalação depois do pedido: o pedido é cancelado', async () => {
    const ideiaId = await ideiaComProjeto()
    const { pedidoId } = await pedirEspecialista(a.admin, ideiaId, auditoria, AGORA)
    await db.repositorioGitHub.updateMany({ data: { removidoDaInstalacaoEm: AGORA } })
    await pedir()
    expect(
      await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } }),
    ).toMatchObject({ estado: 'cancelado' })
  })

  test('os achados da auditoria entram como propostas e pendências, nunca aprovados', async () => {
    const ideiaId = await ideiaComProjeto()
    await pedirEspecialista(a.admin, ideiaId, auditoria, AGORA)
    const t = await pedir()
    await enviar(
      a,
      t!,
      {
        tipo: 'turno',
        modelo: 'sonnet',
        saida: {
          mensagem: 'A rota de agendamento não confere quem é o paciente.',
          propostas: {
            decisoes: [{ texto: 'A rota confere o dono do agendamento' }],
            pendencias: [{ texto: 'Conferir o dono do agendamento na rota', bloqueia: true }],
          },
        },
      },
      min(1),
    )
    const mensagem = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId, autor: 'especialista' },
    })
    expect(mensagem.papel).toBe('auditoria')
    const pendencia = await db.registroDaIdeia.findFirstOrThrow({
      where: { ideiaId, tipo: 'pendencia' },
    })
    expect(pendencia).toMatchObject({ estado: 'aberta', bloqueia: true })
    expect(pendencia.origem).toMatchObject({ especialista: 'auditoria' })
    const decisao = await db.registroDaIdeia.findFirstOrThrow({
      where: { ideiaId, tipo: 'decisao', origem: { path: ['especialista'], equals: 'auditoria' } },
    })
    expect(decisao.estado).toBe('proposta')
  })

  test('a resposta da auditoria é gravada com os segredos mascarados', async () => {
    const ideiaId = await ideiaComProjeto()
    await pedirEspecialista(a.admin, ideiaId, auditoria, AGORA)
    const t = await pedir()
    const chave = 'ghp_0123456789abcdefABCDEF0123456789abcd'
    await enviar(
      a,
      t!,
      {
        tipo: 'turno',
        modelo: 'sonnet',
        saida: {
          mensagem: `config/github.ts:3 guarda o token ${chave} no código.`,
          propostas: {
            decisoes: [{ texto: 'Tirar sk-exemplo1234567890 do código' }],
            pendencias: [{ texto: 'Trocar -----BEGIN PRIVATE KEY-----\nMIIE', bloqueia: true }],
          },
        },
      },
      min(1),
    )
    const mensagem = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId, autor: 'especialista' },
    })
    expect(mensagem.texto).toBe('config/github.ts:3 guarda o token [segredo omitido] no código.')
    const registros = await db.registroDaIdeia.findMany({
      where: { ideiaId, origem: { path: ['especialista'], equals: 'auditoria' } },
      orderBy: { tipo: 'asc' },
    })
    expect(registros.map((r) => r.texto)).toEqual([
      'Tirar [segredo omitido] do código',
      'Trocar [segredo omitido]',
    ])
    expect(JSON.stringify(await db.turnoDePlanejamento.findMany())).not.toContain(chave)
  })
})
