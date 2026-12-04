import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import {
  contasOcupadasNaDemanda,
  contasOcupadasNaIdeia,
  gastoPorContaDaDemanda,
  gastoPorContaDaIdeia,
} from '@/modules/fabrica-operacao/gasto-na-chave'
import { limparBanco } from './banco-de-teste'
import { cifraDeTeste } from './chave-de-teste'

const AGORA = new Date('2026-12-01T15:00:00.000Z')

let demandaId: string
let ideiaId: string

const conta = (chave: string, ordem: number) =>
  db.contaDeExecucao.create({
    data: {
      chave,
      tipo: 'api',
      chaveApiCifrada: cifraDeTeste(),
      executor: 'claude',
      rotulo: chave,
      ordem,
      ligada: true,
      modeloPadrao: 'sonnet',
      modelos: ['sonnet'],
    },
  })

const turno = (
  contaDoTurno: string,
  custoUsd: number | null,
  dono: { demandaId?: string; ideiaId?: string },
  aberto = false,
) =>
  db.turnoDePlanejamento.create({
    data: {
      finalidade: dono.ideiaId ? 'conversar' : 'planejar',
      conta: contaDoTurno,
      custoUsd,
      encerradoEm: aberto ? null : AGORA,
      ...dono,
    },
  })

beforeEach(async () => {
  await limparBanco()
  await conta('fabrica-api', 5)
  await conta('fabrica-api-2', 6)
  const projetoId = (await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } }))
    .id
  const repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9202),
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
  demandaId = (
    await db.demanda.create({
      data: {
        projetoId,
        repositorioId,
        titulo: 'Gasto por chave',
        nivel: 'VAI_SOZINHO',
        temTela: false,
        origem: 'FLOW',
        etapas: [] as never,
        etapaAtual: 'recebida',
      } as never,
    })
  ).id
  ideiaId = (
    await db.ideia.create({
      data: { titulo: 'Ideia', origem: 'ideia', escopo: {}, ferramentas: {} },
    })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

describe('gasto e ocupação por chave de API', () => {
  test('dois turnos em contas diferentes resultam em um mapa com as duas somas', async () => {
    await turno('fabrica-api', 1.25, { demandaId })
    await turno('fabrica-api', 0.5, { demandaId })
    await turno('fabrica-api-2', 2, { demandaId })
    await turno('fabrica-api-2', null, { demandaId })
    await turno('fabrica-reserva', 9, { demandaId })
    expect(await gastoPorContaDaDemanda(db, demandaId)).toEqual(
      new Map([
        ['fabrica-api', 1.75],
        ['fabrica-api-2', 2],
      ]),
    )
  })

  test('o gasto da ideia fica na ideia', async () => {
    await turno('fabrica-api-2', 0.75, { ideiaId })
    await turno('fabrica-api', 3, { demandaId })
    expect(await gastoPorContaDaIdeia(db, ideiaId)).toEqual(new Map([['fabrica-api-2', 0.75]]))
  })

  test('sem gasto: mapa vazio', async () => {
    expect((await gastoPorContaDaDemanda(db, demandaId)).size).toBe(0)
  })

  test('turnos abertos ocupam só a chave em que rodam', async () => {
    await turno('fabrica-api', null, { demandaId }, true)
    await turno('fabrica-api-2', 1, { demandaId }) // encerrado: não ocupa
    await turno('fabrica-api-2', null, { ideiaId }, true)
    expect(await contasOcupadasNaDemanda(db, demandaId)).toEqual(new Set(['fabrica-api']))
    expect(await contasOcupadasNaIdeia(db, ideiaId)).toEqual(new Set(['fabrica-api-2']))
  })
})
