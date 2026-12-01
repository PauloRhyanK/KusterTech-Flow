import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { configurarIdeia, criarIdeia, type ConfiguracaoDaIdeia } from '@/modules/estudio/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-01T15:00:00.000Z')

let admin: Sujeito
let clinica: string
let portal: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-plano-mestre@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  portal = (
    await db.projeto.create({
      data: {
        nome: 'Portal Exemplo',
        nomeNormalizado: 'portal exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

async function ideia(o: Partial<Parameters<typeof criarIdeia>[1]> = {}): Promise<string> {
  return (
    await criarIdeia(
      admin,
      { origem: 'ideia', texto: 'Agenda online', clienteId: clinica, projetoId: portal, ...o },
      AGORA,
    )
  ).ideiaId
}

const plano = (ideiaId: string) =>
  db.planoMestre.create({
    data: { ideiaId, projetoId: portal, titulo: 'Agenda online' },
  })

const revisao = (planoMestreId: string, numero: number) =>
  db.revisaoDoPlanoMestre.create({
    data: {
      planoMestreId,
      numero,
      conteudo: { tipo: 'uma' },
      hash: `h${numero}`,
      estado: 'validada',
      baseDoPainel: { decisoes: [], telas: [], pendencias: [] },
      motivo: 'inicio',
    },
  })

describe('esquema do plano mestre', () => {
  test('um plano mestre por ideia, com os padrões', async () => {
    const ideiaId = await ideia()
    const p = await plano(ideiaId)
    expect(p).toMatchObject({
      estado: 'consolidando',
      telas: [],
      temTela: false,
      rodadasSemODono: 0,
      pedidoDoDono: null,
    })
    await expect(plano(ideiaId)).rejects.toThrow()
  })

  test('revisões numeradas por plano', async () => {
    const p = await plano(await ideia())
    await revisao(p.id, 1)
    await revisao(p.id, 2)
    await expect(revisao(p.id, 2)).rejects.toThrow()
    const outro = await plano(await ideia())
    await expect(revisao(outro.id, 1)).resolves.toMatchObject({ rodada: 1 })
  })

  test('apagar a ideia apaga o plano e as revisões', async () => {
    const ideiaId = await ideia()
    const p = await plano(ideiaId)
    await revisao(p.id, 1)
    await db.ideia.delete({ where: { id: ideiaId } })
    expect(await db.planoMestre.count()).toBe(0)
    expect(await db.revisaoDoPlanoMestre.count()).toBe(0)
  })

  test('projeto com plano mestre não apaga (Restrict)', async () => {
    await plano(await ideia())
    await expect(db.projeto.delete({ where: { id: portal } })).rejects.toThrow()
  })
})

describe('pedido de cliente', () => {
  test('ideia criada para um projeto de cliente continua do dono', async () => {
    const i = await db.ideia.findUniqueOrThrow({ where: { id: await ideia() } })
    expect(i.pedidoDoCliente).toBe(false)
  })

  test('ideia que veio de relato nasce pedido de cliente', async () => {
    const i = await db.ideia.findUniqueOrThrow({
      where: { id: await ideia({ origemExterna: 'relato' }) },
    })
    expect(i.pedidoDoCliente).toBe(true)
  })

  test('a chave "Pedido do cliente" em Como vamos trabalhar liga e desliga', async () => {
    const ideiaId = await ideia()
    const config: ConfiguracaoDaIdeia = {
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: 'aprovar_desenho',
      escopo: { clientes: [clinica], projetos: [], padroes: false },
      ferramentas: {},
    }
    await configurarIdeia(admin, ideiaId, { ...config, pedidoDoCliente: true }, AGORA)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).pedidoDoCliente).toBe(
      true,
    )
    // sem a chave no envio, o que estava fica
    await configurarIdeia(admin, ideiaId, config, AGORA)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).pedidoDoCliente).toBe(
      true,
    )
    await configurarIdeia(admin, ideiaId, { ...config, pedidoDoCliente: false }, AGORA)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).pedidoDoCliente).toBe(
      false,
    )
  })
})

describe('origem externa da ideia (revisão #377)', () => {
  const config: ConfiguracaoDaIdeia = {
    parceiro: 'claude:opus',
    autonomiaDoPlanejamento: 'assistido',
    aprovacaoVisual: 'cada_tela',
    nivelDeExecucao: 'aprovar_desenho',
    escopo: { clientes: [], projetos: [], padroes: false },
    ferramentas: {},
  }

  test('ideia de relato guarda a origem e nasce pedido de cliente', async () => {
    const i = await db.ideia.findUniqueOrThrow({
      where: { id: await ideia({ origemExterna: 'ticket' }) },
    })
    expect(i).toMatchObject({ origemExterna: 'ticket', pedidoDoCliente: true })
  })

  test('a chave não desliga o pedido de cliente de uma ideia de relato', async () => {
    const ideiaId = await ideia({ origemExterna: 'relato' })
    const c = { ...config, escopo: { clientes: [clinica], projetos: [], padroes: false } }
    await expect(
      configurarIdeia(admin, ideiaId, { ...c, pedidoDoCliente: false }, AGORA),
    ).rejects.toThrow(
      'Esta ideia veio de um relato ou ticket do cliente: continua pedido de cliente.',
    )
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).pedidoDoCliente).toBe(
      true,
    )
    // ligada (ou sem a chave no envio) segue normal
    await configurarIdeia(admin, ideiaId, { ...c, pedidoDoCliente: true }, AGORA)
    await configurarIdeia(admin, ideiaId, c, AGORA)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).pedidoDoCliente).toBe(
      true,
    )
  })

  test('origem fora da lista é recusada pelo banco', async () => {
    const ideiaId = await ideia()
    await expect(
      db.ideia.update({ where: { id: ideiaId }, data: { origemExterna: 'email' } }),
    ).rejects.toThrow()
  })
})
