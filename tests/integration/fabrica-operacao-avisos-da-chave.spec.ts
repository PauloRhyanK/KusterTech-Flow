import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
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

const turnoNaConta = (conta: string, custoUsd: number, dono: { demandaId: string }) =>
  db.turnoDePlanejamento.create({
    data: { finalidade: 'planejar', conta, custoUsd, encerradoEm: AGORA, ...dono },
  })

const avisosDa = async (id: string) =>
  (await db.demanda.findUniqueOrThrow({ where: { id } })).avisosDaChave as { tipo: string }[]
const tipos = async (id: string) => (await avisosDa(id)).map((a) => a.tipo)

const resultado = (idExterno: string, execucaoId: string, custoUsd: number) => ({
  idExterno,
  execucaoId,
  geracao: 1,
  resultado: { tipo: 'pr_aberto' as const, prUrl: 'https://github.com/exemplo/flow/pull/1' },
  custoUsd,
})

describe('avisos da chave na demanda', () => {
  test('fila [reserva, chave]: passa pela chave e volta para a reserva, na ordem', async () => {
    const id = await criarDemanda(['fabrica-reserva', 'fabrica-api'], 100)
    await plano(id, [etapa('a'), etapa('b')])
    // primeira etapa na reserva (assinatura): ainda não há de onde passar, nenhum aviso
    const primeira = await pegarTarefa(w1, AGORA)
    expect(primeira).toMatchObject({ etapaChave: 'a', conta: 'fabrica-reserva' })
    expect(await tipos(id)).toEqual([])
    // a reserva acaba a cota: a etapa seguinte vai para a chave
    await receberResultado(
      w1,
      {
        idExterno: 'lim-reserva',
        execucaoId: primeira!.execucaoId,
        geracao: 1,
        resultado: { tipo: 'limite_de_uso', retornoEm: depois(120).toISOString() },
      },
      depois(1),
    )
    const naChave = await pegarTarefa(w1, depois(2))
    expect(naChave).toMatchObject({ conta: 'fabrica-api' })
    expect(await tipos(id)).toEqual(['passou_para_chave'])
    await receberResultado(w1, resultado('res-chave', naChave!.execucaoId, 1), depois(3))
    // a cota da reserva volta: a próxima tarefa volta para a assinatura
    const volta = await pegarTarefa(w1, depois(130))
    expect(volta).toMatchObject({ conta: 'fabrica-reserva' })
    expect(await tipos(id)).toEqual(['passou_para_chave', 'voltou_para_assinatura'])
  })

  test('o custo que cruza 80% e depois 100% grava chave_80 e teto, uma vez cada', async () => {
    const id = await criarDemanda(['fabrica-api'], 10)
    await plano(id, [etapa('a'), etapa('b'), etapa('c')])
    const a = await pegarTarefa(w1, AGORA)
    await receberResultado(w1, resultado('r-a', a!.execucaoId, 5), depois(1))
    expect(await tipos(id)).toEqual([])
    const b = await pegarTarefa(w1, depois(2))
    await receberResultado(w1, resultado('r-b', b!.execucaoId, 3.5), depois(3))
    expect(await tipos(id)).toEqual(['chave_80'])
    const c = await pegarTarefa(w1, depois(4))
    await receberResultado(w1, resultado('r-c', c!.execucaoId, 2), depois(5))
    expect(await tipos(id)).toEqual(['chave_80', 'teto'])
    // o teto estourado não repete
    expect(await pegarTarefa(w1, depois(6))).toBeNull()
    expect(await tipos(id)).toEqual(['chave_80', 'teto'])
  })

  test('a fila esperando por teto grava o aviso teto, uma vez só', async () => {
    const id = await criarDemanda(['fabrica-api'], 10)
    await plano(id, [etapa('a')])
    await turnoNaConta('fabrica-api', 10, { demandaId: id })
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    expect(await pegarTarefa(w1, depois(1))).toBeNull()
    expect(await tipos(id)).toEqual(['teto'])
  })

  test('a chave ocupada por outra etapa não gera aviso de teto', async () => {
    const id = await criarDemanda(['fabrica-api'], 10)
    await plano(id, [etapa('a'), etapa('b')])
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ conta: 'fabrica-api' })
    expect(await pegarTarefa(w1, depois(1))).toBeNull()
    expect(await tipos(id)).toEqual([])
  })
})
