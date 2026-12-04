import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { contasParaAFila, obterFilaDaDemanda } from '@/modules/fabrica-operacao/queries-da-fila'
import {
  criarWorker,
  pegarTarefa,
  registrarContas,
  registrarPlanoAprovado,
  type EtapaDoPlano,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'
import { cifraDeTeste } from './chave-de-teste'

const AGORA = new Date('2026-12-01T15:00:00.000Z')

let admin: Sujeito
let projetoId: string
let repositorioId: string
let demandaId: string
let w1: string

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
    email: 'admin-fila-tela@local.test',
    nome: 'Admin Fila',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetoId = (await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })).id
  repositorioId = (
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
      chaveApiCifrada: cifraDeTeste(),
    },
  })
  demandaId = await criarDemanda(['fabrica-api'], 10)
  const criado = await criarWorker(admin, 'oficina-1')
  w1 = criado.id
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

describe('fila de contas na tela', () => {
  test('sem modelo escolhido, sem fila e sem aviso: sem cartão', async () => {
    const sem = (
      await db.demanda.create({
        data: {
          projetoId,
          repositorioId,
          titulo: 'Sem fila',
          nivel: 'VAI_SOZINHO',
          temTela: false,
          origem: 'FLOW',
          etapas: MODELO_PADRAO as never,
          etapaAtual: 'recebida',
        } as never,
      })
    ).id
    expect(await obterFilaDaDemanda(sem, AGORA)).toBeNull()
  })

  test('com a execução aberta na chave: rodando agora, com o rótulo da conta', async () => {
    await plano(demandaId, [etapa('a')])
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ conta: 'fabrica-api' })
    const fila = await obterFilaDaDemanda(demandaId, AGORA)
    expect(fila).toMatchObject({
      contas: [{ chave: 'fabrica-api', rotulo: 'Chave de API', tipo: 'api' }],
      tetos: { 'fabrica-api': 10 },
      chaves: [{ conta: 'fabrica-api', rotulo: 'Chave de API', gasto: 0, teto: 10, noTeto: false }],
      situacao: { tipo: 'rodando', conta: { chave: 'fabrica-api', rotulo: 'Chave de API' } },
    })
    expect(fila!.opcoes.map((o) => o.chave)).toContain('fabrica-api')
  })

  test('sem execução aberta e a chave no teto: esperando pelo teto', async () => {
    await plano(demandaId, [etapa('a')])
    await db.turnoDePlanejamento.create({
      data: {
        finalidade: 'planejar',
        conta: 'fabrica-api',
        custoUsd: 10,
        encerradoEm: AGORA,
        demandaId,
      },
    })
    const fila = await obterFilaDaDemanda(demandaId, AGORA)
    expect(fila).toMatchObject({
      chaves: [{ conta: 'fabrica-api', gasto: 10, teto: 10, noTeto: true }],
      situacao: { tipo: 'esperando', motivo: 'teto', voltaEm: null },
    })
  })

  test('uma barra por chave da fila; execução antiga em conta sem linha não vira barra nem quebra', async () => {
    await db.contaDeExecucao.create({
      data: {
        chave: 'fabrica-api-2',
        tipo: 'api',
        executor: 'claude',
        rotulo: 'Chave do cliente X',
        ordem: 6,
        ligada: true,
        modeloPadrao: 'sonnet',
        modelos: ['opus', 'sonnet', 'haiku'],
        chaveApiCifrada: cifraDeTeste('fabrica-api-2'),
      },
    })
    await db.demanda.update({
      where: { id: demandaId },
      data: {
        filaDeContas: ['fabrica-api', 'fabrica-api-2'],
        tetosApiUsd: { 'fabrica-api': 10, 'fabrica-api-2': 20 },
      },
    })
    await plano(demandaId, [etapa('a')])
    const dono = { demandaId, finalidade: 'planejar', encerradoEm: AGORA }
    await db.turnoDePlanejamento.create({ data: { ...dono, conta: 'fabrica-api', custoUsd: 10 } })
    await db.turnoDePlanejamento.create({
      data: { ...dono, conta: 'fabrica-api-2', custoUsd: 4.1 },
    })
    // a chave foi removida depois: o gasto antigo fica sem linha da conta
    await db.turnoDePlanejamento.create({ data: { ...dono, conta: 'fabrica-api-9', custoUsd: 7 } })
    const fila = await obterFilaDaDemanda(demandaId, AGORA)
    expect(fila!.chaves).toEqual([
      { conta: 'fabrica-api', rotulo: 'Chave de API', gasto: 10, teto: 10, noTeto: true },
      { conta: 'fabrica-api-2', rotulo: 'Chave do cliente X', gasto: 4.1, teto: 20, noTeto: false },
    ])
  })

  test('chave removida que ainda está na fila e nos tetos da demanda encerrada não vira barra', async () => {
    await db.demanda.update({
      where: { id: demandaId },
      data: {
        filaDeContas: ['fabrica-api', 'fabrica-api-9'],
        tetosApiUsd: { 'fabrica-api': 10, 'fabrica-api-9': 20 },
      },
    })
    await plano(demandaId, [etapa('a')])
    const dono = { demandaId, finalidade: 'planejar', encerradoEm: AGORA }
    await db.turnoDePlanejamento.create({ data: { ...dono, conta: 'fabrica-api', custoUsd: 3 } })
    await db.turnoDePlanejamento.create({ data: { ...dono, conta: 'fabrica-api-9', custoUsd: 7 } })
    const fila = await obterFilaDaDemanda(demandaId, AGORA)
    expect(fila!.chaves).toEqual([
      { conta: 'fabrica-api', rotulo: 'Chave de API', gasto: 3, teto: 10, noTeto: false },
    ])
  })

  test('chave ocupada por um turno aberto: esperando, motivo ocupada', async () => {
    await plano(demandaId, [etapa('a')])
    await db.turnoDePlanejamento.create({
      data: { finalidade: 'planejar', conta: 'fabrica-api', demandaId, iniciadoEm: AGORA },
    })
    const fila = await obterFilaDaDemanda(demandaId, AGORA)
    expect(fila!.situacao).toMatchObject({ tipo: 'esperando', motivo: 'ocupada' })
  })

  test('primeira conta é a chave sem chave salva: esperando, com o texto da situação', async () => {
    await plano(demandaId, [etapa('a')])
    // como fica de verdade: sem chave, a conta de API está desligada (apagar a chave desliga; ligar sem chave é recusado)
    await db.contaDeExecucao.update({
      where: { chave: 'fabrica-api' },
      data: { chaveApiCifrada: null, ligada: false },
    })
    const fila = await obterFilaDaDemanda(demandaId, AGORA)
    expect(fila).toMatchObject({
      situacao: { tipo: 'esperando', motivo: 'desligada', semChave: true },
    })
    // o texto "Chave de API sem chave configurada" sai de `semChave` (contas-da-demanda.test.tsx)
  })

  test('as contas da criação trazem o rótulo do dono', async () => {
    const contas = await contasParaAFila()
    expect(contas.find((c) => c.chave === 'fabrica-api')).toMatchObject({
      rotulo: 'Chave de API',
      tipo: 'api',
    })
  })
})
