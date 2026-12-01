/**
 * E22: Codex e Antigravity como parceiro, especialista e crítico no Estúdio, sem troca de executor. Worker falso
 * (a tarefa sai pelo `pedirTarefa`, o resultado volta pelo `receberResultadoDoTurno`). Dados fictícios.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { planoDoPrototipo } from '@/modules/estudio/__fixtures__/plano-mestre'
import { pedirMudancaNaTela } from '@/modules/estudio/canvas-service'
import { pedirEspecialista } from '@/modules/estudio/especialista-service'
import { pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { obterConversa } from '@/modules/estudio/queries'
import { AVISO_DE_FALHAS } from '@/modules/estudio/model'
import { usarFerramenta } from '@/modules/estudio/recepcao-do-worker'
import { liberarWeb } from '@/modules/estudio/service'
import {
  AVISO_DA_WEB_SO_CLAUDE,
  AVISO_DOS_DESENHOS_SEM_ANTIGRAVITY,
  lerFerramentasDoTurno,
} from '@/modules/estudio/turno'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { criarDemandaV2 } from './cenario-de-planejamento'
import {
  AGORA,
  canvasCom,
  ideiaEmConversa,
  min,
  prepararAmbiente,
  registro,
  type Ambiente,
} from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

const TODAS = 'fabrica,fabrica-reserva,fabrica-codex,fabrica-agy'
const CODEX = 'codex:gpt-6.2-sol'
const AGY = 'agy:gemini-4-neon-high'

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-executores@local.test')
  await db.contaDeExecucao.updateMany({
    where: { chave: { in: ['fabrica-codex', 'fabrica-agy'] } },
    data: { ligada: true },
  })
})

afterAll(async () => {
  await db.$disconnect()
})

async function pedir(agora: Date = AGORA, contas: string = TODAS) {
  const r = await pedirTarefa(`Bearer ${a.token}`, agora, 'planejamento,estudio', null, contas)
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

const responder = (t: TarefaParaWorker, saida: unknown, agora: Date = AGORA) =>
  receberResultadoDoTurno(
    a.workerId,
    {
      idExterno: randomUUID(),
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: t.modelo ?? 'opus', saida },
    },
    agora,
  )

async function ideiaCom(parceiro: string): Promise<string> {
  const ideiaId = await ideiaEmConversa(a)
  await db.ideia.update({ where: { id: ideiaId }, data: { parceiro } })
  return ideiaId
}

/** Um turno da conta que acabou a cota, com volta às 16:30 UTC (13:30 em Brasília), numa demanda encerrada. */
async function semCota(conta: string) {
  const demandaId = await criarDemandaV2(a.portal, a.repositorioId)
  await db.demanda.update({ where: { id: demandaId }, data: { encerrada: 'cancelada' } as never })
  await db.turnoDePlanejamento.create({
    data: {
      demandaId,
      finalidade: 'planejar',
      conta,
      iniciadoEm: min(-10),
      encerradoEm: min(-1),
      falhou: true,
      resultado: { tipo: 'limite_de_uso', retornoEm: '2026-12-01T16:30:00.000Z' },
    },
  })
}

const avisos = async (ideiaId: string) =>
  (await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })).map((m) => m.texto)

describe('parceiro de qualquer executor (E22)', () => {
  test('parceiro Codex conversa na conta fabrica-codex, com o executor na tarefa', async () => {
    const ideiaId = await ideiaCom(CODEX)
    const t = await pedir()
    expect(t).toMatchObject({
      finalidade: 'conversar',
      executor: 'codex',
      conta: 'fabrica-codex',
      modelo: 'gpt-6.2-sol',
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ ideiaId, conta: 'fabrica-codex', contaPrevista: 'fabrica-codex' })
  })

  test('parceiro agy pega conta fabrica-agy', async () => {
    await ideiaCom(AGY)
    expect(await pedir()).toMatchObject({
      finalidade: 'conversar',
      executor: 'agy',
      conta: 'fabrica-agy',
      modelo: 'gemini-4-neon-high',
    })
  })

  test('sem conta do Codex espera e avisa, sem Claude; na volta da cota o turno sai no Codex', async () => {
    const ideiaId = await ideiaCom(CODEX)
    await semCota('fabrica-codex')
    expect(await pedir()).toBeNull()
    expect(await pedir(min(1))).toBeNull()
    expect(await avisos(ideiaId)).toEqual([
      'A conta do Codex está sem cota; o turno espera até 13:30.',
    ])
    expect(await db.turnoDePlanejamento.count({ where: { ideiaId } })).toBe(0)
    expect(await pedir(min(91))).toMatchObject({ finalidade: 'conversar', conta: 'fabrica-codex' })
  })

  test('nenhuma máquina com a conta do Codex: espera e avisa uma vez', async () => {
    const ideiaId = await ideiaCom(CODEX)
    expect(await pedir(AGORA, 'fabrica')).toBeNull()
    expect(await pedir(min(1), 'fabrica')).toBeNull()
    expect(await avisos(ideiaId)).toEqual([
      'Nenhuma máquina tem a conta do Codex agora; o turno espera.',
    ])
  })

  test('conta do parceiro desligada depois de configurar: espera e avisa, nunca muda de executor', async () => {
    const ideiaId = await ideiaCom(CODEX)
    await db.contaDeExecucao.update({ where: { chave: 'fabrica-codex' }, data: { ligada: false } })
    expect(await pedir()).toBeNull()
    expect(await avisos(ideiaId)).toEqual([
      'A conta do parceiro está desligada em Contas e cotas; o turno espera.',
    ])
  })

  test('web liberada com parceiro Codex avisa uma vez e roda sem web', async () => {
    const ideiaId = await ideiaCom(CODEX)
    await liberarWeb(a.admin, ideiaId, min(-5))
    const t1 = await pedir()
    expect(t1!.conversa!.ferramentas.web).toBe(false)
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t1!.execucaoId } })
    expect(lerFerramentasDoTurno(turno.ferramentas).web).toBe(false)
    expect(await responder(t1!, { mensagem: 'Combinado.' })).toBe('aplicado')
    await db.mensagemDaIdeia.create({
      data: { ideiaId, autor: 'dono', texto: 'E o horário?', criadaEm: min(2) },
    })
    const t2 = await pedir(min(3))
    expect(t2!.conversa!.ferramentas.web).toBe(false)
    expect((await avisos(ideiaId)).filter((t) => t === AVISO_DA_WEB_SO_CLAUDE)).toHaveLength(1)
    const tela = await obterConversa(a.admin, ideiaId, min(3))
    expect(tela?.ideia).toMatchObject({ webLiberada: true, pesquisaSoComClaude: true })
  })

  test('parceiro Antigravity conversa sem "Diagramas e Canvas" e avisa uma vez', async () => {
    const ideiaId = await ideiaCom(AGY)
    const t = await pedir()
    expect(t!.conversa!.ferramentas.liberadas).not.toContain('diagramas_e_telas')
    expect(await avisos(ideiaId)).toEqual([AVISO_DOS_DESENHOS_SEM_ANTIGRAVITY])
  })
})

describe('desenhar segue o parceiro (E22)', () => {
  async function pedidoNaTela(parceiro: string) {
    const ideiaId = await ideiaCom(parceiro)
    const [tela] = await canvasCom(ideiaId, [['aprovada']])
    await db.versaoDaTela.update({
      where: { id: tela!.versoes[0]! },
      data: { html: '<main><button data-doop-id="confirmar">Confirmar</button></main>' },
    })
    const { pedidoId } = await pedirMudancaNaTela(
      a.admin,
      tela!.telaId,
      {
        versaoBaseId: tela!.versoes[0]!,
        elemento: { doopId: 'confirmar', seletor: 'body>main', nome: 'Confirmar', texto: '' },
        texto: 'Deixar maior',
      },
      min(-1),
    )
    return { ideiaId, pedidoId }
  }

  test('parceiro Codex desenha na conta do Codex', async () => {
    await pedidoNaTela(CODEX)
    expect(await pedir()).toMatchObject({
      finalidade: 'desenhar',
      executor: 'codex',
      conta: 'fabrica-codex',
    })
  })

  test('parceiro Antigravity não desenha: o pedido falha com o aviso e o desenho não vai ao worker', async () => {
    const { ideiaId, pedidoId } = await pedidoNaTela(AGY)
    const t = await pedir()
    expect(t?.finalidade).not.toBe('desenhar')
    expect((await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId } })).estado).toBe(
      'falhou',
    )
    expect(await avisos(ideiaId)).toContain(
      'O Antigravity ainda não desenha telas; o pedido na tela 1 foi cancelado. Para desenhar, use o Claude ou o Codex.',
    )
  })
})

describe('especialista e crítico de qualquer executor (E22)', () => {
  test('especialista Codex sem cota espera, o parceiro segue', async () => {
    const ideiaId = await ideiaCom('claude:opus')
    const { pedidoId } = await pedirEspecialista(
      a.admin,
      ideiaId,
      { papel: 'seguranca', modelo: CODEX, pergunta: 'Dado de saúde?' },
      min(-1),
    )
    await semCota('fabrica-codex')
    const t = await pedir()
    expect(t).toMatchObject({ finalidade: 'conversar', executor: 'claude', conta: 'fabrica' })
    const pedido = await db.pedidoDeEspecialista.findUniqueOrThrow({ where: { id: pedidoId } })
    expect(pedido.estado).toBe('aberto')
    expect(await avisos(ideiaId)).toContain(
      'A conta do Codex está sem cota; o turno espera até 13:30.',
    )
  })

  test('especialista Antigravity com cota roda na conta dele', async () => {
    const ideiaId = await ideiaCom('claude:opus')
    await pedirEspecialista(
      a.admin,
      ideiaId,
      { papel: 'dados', modelo: AGY, pergunta: 'Guardar por quanto tempo?' },
      min(-1),
    )
    expect(await pedir()).toMatchObject({
      finalidade: 'especialista',
      executor: 'agy',
      conta: 'fabrica-agy',
      modelo: 'gemini-4-neon-high',
    })
  })

  test('crítico do plano de parceiro Codex roda em Claude Sonnet', async () => {
    const ideiaId = await ideiaCom(CODEX)
    const telas = await canvasCom(ideiaId, [['aprovada'], ['aprovada'], ['aprovada'], ['aprovada']])
    const pendenciaId = await registro(ideiaId, 'WhatsApp ou e-mail?', 'pendencia', 'aberta', true)
    const ids = telas.map((x) => x.telaId) as [string, string, string, string]
    await pedirConsolidacao(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: a.repositorioId, temTela: true, telas: ids },
      min(-1),
    )
    const consolidar = await pedir()
    expect(consolidar).toMatchObject({
      finalidade: 'consolidar',
      executor: 'codex',
      modelo: 'gpt-6.2-sol',
    })
    const plano = planoDoPrototipo({ repositorioId: a.repositorioId, telas: ids, pendenciaId })
    expect(await responder(consolidar!, plano)).toBe('aplicado')
    expect(await pedir(min(1))).toMatchObject({
      finalidade: 'criticar_plano',
      executor: 'claude',
      modelo: 'sonnet',
    })
  })
})

describe('resposta estruturada no Codex e no Antigravity (E22)', () => {
  const usar = (turnoId: string, corpo: unknown) =>
    usarFerramenta(
      `Bearer ${a.token}`,
      turnoId,
      {
        authorization: `Bearer ${a.token}`,
        contentType: 'application/json',
        contentLength: null,
        corpo: async () => JSON.stringify(corpo),
      },
      AGORA,
    )

  test('ideia com parceiro Codex conversa, pede a base de conhecimento e grava a mensagem com "Codex GPT-6.2 Sol"', async () => {
    const ideiaId = await ideiaCom(CODEX)
    const t = await pedir()
    expect(t).toMatchObject({ finalidade: 'conversar', executor: 'codex' })
    expect(t!.conversa!.ferramentas.liberadas).toContain('conhecimento')
    const r = await usar(t!.execucaoId, { ferramenta: 'conhecimento', consulta: 'retorno' })
    expect(r.status).toBe(200)
    expect(
      await responder(t!, {
        mensagem: 'Pela base, o retorno é até 30 dias.',
        ferramentasUsadas: [{ nome: 'conhecimento', resumo: 'Retorno', fontes: [] }],
      }),
    ).toBe('aplicado')
    const tela = await obterConversa(a.admin, ideiaId, min(1))
    const fala = tela!.mensagens.find((m) => m.autor === 'parceiro')
    expect(fala).toMatchObject({
      quem: 'Codex GPT-6.2 Sol',
      texto: 'Pela base, o retorno é até 30 dias.',
    })
    expect(tela!.ideia.parceiroRotulo).toBe('Codex · GPT-6.2 Sol')
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ conta: 'fabrica-codex', modelo: 'gpt-6.2-sol' })
  })

  test('especialista Antigravity fala com o rótulo do executor real', async () => {
    const ideiaId = await ideiaCom('claude:opus')
    await pedirEspecialista(
      a.admin,
      ideiaId,
      { papel: 'dados', modelo: AGY, pergunta: 'Guardar por quanto tempo?' },
      min(-1),
    )
    const t = await pedir()
    expect(t?.finalidade).toBe('especialista')
    expect(await responder(t!, { mensagem: 'Cinco anos, pela regra do conselho.' })).toBe(
      'aplicado',
    )
    const tela = await obterConversa(a.admin, ideiaId, min(1))
    expect(tela!.mensagens.find((m) => m.autor === 'especialista')?.rotulo).toBe(
      'Especialista em dados · Antigravity Gemini 4 Neon · segunda opinião',
    )
  })

  test('três falhas seguidas no Codex param a vez com o aviso de sempre, sem mudar o painel', async () => {
    const ideiaId = await ideiaCom(CODEX)
    const antes = await db.registroDaIdeia.count({ where: { ideiaId } })
    let agora = AGORA
    for (let i = 0; i < 3; i++) {
      const t = await pedir(agora)
      expect(t).toMatchObject({ finalidade: 'conversar', executor: 'codex' })
      const r = await receberResultadoDoTurno(
        a.workerId,
        {
          idExterno: randomUUID(),
          turnoId: t!.execucaoId,
          geracao: 1,
          resultado: {
            tipo: 'saida_invalida',
            motivo: 'o agente não trouxe a resposta entre os marcadores',
          },
        },
        agora,
      )
      expect(r).toBe('aplicado')
      agora = new Date(agora.getTime() + 60 * 60_000)
    }
    expect(await pedir(agora)).toBeNull()
    expect(await avisos(ideiaId)).toEqual([AVISO_DE_FALHAS])
    expect(await db.registroDaIdeia.count({ where: { ideiaId } })).toBe(antes)
  })
})

describe('segredo copiado pelo agente nunca é gravado (revisão do #384)', () => {
  const TOKEN = 'ghp_' + 'ficticio0'.repeat(4)

  test('a resposta da conversa é mascarada antes de gravar mensagem e propostas', async () => {
    const ideiaId = await ideiaCom(CODEX)
    const t = await pedir()
    expect(
      await responder(t!, {
        mensagem: `Achei a chave ${TOKEN} no projeto.`,
        propostas: { decisoes: [{ texto: `Trocar ${TOKEN} por variável` }] },
      }),
    ).toBe('aplicado')
    const textos = [
      ...(await db.mensagemDaIdeia.findMany({ where: { ideiaId } })).map((m) => m.texto),
      ...(await db.registroDaIdeia.findMany({ where: { ideiaId } })).map((r) => r.texto),
    ]
    expect(textos.join('\n')).not.toContain(TOKEN)
    expect(textos).toContain('Achei a chave [segredo omitido] no projeto.')
    expect(textos).toContain('Trocar [segredo omitido] por variável')
  })

  test('o desenho mascara o texto e mantém o HTML da tela como veio', async () => {
    const ideiaId = await ideiaCom(CODEX)
    const [tela] = await canvasCom(ideiaId, [['aprovada']])
    await db.versaoDaTela.update({
      where: { id: tela!.versoes[0]! },
      data: { html: '<main><button data-doop-id="confirmar">Confirmar</button></main>' },
    })
    await pedirMudancaNaTela(
      a.admin,
      tela!.telaId,
      {
        versaoBaseId: tela!.versoes[0]!,
        elemento: { doopId: 'confirmar', seletor: 'body>main', nome: 'Confirmar', texto: '' },
        texto: 'Deixar maior',
      },
      min(-1),
    )
    const t = await pedir()
    expect(t?.finalidade).toBe('desenhar')
    const imagem =
      'data:image/png;base64,' + 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk'.repeat(3)
    const html = `<main><img src="${imagem}"><button data-doop-id="confirmar" class="maior">Confirmar</button></main>`
    expect(
      await responder(t!, {
        mensagem: `Fiz maior; vi ${TOKEN} no pacote.`,
        resumo: 'Botão maior',
        mudancas: [{ sinal: '~', texto: `Botão maior ${TOKEN}` }],
        html,
      }),
    ).toBe('aplicado')
    const nova = await db.versaoDaTela.findFirstOrThrow({
      where: { telaId: tela!.telaId },
      orderBy: { numero: 'desc' },
    })
    expect(nova.html).toBe(html)
    expect(JSON.stringify(nova)).not.toContain(TOKEN)
    const mensagens = await db.mensagemDaIdeia.findMany({ where: { ideiaId } })
    expect(mensagens.map((m) => m.texto).join('\n')).not.toContain(TOKEN)
  })
})
