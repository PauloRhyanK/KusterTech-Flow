import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  gastoPorContaDaDemanda,
  gastoPorContaDaIdeia,
} from '@/modules/fabrica-operacao/gasto-na-chave'
import { pegarTurno } from '@/modules/fabrica-operacao/planejamento'
import { receberResultadoDoWorker } from '@/modules/fabrica-operacao/recepcao'
import {
  criarWorker,
  pegarTarefa,
  receberResultado,
  registrarContas,
  registrarPlanoAprovado,
  type EtapaDoPlano,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'
import { criarDemandaV2 } from './cenario-de-planejamento'
import { cifraDeTeste } from './chave-de-teste'

const AGORA = new Date('2026-12-01T15:00:00.000Z')
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

let admin: Sujeito
let projetoId: string
let repositorioId: string
let demandaId: string
let w1: string
let token1: string

/** Uma demanda nova do projeto, com a fila e o teto pedidos. */
async function criarDemanda(fila: string[], teto: number | null): Promise<string> {
  return (
    await db.demanda.create({
      data: {
        projetoId,
        repositorioId,
        titulo: 'Piloto da chave',
        nivel: 'VAI_SOZINHO',
        temTela: false,
        origem: 'FLOW',
        etapas: MODELO_PADRAO as never,
        etapaAtual: 'recebida',
        modeloEscolhido: 'claude:sonnet',
        filaDeContas: fila,
        tetosApiUsd: teto === null ? {} : { 'fabrica-api': teto },
      } as never,
    })
  ).id
}

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-gasto@local.test',
    nome: 'Admin Gasto',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetoId = (await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9201),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/flow',
        urlHtml: 'https://github.com/exemplo/flow',
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  // a chave de API é só um registro: o arquivo da chave fica na oficina, nunca aqui
  await db.contaDeExecucao.create({
    data: {
      chave: 'fabrica-api',
      tipo: 'api',
      chaveApiCifrada: cifraDeTeste(),
      executor: 'claude',
      rotulo: 'Chave de API',
      ordem: 5,
      ligada: true,
      modeloPadrao: 'sonnet',
      modelos: ['opus', 'sonnet', 'haiku'],
    },
  })
  demandaId = await criarDemanda(['fabrica-api'], 10)
  const criado = await criarWorker(admin, 'oficina-1')
  w1 = criado.id
  token1 = criado.token
  await registrarContas(w1, 'fabrica-reserva, fabrica-api', AGORA)
})

afterAll(async () => {
  await db.$disconnect()
})

const etapa = (chave: string): EtapaDoPlano => ({
  chave,
  tipo: 'implementacao',
  papel: 'backend',
  instrucoes: `Faça ${chave}.`,
  verificacao: 'pnpm test',
  repositorioId,
  arquivos: [`src/${chave}/**`],
  dependeDe: [],
  prioridade: 0,
})

const plano = (demanda: string, etapas: EtapaDoPlano[]) =>
  registrarPlanoAprovado(admin, {
    demandaId: demanda,
    conteudo: { objetivo: 'x', triagem: { risco: 'medio' } },
    etapas,
  })

/** Execuções já encerradas na primeira etapa da demanda, uma por conta e custo. */
async function execucoesEncerradas(demanda: string, custos: [string, number | null][]) {
  const { id: etapaId } = await db.etapaOperacional.findFirstOrThrow({
    where: { revisao: { plano: { demandaId: demanda } } },
  })
  for (const [i, [conta, custoUsd]] of custos.entries()) {
    await db.execucaoOperacional.create({
      data: {
        etapaId,
        tentativa: i + 1,
        papel: 'backend',
        executor: 'claude',
        conta,
        custoUsd,
        iniciadaEm: AGORA,
        encerradaEm: AGORA,
      },
    })
  }
}

const turnoNaConta = (
  conta: string,
  custoUsd: number,
  dono: { demandaId?: string; ideiaId?: string },
) =>
  db.turnoDePlanejamento.create({
    data: {
      // turno de ideia é conversa do Estúdio; o de demanda, planejamento
      finalidade: dono.ideiaId ? 'conversar' : 'planejar',
      conta,
      custoUsd,
      encerradoEm: AGORA,
      ...dono,
    },
  })

const execucao = (id: string) => db.execucaoOperacional.findUniqueOrThrow({ where: { id } })

describe('gasto na chave de API', () => {
  test('soma só as execuções da demanda na conta api', async () => {
    await plano(demandaId, [etapa('a')])
    await execucoesEncerradas(demandaId, [
      ['fabrica-api', 1.25],
      ['fabrica-api', 2.5],
      ['fabrica-reserva', 9],
      ['fabrica-api', null],
    ])
    // outra demanda gastando na chave não entra nesta
    const outra = await criarDemanda(['fabrica-api'], 10)
    await plano(outra, [etapa('z')])
    await execucoesEncerradas(outra, [['fabrica-api', 4]])
    expect((await gastoPorContaDaDemanda(db, demandaId)).get('fabrica-api') ?? 0).toBe(3.75)
  })

  test('turno do Estúdio na chave com a demanda entra na soma; o da ideia fica na ideia', async () => {
    await plano(demandaId, [etapa('a')])
    await execucoesEncerradas(demandaId, [['fabrica-api', 1.25]])
    await turnoNaConta('fabrica-api', 0.5, { demandaId })
    await turnoNaConta('fabrica-reserva', 3, { demandaId })
    const ideiaId = (
      await db.ideia.create({
        data: { titulo: 'Ideia', origem: 'ideia', escopo: {}, ferramentas: {} },
      })
    ).id
    await turnoNaConta('fabrica-api', 0.75, { ideiaId })
    await turnoNaConta('fabrica', 2, { ideiaId })
    expect((await gastoPorContaDaDemanda(db, demandaId)).get('fabrica-api') ?? 0).toBe(1.75)
    expect((await gastoPorContaDaIdeia(db, ideiaId)).get('fabrica-api') ?? 0).toBe(0.75)
  })

  test('sem gasto nenhum: zero', async () => {
    expect((await gastoPorContaDaDemanda(db, demandaId)).get('fabrica-api') ?? 0).toBe(0)
  })
})

describe('orçamento enviado ao worker', () => {
  test('tarefa roteada para a chave sai com orcamentoUsd = teto − gasto', async () => {
    await turnoNaConta('fabrica-api', 2.5, { demandaId })
    await plano(demandaId, [etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ etapaChave: 'a', conta: 'fabrica-api', orcamentoUsd: 7.5 })
  })

  test('tarefa numa assinatura da fila sai com orcamentoUsd null', async () => {
    const naReserva = await criarDemanda(['fabrica-reserva', 'fabrica-api'], 10)
    await plano(naReserva, [etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ conta: 'fabrica-reserva', orcamentoUsd: null })
  })

  test('no máximo uma execução aberta na chave por demanda: a segunda etapa espera', async () => {
    await plano(demandaId, [etapa('a'), etapa('b')])
    const primeira = await pegarTarefa(w1, AGORA)
    expect(primeira).toMatchObject({ conta: 'fabrica-api', orcamentoUsd: 10 })
    // a outra etapa não colide em arquivos, mas a chave da demanda já está em uso
    expect(await pegarTarefa(w1, depois(1))).toBeNull()
    await receberResultado(
      w1,
      {
        idExterno: 'res-1',
        execucaoId: primeira!.execucaoId,
        geracao: 1,
        resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/1' },
        custoUsd: 4,
      },
      depois(2),
    )
    // encerrada a primeira, a segunda leva o que sobrou do teto
    expect(await pegarTarefa(w1, depois(3))).toMatchObject({
      conta: 'fabrica-api',
      orcamentoUsd: 6,
    })
  })

  test('chave ocupada não é conta livre: [chave, reserva] → a segunda etapa vai para a reserva', async () => {
    const chavePrimeiro = await criarDemanda(['fabrica-api', 'fabrica-reserva'], 10)
    await plano(chavePrimeiro, [etapa('a'), etapa('b')])
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ conta: 'fabrica-api', orcamentoUsd: 10 })
    const segunda = await pegarTarefa(w1, depois(1))
    expect(segunda).toMatchObject({ conta: 'fabrica-reserva', orcamentoUsd: null })
    expect(await execucao(segunda!.execucaoId)).toMatchObject({ contaPrevista: 'fabrica-api' })
  })

  test('turno do Estúdio aberto na chave com a demanda também ocupa a chave', async () => {
    await db.turnoDePlanejamento.create({
      data: { finalidade: 'planejar', conta: 'fabrica-api', demandaId, iniciadoEm: AGORA },
    })
    await plano(demandaId, [etapa('a')])
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    // turno encerrado: a chave volta a servir
    await db.turnoDePlanejamento.updateMany({ where: { demandaId }, data: { encerradoEm: AGORA } })
    expect(await pegarTarefa(w1, depois(1))).toMatchObject({ conta: 'fabrica-api' })
  })

  test('orçamento arredondado a 4 casas: gasto 0,1 + 0,2 e teto 10 → 9.7 exato', async () => {
    await plano(demandaId, [etapa('a')])
    await execucoesEncerradas(demandaId, [['fabrica-api', 0.1]])
    await turnoNaConta('fabrica-api', 0.2, { demandaId })
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ conta: 'fabrica-api', orcamentoUsd: 9.7 })
  })
})

describe('custo no resultado do worker', () => {
  test('resultado com custoUsd 1.5 grava 1.5000 na execução', async () => {
    await plano(demandaId, [etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(
      await receberResultado(
        w1,
        {
          idExterno: 'res-custo',
          execucaoId: t!.execucaoId,
          geracao: 1,
          resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/2' },
          custoUsd: 1.5,
        },
        depois(1),
      ),
    ).toBe('aplicado')
    expect((await execucao(t!.execucaoId)).custoUsd?.toFixed(4)).toBe('1.5000')
    expect((await gastoPorContaDaDemanda(db, demandaId)).get('fabrica-api') ?? 0).toBe(1.5)
    const demanda = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    // a primeira execução já foi na chave
    expect(demanda.avisosDaChave).toEqual([
      { tipo: 'passou_para_chave', conta: 'fabrica-api', em: AGORA.toISOString() },
    ])
  })

  test('resultado sem custoUsd na chave grava null e avisa custo não informado na demanda', async () => {
    await plano(demandaId, [etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    await receberResultado(
      w1,
      {
        idExterno: 'res-sem-custo',
        execucaoId: t!.execucaoId,
        geracao: 1,
        resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/3' },
      },
      depois(1),
    )
    expect((await execucao(t!.execucaoId)).custoUsd).toBeNull()
    const demanda = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(demanda.avisosDaChave).toEqual([
      { tipo: 'passou_para_chave', conta: 'fabrica-api', em: AGORA.toISOString() },
      { tipo: 'custo_nao_informado', em: depois(1).toISOString() },
    ])
    // conta como zero no gasto
    expect((await gastoPorContaDaDemanda(db, demandaId)).get('fabrica-api') ?? 0).toBe(0)
  })

  test('reconciliar sem custoUsd numa execução da chave não avisa custo não informado', async () => {
    await plano(demandaId, [etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ conta: 'fabrica-api' })
    // a reserva venceu: a mesma execução volta como reconciliar, que não roda o agente (sem custo)
    const reconciliar = await pegarTarefa(w1, depois(60 * 24))
    expect(reconciliar).toMatchObject({
      execucaoId: t!.execucaoId,
      tipo: 'reconciliar',
      geracao: 2,
    })
    await receberResultado(
      w1,
      {
        idExterno: 'res-reconciliar',
        execucaoId: t!.execucaoId,
        geracao: 2,
        resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/5' },
      },
      depois(60 * 24 + 1),
    )
    const demanda = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(demanda.avisosDaChave).toEqual([
      { tipo: 'passou_para_chave', conta: 'fabrica-api', em: AGORA.toISOString() },
    ])
  })

  test('resultado sem custoUsd numa assinatura não avisa nada', async () => {
    const naReserva = await criarDemanda(['fabrica-reserva'], null)
    await plano(naReserva, [etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ conta: 'fabrica-reserva' })
    await receberResultado(
      w1,
      {
        idExterno: 'res-reserva',
        execucaoId: t!.execucaoId,
        geracao: 1,
        resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/4' },
      },
      depois(1),
    )
    const demanda = await db.demanda.findUniqueOrThrow({ where: { id: naReserva } })
    expect(demanda.avisosDaChave).toEqual([])
  })

  test('a recepção HTTP aceita custoUsd no corpo e recusa custo negativo', async () => {
    await plano(demandaId, [etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    const entrada = (corpo: unknown) => {
      const texto = JSON.stringify(corpo)
      return {
        authorization: `Bearer ${token1}`,
        contentType: 'application/json',
        contentLength: String(Buffer.byteLength(texto)),
        corpo: async () => texto,
      }
    }
    const envio = (custoUsd: number) => ({
      idExterno: `http-${custoUsd}`,
      geracao: 1,
      resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/5' },
      custoUsd,
    })
    expect((await receberResultadoDoWorker(t!.execucaoId, entrada(envio(-1)), AGORA)).status).toBe(
      422,
    )
    expect(await receberResultadoDoWorker(t!.execucaoId, entrada(envio(0.25)), AGORA)).toEqual({
      status: 200,
      corpo: { resultado: 'aplicado' },
    })
    expect((await execucao(t!.execucaoId)).custoUsd?.toFixed(4)).toBe('0.2500')
  })
})

describe('fila nos gates e no planejamento (F4)', () => {
  const SHA = 'a'.repeat(40)

  /** A etapa da demanda com o PR aberto e a verificação verde no head: a próxima tarefa é o gate `revisar`. */
  async function prontaParaRevisar(demanda: string) {
    await plano(demanda, [etapa('a')])
    const { id } = await db.etapaOperacional.findFirstOrThrow({
      where: { revisao: { plano: { demandaId: demanda } } },
    })
    await db.etapaOperacional.update({
      where: { id },
      data: {
        estado: 'aguardando_gates',
        headSha: SHA,
        prUrl: 'https://github.com/exemplo/flow/pull/9',
      },
    })
    await db.evidenciaDaEtapa.create({
      data: { etapaId: id, tipo: 'verificacao', sha: SHA, dados: { codigo: 0 } },
    })
  }

  test('revisar segue a fila: reserva fora do ar → sai na chave, com orçamento e aviso', async () => {
    const demanda = await criarDemanda(['fabrica-reserva', 'fabrica-api'], 10)
    // a reserva está ligada, mas nenhum worker a declara agora
    await registrarContas(w1, 'fabrica, fabrica-api', AGORA)
    await prontaParaRevisar(demanda)
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ finalidade: 'revisar', conta: 'fabrica-api', orcamentoUsd: 10 })
    expect(await execucao(t!.execucaoId)).toMatchObject({ contaPrevista: 'fabrica-reserva' })
    const { avisosDaChave } = await db.demanda.findUniqueOrThrow({ where: { id: demanda } })
    expect(avisosDaChave).toEqual([
      { tipo: 'passou_para_chave', conta: 'fabrica-api', em: AGORA.toISOString() },
    ])
  })

  test('fila do Codex: o gate revisar segue no Claude, sem a fila (D1)', async () => {
    const demanda = await criarDemanda(['fabrica-codex'], null)
    await db.contaDeExecucao.update({ where: { chave: 'fabrica-codex' }, data: { ligada: true } })
    await db.demanda.update({
      where: { id: demanda },
      data: { modeloEscolhido: 'codex:gpt-6.2-sol' },
    })
    await registrarContas(w1, 'fabrica, fabrica-codex', AGORA)
    await prontaParaRevisar(demanda)
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ finalidade: 'revisar', executor: 'claude', conta: 'fabrica' })
    expect(t!.orcamentoUsd ?? null).toBeNull()
  })

  test('revisão vencida na chave fora deste worker não trava a reconciliação de outra vencida', async () => {
    const demanda = await criarDemanda(['fabrica-reserva', 'fabrica-api'], 10)
    await registrarContas(w1, 'fabrica', AGORA)
    await plano(demanda, [etapa('a'), etapa('b')])
    const [a, b] = await db.etapaOperacional.findMany({
      where: { revisao: { plano: { demandaId: demanda } } },
      orderBy: { chave: 'asc' },
    })
    const vencida = (etapaId: string, finalidade: string, conta: string, min: number) =>
      db.execucaoOperacional.create({
        data: {
          etapaId,
          tentativa: 1,
          papel: finalidade === 'revisar' ? 'revisor' : 'backend',
          finalidade,
          executor: 'claude',
          conta,
          modelo: 'sonnet',
          sha: finalidade === 'revisar' ? SHA : null,
          workerId: w1,
          geracao: 1,
          reservaExpiraEm: depois(min),
          iniciadaEm: depois(min - 30),
        },
      })
    // a mais antiga é a revisão na chave, que este worker não declara
    const revisao = await vencida(a!.id, 'revisar', 'fabrica-api', -20)
    const outra = await vencida(b!.id, 'executar', 'fabrica', -10)
    const pegas = [await pegarTarefa(w1, AGORA), await pegarTarefa(w1, depois(1))]
    expect(pegas.map((t) => t?.execucaoId).sort()).toEqual([revisao.id, outra.id].sort())
  })

  test('revisar com a chave no teto espera e avisa o teto', async () => {
    const demanda = await criarDemanda(['fabrica-api'], 1)
    await turnoNaConta('fabrica-api', 1, { demandaId: demanda })
    await registrarContas(w1, 'fabrica, fabrica-api', AGORA)
    await prontaParaRevisar(demanda)
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    const { avisosDaChave } = await db.demanda.findUniqueOrThrow({ where: { id: demanda } })
    expect(avisosDaChave).toEqual([{ tipo: 'teto', conta: 'fabrica-api', em: AGORA.toISOString() }])
  })

  test('sem fila, o gate revisar fica como antes: assinatura, sem orçamento', async () => {
    const demanda = await criarDemanda([], null)
    await registrarContas(w1, 'fabrica, fabrica-api', AGORA)
    await prontaParaRevisar(demanda)
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ finalidade: 'revisar', conta: 'fabrica' })
    expect(t!.orcamentoUsd ?? null).toBeNull()
  })

  test('planejar segue a fila da demanda: reserva fora do ar → sai na chave, com orçamento', async () => {
    const demanda = await criarDemandaV2(projetoId, repositorioId)
    await db.demanda.update({
      where: { id: demanda },
      data: {
        modeloEscolhido: 'claude:sonnet',
        filaDeContas: ['fabrica-reserva', 'fabrica-api'],
        tetosApiUsd: { 'fabrica-api': 10 },
      },
    })
    await registrarContas(w1, 'fabrica, fabrica-api', AGORA)
    const t = await pegarTurno(w1, AGORA)
    expect(t).toMatchObject({ finalidade: 'planejar', conta: 'fabrica-api', orcamentoUsd: 10 })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ conta: 'fabrica-api', contaPrevista: 'fabrica-reserva' })
  })

  test('sem fila, planejar fica como antes: assinatura, sem orçamento', async () => {
    await criarDemandaV2(projetoId, repositorioId)
    await registrarContas(w1, 'fabrica, fabrica-api', AGORA)
    const t = await pegarTurno(w1, AGORA)
    expect(t).toMatchObject({ finalidade: 'planejar', conta: 'fabrica' })
    expect(t!.orcamentoUsd ?? null).toBeNull()
  })
})
