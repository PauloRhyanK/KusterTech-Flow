import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  gastoNaChaveDaDemanda,
  gastoNaChaveDaIdeia,
} from '@/modules/fabrica-operacao/gasto-na-chave'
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
        tetoApiUsd: teto,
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
    expect(await gastoNaChaveDaDemanda(db, demandaId)).toBe(3.75)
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
    expect(await gastoNaChaveDaDemanda(db, demandaId)).toBe(1.75)
    expect(await gastoNaChaveDaIdeia(db, ideiaId)).toBe(0.75)
  })

  test('sem gasto nenhum: zero', async () => {
    expect(await gastoNaChaveDaDemanda(db, demandaId)).toBe(0)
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
    expect(await gastoNaChaveDaDemanda(db, demandaId)).toBe(1.5)
    const demanda = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    // a primeira execução já foi na chave
    expect(demanda.avisosDaChave).toEqual([{ tipo: 'passou_para_chave', em: AGORA.toISOString() }])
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
      { tipo: 'passou_para_chave', em: AGORA.toISOString() },
      { tipo: 'custo_nao_informado', em: depois(1).toISOString() },
    ])
    // conta como zero no gasto
    expect(await gastoNaChaveDaDemanda(db, demandaId)).toBe(0)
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
    expect(demanda.avisosDaChave).toEqual([{ tipo: 'passou_para_chave', em: AGORA.toISOString() }])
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
