import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { listarDemandasEmAndamento, listarIdeias } from '@/modules/estudio/queries'
import { criarIdeia } from '@/modules/estudio/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')

let admin: Sujeito
let clinica: string
let projetoDaClinica: string
let projetoSolto: string
let repoDaClinica: string
let repoSolto: string

async function demanda(
  projetoId: string,
  repositorioId: string,
  titulo: string,
  extra: Record<string, unknown> = {},
) {
  return db.demanda.create({
    data: {
      projetoId,
      repositorioId,
      titulo,
      nivel: 'VAI_SOZINHO',
      temTela: false,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as never,
      etapaAtual: 'desenvolvida',
      motor: 'v2',
      ...extra,
    } as never,
  })
}

async function repositorio(githubId: number, projetoId: string) {
  return (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(githubId),
        instalacaoId: BigInt(1),
        nomeCompleto: `exemplo/r${githubId}`,
        urlHtml: `https://github.com/exemplo/r${githubId}`,
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
}

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-painel@local.test', nome: 'Admin', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  projetoDaClinica = (
    await db.projeto.create({
      data: {
        nome: 'Agenda Exemplo',
        nomeNormalizado: 'agenda exemplo',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  projetoSolto = (await db.projeto.create({ data: { nome: 'Solto', nomeNormalizado: 'solto' } })).id
  repoDaClinica = await repositorio(7001, projetoDaClinica)
  repoSolto = await repositorio(7002, projetoSolto)
})

afterAll(async () => {
  await db.$disconnect()
})

describe('listarDemandasEmAndamento', () => {
  test('traz só v2 abertas e não entregues, com a situação', async () => {
    await demanda(projetoDaClinica, repoDaClinica, 'Aberta', { espera: 'aprovar_desenho' })
    await demanda(projetoDaClinica, repoDaClinica, 'Legada', { motor: 'legado' })
    await demanda(projetoDaClinica, repoDaClinica, 'Encerrada', { encerrada: 'descartada' })
    await demanda(projetoDaClinica, repoDaClinica, 'Entregue', { entregueEm: AGORA })
    await demanda(projetoDaClinica, repoDaClinica, 'No ar', { noArEm: AGORA })
    const lista = await listarDemandasEmAndamento(admin)
    expect(lista).toHaveLength(1)
    expect(lista[0]).toMatchObject({
      titulo: 'Aberta',
      projeto: 'Agenda Exemplo',
      situacao: { texto: 'Espera você', tom: 'atencao' },
    })
  })

  test('no máximo 30, a mais recente primeiro', async () => {
    for (let i = 0; i < 32; i++) await demanda(projetoDaClinica, repoDaClinica, `D${i}`)
    const lista = await listarDemandasEmAndamento(admin)
    expect(lista).toHaveLength(30)
  })

  test('leitor restrito só vê as dos projetos do seu cliente', async () => {
    await demanda(projetoDaClinica, repoDaClinica, 'Da clínica')
    await demanda(projetoSolto, repoSolto, 'Sem cliente')
    const restrito: Sujeito = { usuarioId: 'r', papeis: [{ papel: 'LEITOR', clienteId: clinica }] }
    expect((await listarDemandasEmAndamento(restrito)).map((d) => d.titulo)).toEqual(['Da clínica'])
    expect(await listarDemandasEmAndamento(admin)).toHaveLength(2)
  })

  test('sem permissão de leitura, recusa', async () => {
    const testador: Sujeito = { usuarioId: 't', papeis: [{ papel: 'TESTADOR', clienteId: null }] }
    await expect(listarDemandasEmAndamento(testador)).rejects.toBeInstanceOf(ErroDeAutorizacao)
  })
})

describe('listarIdeias com demanda ligada', () => {
  test('a conversa que nasceu de uma demanda traz o título dela', async () => {
    const d = await demanda(projetoDaClinica, repoDaClinica, 'Origem')
    const { ideiaId } = await criarIdeia(admin, { origem: 'ideia', texto: 'Ligada' }, AGORA)
    await criarIdeia(admin, { origem: 'ideia', texto: 'Solta' }, AGORA)
    await db.ideia.update({ where: { id: ideiaId }, data: { demandaId: d.id } })
    const lista = await listarIdeias(admin, AGORA)
    expect(lista.find((i) => i.titulo === 'Ligada')?.demanda).toEqual({
      id: d.id,
      titulo: 'Origem',
    })
    expect(lista.find((i) => i.titulo === 'Solta')?.demanda).toBeNull()
  })
})
