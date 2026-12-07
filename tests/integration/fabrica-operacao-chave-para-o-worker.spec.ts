/**
 * A chave de API vai ao worker só na tarefa da conta de API. Chave que não abre: a tarefa não sai e o evento
 * `chave_api_ilegivel` (sem a chave) fica registrado. Dados fictícios.
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import {
  criarWorker,
  pegarTarefa,
  registrarContas,
  registrarPlanoAprovado,
  salvarChaveDaApi,
  type EtapaDoPlano,
  type TarefaParaWorker,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'
import { CHAVE_API_DE_TESTE } from './chave-de-teste'
import {
  AGORA as AGORA_ESTUDIO,
  ideiaEmConversa,
  prepararAmbiente,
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

const AGORA = new Date('2026-12-03T15:00:00.000Z')

afterAll(async () => {
  await db.$disconnect()
})

async function contaDeApi() {
  await db.contaDeExecucao.create({
    data: {
      chave: 'fabrica-api',
      tipo: 'api',
      executor: 'claude',
      rotulo: 'Chave de API',
      ordem: 5,
      ligada: false,
      modeloPadrao: 'sonnet',
      modelos: ['opus', 'sonnet', 'haiku'],
    },
  })
}

const ilegiveis = () => db.eventoOperacional.findMany({ where: { tipo: 'chave_api_ilegivel' } })

describe('tarefa da demanda', () => {
  let admin: Sujeito
  let projetoId: string
  let repositorioId: string
  let w1: string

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

  async function demanda(fila: string[], teto: number | null): Promise<string> {
    const id = (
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
    await registrarPlanoAprovado(admin, {
      demandaId: id,
      conteudo: { objetivo: 'x', triagem: { risco: 'medio' } },
      etapas: [etapa('a')],
    })
    return id
  }

  beforeEach(async () => {
    await limparBanco()
    const u = await criarUsuario({
      email: 'admin-chave-worker@local.test',
      nome: 'Admin Chave',
      senha: 'senha-super-segura-123',
      papeis: [{ papel: 'ADMIN', clienteId: null }],
    })
    admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
    projetoId = (await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })).id
    repositorioId = (
      await db.repositorioGitHub.create({
        data: {
          githubId: BigInt(9301),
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
    await contaDeApi()
    process.env.FLOW_CHAVE_DOS_SEGREDOS ||= Buffer.alloc(32, 7).toString('base64')
    await salvarChaveDaApi(admin, 'fabrica-api', CHAVE_API_DE_TESTE)
    await db.contaDeExecucao.update({ where: { chave: 'fabrica-api' }, data: { ligada: true } })
    w1 = (await criarWorker(admin, 'oficina-1')).id
    await registrarContas(w1, 'fabrica, fabrica-api', AGORA)
  })

  test('conta de API com chave: a tarefa leva a chave e o orçamento', async () => {
    await demanda(['fabrica-api'], 10)
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({
      conta: 'fabrica-api',
      orcamentoUsd: 10,
      chaveApi: CHAVE_API_DE_TESTE,
    })
  })

  test('worker só-estúdio não pega a etapa da demanda; o comum pega', async () => {
    await demanda([], null)
    const reservado = await criarWorker(admin, 'mac-3')
    const r = await pedirTarefa(
      `Bearer ${reservado.token}`,
      AGORA,
      'estudio,so-estudio',
      null,
      'fabrica',
    )
    expect(r.status).toBe(200)
    expect((r.corpo as { tarefa: unknown }).tarefa).toBeNull()
    expect(await pegarTarefa(w1, AGORA)).not.toBeNull()
  })

  test('demanda sem fila: a resposta não tem a propriedade chaveApi', async () => {
    await demanda([], null)
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ conta: 'fabrica' })
    expect(t).not.toHaveProperty('chaveApi')
  })

  test('chave cifrada corrompida: nenhuma tarefa sai e o evento fica, sem a chave', async () => {
    await demanda(['fabrica-api'], 10)
    await db.contaDeExecucao.update({
      where: { chave: 'fabrica-api' },
      data: { chaveApiCifrada: 'x' },
    })
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    const etapaA = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(etapaA.estado).toBe('pendente')
    const eventos = await ilegiveis()
    expect(eventos).toHaveLength(1)
    expect(eventos[0]).toMatchObject({
      entidade: 'conta',
      entidadeId: 'fabrica-api',
      origem: 'worker',
      dados: {},
    })
    expect(JSON.stringify(eventos.map((e) => e.dados))).not.toContain(CHAVE_API_DE_TESTE)
    // o worker pergunta de novo: o aviso não se repete
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    expect(await ilegiveis()).toHaveLength(1)
  })

  test('sem FLOW_CHAVE_DOS_SEGREDOS: a tarefa espera', async () => {
    await demanda(['fabrica-api'], 10)
    const antes = process.env.FLOW_CHAVE_DOS_SEGREDOS
    delete process.env.FLOW_CHAVE_DOS_SEGREDOS
    try {
      expect(await pegarTarefa(w1, AGORA)).toBeNull()
      expect(await ilegiveis()).toHaveLength(1)
    } finally {
      process.env.FLOW_CHAVE_DOS_SEGREDOS = antes
    }
  })
})

describe('turno do Estúdio', () => {
  let a: Ambiente

  beforeEach(async () => {
    a = await prepararAmbiente('admin-chave-estudio@local.test')
    await contaDeApi()
    process.env.FLOW_CHAVE_DOS_SEGREDOS ||= Buffer.alloc(32, 7).toString('base64')
    await salvarChaveDaApi(a.admin, 'fabrica-api', CHAVE_API_DE_TESTE)
    await db.contaDeExecucao.update({ where: { chave: 'fabrica-api' }, data: { ligada: true } })
  })

  async function pedir() {
    const r = await pedirTarefa(
      `Bearer ${a.token}`,
      AGORA_ESTUDIO,
      'planejamento,estudio',
      null,
      'fabrica,fabrica-api',
    )
    expect(r.status).toBe(200)
    return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
  }

  async function ideiaNaChave() {
    const id = await ideiaEmConversa(a)
    await db.ideia.update({
      where: { id },
      data: { filaDeContas: ['fabrica-api'], tetosApiUsd: { 'fabrica-api': 5 } },
    })
    return id
  }

  test('fila com a chave: o turno leva a chave e o orçamento', async () => {
    await ideiaNaChave()
    expect(await pedir()).toMatchObject({
      finalidade: 'conversar',
      conta: 'fabrica-api',
      orcamentoUsd: 5,
      chaveApi: CHAVE_API_DE_TESTE,
    })
  })

  test('worker só-estúdio pega o turno da conversa', async () => {
    await ideiaEmConversa(a)
    const r = await pedirTarefa(
      `Bearer ${a.token}`,
      AGORA_ESTUDIO,
      'estudio,so-estudio',
      null,
      'fabrica',
    )
    expect(r.status).toBe(200)
    expect((r.corpo as { tarefa: TarefaParaWorker | null }).tarefa).toMatchObject({
      finalidade: 'conversar',
    })
  })

  test('ideia sem fila: o turno não tem a propriedade chaveApi', async () => {
    await ideiaEmConversa(a)
    const t = await pedir()
    expect(t).not.toBeNull()
    expect(t).not.toHaveProperty('chaveApi')
  })

  test('chave cifrada corrompida: nenhum turno sai e o evento fica', async () => {
    await ideiaNaChave()
    await db.contaDeExecucao.update({
      where: { chave: 'fabrica-api' },
      data: { chaveApiCifrada: 'x' },
    })
    expect(await pedir()).toBeNull()
    expect(await db.turnoDePlanejamento.count()).toBe(0)
    expect(await ilegiveis()).toHaveLength(1)
  })
})
