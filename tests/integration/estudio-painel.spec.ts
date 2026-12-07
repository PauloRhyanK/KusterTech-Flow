/** Painel do Estúdio: demandas em andamento com a situação, no escopo de quem lê. Dados fictícios. */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { listarDemandasEmAndamento } from '@/modules/estudio/painel-queries'
import { listarIdeias } from '@/modules/estudio/queries'
import { criarIdeia } from '@/modules/estudio/service'
import { aprovarRevisao } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'
import { criarDemandaV2, levarAteODono } from './cenario-de-planejamento'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-12-01T15:00:00.000Z')

let admin: Sujeito
let projetoId: string
let repositorioId: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-painel@local.test',
    nome: 'Admin Painel',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetoId = (await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9303),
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
})

afterAll(async () => {
  await db.$disconnect()
})

const situacoes = async (s: Sujeito) =>
  (await listarDemandasEmAndamento(s)).map((d) => d.situacao.texto)

async function aprovarPlano(demandaId: string): Promise<string> {
  await levarAteODono(admin, repositorioId, 'aprovar')
  const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
  await aprovarRevisao(admin, { revisaoId: rev.id, hash: rev.hash }, AGORA)
  return rev.id
}

describe('listarDemandasEmAndamento', () => {
  test('exige desenvolvimento.ler', async () => {
    await expect(listarDemandasEmAndamento({ usuarioId: 'x', papeis: [] })).rejects.toThrow()
  })

  test('devolve id, título, projeto e situação', async () => {
    const id = await criarDemandaV2(projetoId, repositorioId)
    expect(await listarDemandasEmAndamento(admin)).toEqual([
      {
        id,
        titulo: 'Relatório de custos',
        projeto: 'Flow',
        situacao: { texto: 'Planejando', tom: 'informacao' },
      },
    ])
  })

  test.each(['pergunta', 'aprovar'] as const)('%s pendente: espera o dono', async (momento) => {
    await criarDemandaV2(projetoId, repositorioId)
    await levarAteODono(admin, repositorioId, momento)
    expect(await situacoes(admin)).toEqual(['Esperando você'])
  })

  test('usa as etapas da última revisão aprovada', async () => {
    const id = await criarDemandaV2(projetoId, repositorioId)
    const revisaoId = await aprovarPlano(id)
    await db.etapaOperacional.updateMany({ where: { revisaoId }, data: { estado: 'executando' } })
    expect(await situacoes(admin)).toEqual(['Em execução'])
  })

  test('deixa de fora encerrada, entregue e motor antigo', async () => {
    const encerrada = await criarDemandaV2(projetoId, repositorioId)
    const entregue = await criarDemandaV2(projetoId, repositorioId)
    const antiga = await criarDemandaV2(projetoId, repositorioId)
    await db.demanda.update({ where: { id: encerrada }, data: { encerrada: 'CANCELADA' } })
    await db.demanda.update({ where: { id: entregue }, data: { entregueEm: AGORA } })
    await db.demanda.update({ where: { id: antiga }, data: { motor: 'v1' } })
    expect(await listarDemandasEmAndamento(admin)).toEqual([])
  })

  test('as 30 mais recentes primeiro', async () => {
    for (let i = 0; i < 31; i++) {
      const id = await criarDemandaV2(projetoId, repositorioId, `Demanda ${i}`)
      await db.demanda.update({
        where: { id },
        data: { criadaEm: new Date(AGORA.getTime() + i * 1000) },
      })
    }
    const lista = await listarDemandasEmAndamento(admin)
    expect(lista).toHaveLength(30)
    expect(lista[0]?.titulo).toBe('Demanda 30')
    expect(lista.at(-1)?.titulo).toBe('Demanda 1')
  })

  test('leitor restrito só vê os projetos dos seus clientes', async () => {
    const cliente = await db.cliente.create({
      data: { nome: 'Acme', nomeNormalizado: 'acme' } as never,
    })
    const doCliente = await db.projeto.create({
      data: { nome: 'Portal', nomeNormalizado: 'portal' },
    })
    await db.projetoCliente.create({
      data: { projetoId: doCliente.id, clienteId: cliente.id } as never,
    })
    await criarDemandaV2(projetoId, repositorioId, 'Interna')
    await criarDemandaV2(doCliente.id, repositorioId, 'Do cliente')
    const restrito: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: cliente.id }],
    }
    expect((await listarDemandasEmAndamento(restrito)).map((d) => d.titulo)).toEqual(['Do cliente'])
  })
})

describe('listarIdeias na Central', () => {
  test('devolve o título da demanda ligada, ou null', async () => {
    const demandaId = await criarDemandaV2(projetoId, repositorioId)
    const { ideiaId } = await criarIdeia(admin, { origem: 'ideia', texto: 'Com demanda' }, AGORA)
    const solta = await criarIdeia(admin, { origem: 'ideia', texto: 'Sem demanda' }, AGORA)
    await db.ideia.update({ where: { id: ideiaId }, data: { demandaId } })

    const lista = await listarIdeias(admin, AGORA)
    const titulo = (id: string) => lista.find((i) => i.id === id)?.demandaTitulo

    expect(titulo(ideiaId)).toBe('Relatório de custos')
    expect(titulo(solta.ideiaId)).toBeNull()
  })
})
