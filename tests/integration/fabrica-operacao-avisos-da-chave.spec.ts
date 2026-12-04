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
import { cifraDeTeste } from './chave-de-teste'

const AGORA = new Date('2026-12-01T15:00:00.000Z')
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

let admin: Sujeito
let projetoId: string
let repositorioId: string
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

const turnoNaConta = (conta: string, custoUsd: number, dono: { demandaId: string }) =>
  db.turnoDePlanejamento.create({
    data: { finalidade: 'planejar', conta, custoUsd, encerradoEm: AGORA, ...dono },
  })

const avisosDa = async (id: string) =>
  (await db.demanda.findUniqueOrThrow({ where: { id } })).avisosDaChave as {
    tipo: string
    conta?: string
  }[]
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
    // primeira etapa na reserva (assinatura): nenhum aviso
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

  test('primeira execução da demanda na chave, com a reserva sem cota: passou_para_chave', async () => {
    const id = await criarDemanda(['fabrica-reserva', 'fabrica-api'], 100)
    await plano(id, [etapa('a')])
    // outra demanda esgotou a cota da reserva antes
    const outra = await criarDemanda(['fabrica-reserva'], null)
    await plano(outra, [etapa('z')])
    await db.execucaoOperacional.create({
      data: {
        etapaId: (await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'z' } })).id,
        tentativa: 1,
        papel: 'backend',
        executor: 'claude',
        conta: 'fabrica-reserva',
        iniciadaEm: AGORA,
        encerradaEm: AGORA,
        resultado: { tipo: 'limite_de_uso', retornoEm: depois(120).toISOString() },
      },
    })
    await db.etapaOperacional.updateMany({ where: { chave: 'z' }, data: { estado: 'cancelada' } })
    expect(await pegarTarefa(w1, depois(1))).toMatchObject({
      etapaChave: 'a',
      conta: 'fabrica-api',
    })
    expect(await tipos(id)).toEqual(['passou_para_chave'])
  })

  test('o custo que cruza 80% e depois 100% grava chave_80 e teto, uma vez cada', async () => {
    const id = await criarDemanda(['fabrica-api'], 10)
    await plano(id, [etapa('a'), etapa('b'), etapa('c')])
    const a = await pegarTarefa(w1, AGORA)
    // a primeira execução da demanda já cai na chave: avisa que passou a usá-la
    expect(await tipos(id)).toEqual(['passou_para_chave'])
    await receberResultado(w1, resultado('r-a', a!.execucaoId, 5), depois(1))
    expect(await tipos(id)).toEqual(['passou_para_chave'])
    const b = await pegarTarefa(w1, depois(2))
    await receberResultado(w1, resultado('r-b', b!.execucaoId, 3.5), depois(3))
    expect(await tipos(id)).toEqual(['passou_para_chave', 'chave_80'])
    const c = await pegarTarefa(w1, depois(4))
    await receberResultado(w1, resultado('r-c', c!.execucaoId, 2), depois(5))
    expect(await tipos(id)).toEqual(['passou_para_chave', 'chave_80', 'teto'])
    // o teto estourado não repete
    expect(await pegarTarefa(w1, depois(6))).toBeNull()
    expect(await tipos(id)).toEqual(['passou_para_chave', 'chave_80', 'teto'])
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
    // só o aviso de ter passado para a chave; esperar pela chave ocupada não é teto
    expect(await tipos(id)).toEqual(['passou_para_chave'])
  })

  test('duas chaves: chave_80 e teto saem uma vez por chave, com a conta', async () => {
    await db.contaDeExecucao.create({
      data: {
        chave: 'fabrica-api-2',
        tipo: 'api',
        chaveApiCifrada: cifraDeTeste('fabrica-api-2'),
        executor: 'claude',
        rotulo: 'Chave do cliente X',
        ordem: 6,
        ligada: true,
        modeloPadrao: 'sonnet',
        modelos: ['opus', 'sonnet', 'haiku'],
      },
    })
    await registrarContas(w1, 'fabrica-reserva, fabrica-api, fabrica-api-2', AGORA)
    const id = await criarDemanda(['fabrica-api', 'fabrica-api-2'], 10)
    await db.demanda.update({
      where: { id },
      data: { tetosApiUsd: { 'fabrica-api': 10, 'fabrica-api-2': 10 } },
    })
    await plano(id, [etapa('a'), etapa('b')])
    const a = await pegarTarefa(w1, AGORA)
    expect(a).toMatchObject({ conta: 'fabrica-api' })
    await receberResultado(w1, resultado('r-a', a!.execucaoId, 8.5), depois(1))
    // a primeira chave passou de 80%
    expect((await avisosDa(id)).filter((x) => x.tipo === 'chave_80')).toEqual([
      expect.objectContaining({ tipo: 'chave_80', conta: 'fabrica-api' }),
    ])
    // a primeira chega ao teto e é pulada; a segunda (já com 7) passa de 80% com o custo da etapa b
    await turnoNaConta('fabrica-api', 1.5, { demandaId: id })
    await turnoNaConta('fabrica-api-2', 7, { demandaId: id })
    const b = await pegarTarefa(w1, depois(2))
    expect(b).toMatchObject({ etapaChave: 'b', conta: 'fabrica-api-2' })
    await receberResultado(w1, resultado('r-b', b!.execucaoId, 1.5), depois(3))
    const avisos = (await avisosDa(id)).filter((x) => x.tipo === 'chave_80' || x.tipo === 'teto')
    expect(avisos.map((x) => `${x.tipo}:${x.conta}`).sort()).toEqual([
      'chave_80:fabrica-api',
      'chave_80:fabrica-api-2',
    ])
  })
})
