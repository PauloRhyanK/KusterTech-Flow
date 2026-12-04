/**
 * Adicionar e remover chave de API em vagas da oficina: a vaga vem do que os workers anunciam, a chave nasce
 * cifrada e o evento não a leva; duas chamadas ao mesmo tempo nunca ocupam a mesma vaga. Dados fictícios.
 */
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { chaveDosSegredos, decifrarSegredo } from '@/lib/segredos'
import { contextoDaChave } from '@/modules/fabrica-operacao/edicao-da-conta'
import {
  adicionarChaveDaApi,
  registrarPlanoAprovado,
  removerContaDaApi,
} from '@/modules/fabrica-operacao/service'
import { cartoesDasCotas, obterCotas } from '@/modules/fabrica-operacao/queries-das-cotas'
import { criarDemandaV2 } from './cenario-de-planejamento'
import { CHAVE_API_DE_TESTE } from './chave-de-teste'
import { prepararAmbiente, type Ambiente } from './estudio-plano-mestre-cenario'

const SEM_VAGA = 'Sem vaga na oficina. Peça mais vagas.'

let a: Ambiente
let leitor: Sujeito

async function anunciar(...contas: string[]) {
  await db.workerDaFabrica.update({
    where: { id: a.workerId },
    data: { contas: { contas, em: new Date().toISOString() } },
  })
}

beforeEach(async () => {
  a = await prepararAmbiente('admin-vagas@local.test')
  leitor = { usuarioId: a.admin.usuarioId, papeis: [{ papel: 'LEITOR', clienteId: null }] }
  const base = { executor: 'claude', modeloPadrao: 'sonnet', modelos: ['opus', 'sonnet', 'haiku'] }
  await db.contaDeExecucao.deleteMany()
  await db.contaDeExecucao.createMany({
    data: [
      { chave: 'fabrica', rotulo: 'Assinatura', ordem: 1, ...base },
      { chave: 'fabrica-api', rotulo: 'Chave de API', ordem: 2, tipo: 'api', ...base },
    ],
  })
})

afterAll(async () => {
  await db.$disconnect()
})

const entrada = (rotulo = 'Segunda chave') => ({ rotulo, chave: CHAVE_API_DE_TESTE })

describe('permissão e validação', () => {
  test('sem configuracoes.gerenciar as duas funções recusam', async () => {
    await anunciar('fabrica-api-2')
    await expect(adicionarChaveDaApi(leitor, entrada())).rejects.toThrow()
    await expect(removerContaDaApi(leitor, 'fabrica-api-2')).rejects.toThrow()
    expect(await db.contaDeExecucao.count()).toBe(2)
  })

  test('recusa rótulo vazio ou longo e chave inválida', async () => {
    await anunciar('fabrica-api-2')
    await expect(adicionarChaveDaApi(a.admin, entrada('  '))).rejects.toThrow()
    await expect(adicionarChaveDaApi(a.admin, entrada('x'.repeat(41)))).rejects.toThrow()
    await expect(
      adicionarChaveDaApi(a.admin, { rotulo: 'Ok', chave: 'sk-ant-curta' }),
    ).rejects.toThrow('Chave da Anthropic inválida.')
    expect(await db.contaDeExecucao.count()).toBe(2)
  })
})

describe('adicionarChaveDaApi', () => {
  test('sem vaga anunciada recusa com a mensagem global', async () => {
    await anunciar('fabrica', 'fabrica-api')
    await expect(adicionarChaveDaApi(a.admin, entrada())).rejects.toThrow(SEM_VAGA)
  })

  test('com as vagas 2 e 3 cria a 2, ligada, cifrada e com evento sem a chave', async () => {
    await anunciar('fabrica-api-3', 'fabrica-api-2')
    const r = await adicionarChaveDaApi(a.admin, entrada())
    expect(r).toEqual({ conta: 'fabrica-api-2', rotulo: 'Segunda chave' })
    const c = await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica-api-2' } })
    expect(c).toMatchObject({
      tipo: 'api',
      executor: 'claude',
      rotulo: 'Segunda chave',
      ligada: true,
      modeloPadrao: 'sonnet',
      ordem: 3,
      chaveApiFinal: 'aaaa',
      chaveApiTrocadaPorId: a.admin.usuarioId,
    })
    expect(c.modelos).toEqual(['opus', 'sonnet', 'haiku'])
    expect(c.chaveApiTrocadaEm).not.toBeNull()
    const aberta = decifrarSegredo(
      c.chaveApiCifrada!,
      contextoDaChave('fabrica-api-2'),
      chaveDosSegredos(process.env)!,
    )
    expect(aberta).toBe(CHAVE_API_DE_TESTE)
    const eventos = await db.eventoOperacional.findMany({ where: { tipo: 'conta_criada' } })
    expect(eventos).toHaveLength(1)
    expect(eventos[0]).toMatchObject({ entidade: 'conta', entidadeId: 'fabrica-api-2' })
    expect(eventos[0]!.dados).toEqual({ por: a.admin.usuarioId, final: 'aaaa' })
    expect(
      JSON.stringify(eventos, (_, v) => (typeof v === 'bigint' ? String(v) : v)),
    ).not.toContain(CHAVE_API_DE_TESTE)
  })

  test('duas chamadas em paralelo com uma vaga: uma cria e a outra recusa', async () => {
    await anunciar('fabrica-api-2')
    const r = await Promise.allSettled([
      adicionarChaveDaApi(a.admin, entrada('A')),
      adicionarChaveDaApi(a.admin, entrada('B')),
    ])
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    const recusada = r.find((x) => x.status === 'rejected') as PromiseRejectedResult
    expect(String(recusada.reason.message)).toBe(SEM_VAGA)
    expect(await db.contaDeExecucao.count({ where: { chave: 'fabrica-api-2' } })).toBe(1)
  })

  test('duas chamadas em paralelo com duas vagas: as duas criam, em vagas diferentes', async () => {
    await anunciar('fabrica-api-2', 'fabrica-api-3')
    const r = await Promise.all([
      adicionarChaveDaApi(a.admin, entrada('A')),
      adicionarChaveDaApi(a.admin, entrada('B')),
    ])
    expect(r.map((x) => x.conta).sort()).toEqual(['fabrica-api-2', 'fabrica-api-3'])
    const ordens = (await db.contaDeExecucao.findMany()).map((c) => c.ordem)
    expect(new Set(ordens).size).toBe(ordens.length)
  })

  test('worker com declaração vencida (mais de 2h) não anuncia vaga', async () => {
    const velha = new Date(Date.now() - 3 * 60 * 60_000).toISOString()
    await db.workerDaFabrica.update({
      where: { id: a.workerId },
      data: { contas: { contas: ['fabrica-api-2'], em: velha } },
    })
    await expect(adicionarChaveDaApi(a.admin, entrada())).rejects.toThrow(SEM_VAGA)
    expect((await obterCotas(a.admin, new Date())).vagasLivres).toBe(0)
  })

  test('worker pausado não anuncia vaga', async () => {
    await anunciar('fabrica-api-2')
    await db.workerDaFabrica.update({ where: { id: a.workerId }, data: { pausado: true } })
    await expect(adicionarChaveDaApi(a.admin, entrada())).rejects.toThrow(SEM_VAGA)
    expect((await obterCotas(a.admin, new Date())).vagasLivres).toBe(0)
  })

  test('worker revogado não anuncia vaga', async () => {
    await anunciar('fabrica-api-2')
    await db.workerDaFabrica.update({ where: { id: a.workerId }, data: { revogadoEm: new Date() } })
    await expect(adicionarChaveDaApi(a.admin, entrada())).rejects.toThrow(SEM_VAGA)
  })
})

describe('removerContaDaApi', () => {
  test('a fabrica-api e as contas que não são api recusam', async () => {
    await expect(removerContaDaApi(a.admin, 'fabrica-api')).rejects.toThrow(
      'A chave de API original não pode ser removida.',
    )
    await expect(removerContaDaApi(a.admin, 'fabrica')).rejects.toThrow()
    await expect(removerContaDaApi(a.admin, 'nao-existe')).rejects.toThrow('Conta não encontrada.')
    expect(await db.contaDeExecucao.count()).toBe(2)
  })

  test('recusa com o título da demanda aberta e permite depois de encerrar; a vaga volta', async () => {
    await anunciar('fabrica-api-2')
    await adicionarChaveDaApi(a.admin, entrada())
    const demandaId = await criarDemandaV2(a.portal, a.repositorioId, 'Relatório de custos')
    await db.demanda.update({
      where: { id: demandaId },
      data: { filaDeContas: ['fabrica', 'fabrica-api-2'] },
    })
    await expect(removerContaDaApi(a.admin, 'fabrica-api-2')).rejects.toThrow(
      'Em uso na fila de: Relatório de custos.',
    )
    expect(await db.contaDeExecucao.count({ where: { chave: 'fabrica-api-2' } })).toBe(1)
    await db.demanda.update({ where: { id: demandaId }, data: { encerrada: 'cancelada' } as never })
    expect(await removerContaDaApi(a.admin, 'fabrica-api-2')).toEqual({ rotulo: 'Segunda chave' })
    expect(await db.contaDeExecucao.count({ where: { chave: 'fabrica-api-2' } })).toBe(0)
    const ev = await db.eventoOperacional.findMany({ where: { tipo: 'conta_removida' } })
    expect(ev).toHaveLength(1)
    expect(ev[0]!.entidadeId).toBe('fabrica-api-2')
    const cotas = await obterCotas(a.admin, new Date())
    expect(cotas.vagasLivres).toBe(1)
  })

  test('ideia não arquivada com a conta na fila também segura a remoção', async () => {
    await anunciar('fabrica-api-2')
    await adicionarChaveDaApi(a.admin, entrada())
    const ideia = await db.ideia.create({
      data: {
        titulo: 'Agenda online',
        origem: 'ideia',
        estado: 'explorando',
        filaDeContas: ['fabrica-api-2'],
        criadaPorId: a.admin.usuarioId,
        escopo: {},
        ferramentas: [],
      },
    })
    await expect(removerContaDaApi(a.admin, 'fabrica-api-2')).rejects.toThrow(
      'Em uso na fila de: Agenda online.',
    )
    await db.ideia.update({ where: { id: ideia.id }, data: { estado: 'arquivada' } })
    await removerContaDaApi(a.admin, 'fabrica-api-2')
  })

  test('recusa enquanto um turno ou uma execução aberta roda na conta; libera quando termina', async () => {
    const MENSAGEM = 'A chave está rodando uma tarefa agora. Tente de novo quando ela terminar.'
    await anunciar('fabrica-api-2')
    await adicionarChaveDaApi(a.admin, entrada())
    const demandaId = await criarDemandaV2(a.portal, a.repositorioId, 'Rodando')
    const turno = await db.turnoDePlanejamento.create({
      data: { demandaId, finalidade: 'planejar', conta: 'fabrica-api-2' },
    })
    await expect(removerContaDaApi(a.admin, 'fabrica-api-2')).rejects.toThrow(MENSAGEM)
    await db.turnoDePlanejamento.update({
      where: { id: turno.id },
      data: { encerradoEm: new Date() },
    })
    await registrarPlanoAprovado(a.admin, {
      demandaId,
      conteudo: { objetivo: 'x', triagem: { risco: 'medio' } },
      etapas: [
        {
          chave: 'a',
          tipo: 'implementacao',
          papel: 'backend',
          instrucoes: 'Faça a.',
          verificacao: 'pnpm test',
          repositorioId: a.repositorioId,
          arquivos: ['src/a/**'],
          dependeDe: [],
          prioridade: 0,
        },
      ],
    })
    const { id: etapaId } = await db.etapaOperacional.findFirstOrThrow({
      where: { revisao: { plano: { demandaId } } },
    })
    const execucao = await db.execucaoOperacional.create({
      data: { etapaId, tentativa: 1, papel: 'backend', executor: 'claude', conta: 'fabrica-api-2' },
    })
    await expect(removerContaDaApi(a.admin, 'fabrica-api-2')).rejects.toThrow(MENSAGEM)
    await db.execucaoOperacional.update({
      where: { id: execucao.id },
      data: { encerradaEm: new Date() },
    })
    expect(await removerContaDaApi(a.admin, 'fabrica-api-2')).toEqual({ rotulo: 'Segunda chave' })
  })

  test('a mensagem cita até 3 títulos', async () => {
    await anunciar('fabrica-api-2')
    await adicionarChaveDaApi(a.admin, entrada())
    for (const t of ['A', 'B', 'C', 'D']) {
      const id = await criarDemandaV2(a.portal, a.repositorioId, t)
      await db.demanda.update({ where: { id }, data: { filaDeContas: ['fabrica-api-2'] } })
    }
    const erro = await removerContaDaApi(a.admin, 'fabrica-api-2').catch((e: Error) => e)
    expect((erro as Error).message).toMatch(/^Em uso na fila de: [A-D], [A-D], [A-D]\.$/)
  })
})

describe('cartões', () => {
  test('cartoesDasCotas continua montando com a conta nova', async () => {
    await anunciar('fabrica-api-2')
    await adicionarChaveDaApi(a.admin, entrada())
    expect((await cartoesDasCotas(new Date())).map((c) => c.chave)).toContain('fabrica-api-2')
  })
})
