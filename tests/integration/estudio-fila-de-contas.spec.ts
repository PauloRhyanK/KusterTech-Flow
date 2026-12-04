/**
 * Fila de contas no Estúdio: o turno da ideia segue a fila do dono (com o orçamento da chave de API), a ideia sem
 * fila nunca usa nem prevê a chave, e o custo do turno volta do worker. Worker falso; dados fictícios.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { AVISO_DO_TETO_DA_CHAVE } from '@/modules/estudio/turno'
import { receberResultadoDoWorker, pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { criarDemandaV2 } from './cenario-de-planejamento'
import {
  AGORA,
  ideiaEmConversa,
  min,
  prepararAmbiente,
  type Ambiente,
} from './estudio-plano-mestre-cenario'
import { cifraDeTeste } from './chave-de-teste'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

const CONTAS = 'fabrica,fabrica-reserva,fabrica-api'

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-fila-estudio@local.test')
  // a chave de API é só um registro (o arquivo da chave fica na oficina); ordem menor que todas de propósito
  await db.contaDeExecucao.create({
    data: {
      chave: 'fabrica-api',
      tipo: 'api',
      chaveApiCifrada: cifraDeTeste(),
      executor: 'claude',
      rotulo: 'Chave de API',
      ordem: 0,
      ligada: true,
      modeloPadrao: 'sonnet',
      modelos: ['opus', 'sonnet', 'haiku'],
    },
  })
})

afterAll(async () => {
  await db.$disconnect()
})

async function pedir(agora: Date = AGORA, contas: string = CONTAS) {
  const r = await pedirTarefa(`Bearer ${a.token}`, agora, 'planejamento,estudio', null, contas)
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

const turnoDa = (t: TarefaParaWorker) =>
  db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t.execucaoId } })

async function ideiaComFila(contas: string[], teto: number | null): Promise<string> {
  const ideiaId = await ideiaEmConversa(a)
  await db.ideia.update({
    where: { id: ideiaId },
    data: { filaDeContas: contas, tetosApiUsd: teto === null ? {} : { 'fabrica-api': teto } },
  })
  return ideiaId
}

/** Um turno da conta que acabou a cota, com volta às 16:30 UTC, numa demanda encerrada. */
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

/** Um turno já encerrado da ideia na chave, com o custo informado. */
async function gastoNaChave(ideiaId: string, custoUsd: number) {
  await db.turnoDePlanejamento.create({
    data: {
      ideiaId,
      finalidade: 'conversar',
      conta: 'fabrica-api',
      iniciadoEm: min(-30),
      encerradoEm: min(-20),
      custoUsd,
    },
  })
}

describe('ideia sem fila', () => {
  test('a chave com ordem menor nunca é a conta nem a prevista do turno', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const t = await pedir()
    expect(t).toMatchObject({ finalidade: 'conversar', conta: 'fabrica', orcamentoUsd: null })
    expect(await turnoDa(t!)).toMatchObject({ ideiaId, conta: 'fabrica', contaPrevista: 'fabrica' })
  })

  test('a principal sem cota: a reserva, com a troca registrada a partir da principal', async () => {
    await ideiaEmConversa(a)
    await semCota('fabrica')
    const t = await pedir()
    expect(t).toMatchObject({ conta: 'fabrica-reserva' })
    expect(await turnoDa(t!)).toMatchObject({
      conta: 'fabrica-reserva',
      contaPrevista: 'fabrica',
    })
  })
})

describe('ideia com fila', () => {
  test('reserva sem cota: o turno sai na chave com o orçamento (teto − gasto da ideia)', async () => {
    const ideiaId = await ideiaComFila(['fabrica-reserva', 'fabrica-api'], 5)
    await gastoNaChave(ideiaId, 1.25)
    await semCota('fabrica-reserva')
    const t = await pedir()
    expect(t).toMatchObject({
      finalidade: 'conversar',
      executor: 'claude',
      conta: 'fabrica-api',
      modelo: 'opus',
      orcamentoUsd: 3.75,
    })
    expect(await turnoDa(t!)).toMatchObject({
      conta: 'fabrica-api',
      contaPrevista: 'fabrica-reserva',
    })
  })

  test('reserva livre: a reserva, sem orçamento', async () => {
    await ideiaComFila(['fabrica-reserva', 'fabrica-api'], 5)
    expect(await pedir()).toMatchObject({ conta: 'fabrica-reserva', orcamentoUsd: null })
  })

  test('chave no teto e só ela na fila: o turno espera e avisa uma vez', async () => {
    const ideiaId = await ideiaComFila(['fabrica-api'], 5)
    await gastoNaChave(ideiaId, 5)
    expect(await pedir()).toBeNull()
    expect(await pedir(min(1))).toBeNull()
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.map((m) => m.texto)).toEqual([AVISO_DO_TETO_DA_CHAVE])
    // a ideia não tem tela de teto nem de fila: o aviso não promete o que o dono não acha
    expect(AVISO_DO_TETO_DA_CHAVE).toBe(
      'A chave de API chegou ao teto desta ideia; o planejamento espera.',
    )
  })

  test('o custo do turno volta do worker e entra no gasto da ideia', async () => {
    await ideiaComFila(['fabrica-api'], 5)
    const t = await pedir()
    expect(t).toMatchObject({ conta: 'fabrica-api', orcamentoUsd: 5 })
    const texto = JSON.stringify({
      idExterno: randomUUID(),
      geracao: 1,
      resultado: { tipo: 'turno', modelo: 'opus', saida: { mensagem: 'Combinado.' } },
      custoUsd: 0.4321,
    })
    const r = await receberResultadoDoWorker(
      t!.execucaoId,
      {
        authorization: `Bearer ${a.token}`,
        contentType: 'application/json',
        contentLength: String(Buffer.byteLength(texto)),
        corpo: async () => texto,
      },
      AGORA,
    )
    expect(r).toEqual({ status: 200, corpo: { resultado: 'aplicado' } })
    expect((await turnoDa(t!)).custoUsd?.toFixed(4)).toBe('0.4321')
  })
})
