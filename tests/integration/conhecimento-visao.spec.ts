import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import {
  listarCuradoria,
  listarFontes,
  listarProjetosDoLeitor,
  obterVisaoDoProjeto,
} from '@/modules/conhecimento/queries'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-01T12:00:00.000Z')
let admin: Sujeito
let doB: Sujeito
let projetoA: string

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-v@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const a = await db.cliente.create({ data: { nome: 'A', nomeNormalizado: 'a' } })
  const b = await db.cliente.create({ data: { nome: 'B', nomeNormalizado: 'b' } })
  projetoA = (
    await db.projeto.create({
      data: { nome: 'P', nomeNormalizado: 'p', clientes: { create: { clienteId: a.id } } },
    })
  ).id
  doB = { usuarioId: u.id, papeis: [{ papel: 'APROVADOR', clienteId: b.id }] }
  const item = (chave: string, tipo: string, situacao: string, extra: object = {}) =>
    db.itemDeConhecimento.create({
      data: {
        chave,
        camada: 'projeto',
        projetoId: projetoA,
        titulo: chave,
        resumo: `sobre ${chave}`,
        versao: '1',
        tipo,
        situacao,
        ...extra,
      },
    })
  await item('visao-do-projeto', 'conceito', 'confirmado')
  await item('regra-vigente', 'regra', 'confirmado')
  await item('regra-proposta', 'regra', 'proposta')
  await item('decisao-tomada', 'decisao', 'confirmado')
  await item('hipotese-aberta', 'hipotese', 'hipotese')
  await item('em-disputa', 'regra', 'contestado')
  await item('regra-vencida', 'regra', 'confirmado', { validoAte: new Date('2026-01-01') })
  await item('regra-velha', 'regra', 'substituido')
  await db.fonteDeConhecimento.create({
    data: { titulo: 'Ata', tipo: 'texto', projetoId: projetoA, criadaPorId: u.id },
  })
  await db.fonteDeConhecimento.create({
    data: {
      titulo: 'Removida',
      tipo: 'texto',
      projetoId: projetoA,
      criadaPorId: u.id,
      estado: 'removida',
    },
  })
})

afterAll(async () => {
  await db.$disconnect()
})

describe('visão do projeto (K1)', () => {
  test('resumo, regras vigentes, decisões, lacunas, contestados e fontes recentes', async () => {
    const v = await obterVisaoDoProjeto(admin, projetoA, AGORA)
    expect(v.resumo?.titulo).toBe('visao-do-projeto')
    expect(v.regras.map((i) => i.titulo)).toEqual(['regra-vigente'])
    expect(v.decisoes.map((i) => i.titulo)).toEqual(['decisao-tomada'])
    expect(v.lacunas.map((i) => i.titulo).sort()).toEqual(['hipotese-aberta', 'regra-proposta'])
    expect(v.contestados.map((i) => i.titulo)).toEqual(['em-disputa'])
    expect(v.fontesRecentes.map((f) => f.titulo)).toEqual(['Ata'])
  })

  test('listas das telas: projetos, fontes (com a removida) e curadoria, só do escopo', async () => {
    expect((await listarProjetosDoLeitor(admin)).map((p) => p.nome)).toEqual(['P'])
    expect(await listarProjetosDoLeitor(doB)).toEqual([])
    expect((await listarFontes(admin, projetoA)).map((f) => [f.titulo, f.estado])).toEqual(
      expect.arrayContaining([
        ['Ata', 'disponivel'],
        ['Removida', 'removida'],
      ]),
    )
    expect(await listarFontes(doB)).toEqual([])
    expect((await listarCuradoria(admin)).map((i) => i.titulo).sort()).toEqual([
      'em-disputa',
      'regra-proposta',
    ])
    expect(await listarCuradoria(doB)).toEqual([])
  })

  test('projeto de outro cliente: acesso negado', async () => {
    await expect(obterVisaoDoProjeto(doB, projetoA, AGORA)).rejects.toBeInstanceOf(
      ErroDeAutorizacao,
    )
  })
})
