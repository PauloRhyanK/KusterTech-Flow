import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { adicionarFonte } from '@/modules/conhecimento/fontes'
import {
  criarItem,
  decidirRelacao,
  editarItem,
  mudarSituacao,
  proporRelacao,
} from '@/modules/conhecimento/itens'
import { importarConhecimento } from '@/modules/conhecimento/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-01T12:00:00.000Z')
const anterior = process.env.FLOW_ARQUIVOS_DIR
let dir: string
let admin: Sujeito
let clienteA: string
let clienteB: string
let projetoA: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-conhecimento-itens-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-i@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clienteA = (await db.cliente.create({ data: { nome: 'A', nomeNormalizado: 'a' } })).id
  clienteB = (await db.cliente.create({ data: { nome: 'B', nomeNormalizado: 'b' } })).id
  projetoA = (
    await db.projeto.create({
      data: { nome: 'P', nomeNormalizado: 'p', clientes: { create: { clienteId: clienteA } } },
    })
  ).id
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

const novo = (titulo: string, extra: Record<string, unknown> = {}) =>
  criarItem(
    admin,
    {
      titulo,
      resumo: `Resumo de ${titulo}.`,
      tipo: 'regra',
      dimensao: 'negocio',
      projetoId: projetoA,
      ...extra,
    },
    AGORA,
  )

describe('itens do conhecimento (K1)', () => {
  test('nasce proposta; editar guarda a versão anterior', async () => {
    const id = await novo('Desconto máximo')
    expect(await db.itemDeConhecimento.findUniqueOrThrow({ where: { id } })).toMatchObject({
      situacao: 'proposta',
      tipo: 'regra',
      camada: 'projeto',
    })
    await editarItem(admin, id, { resumo: 'Até 10%.' }, 'valor combinado', AGORA)
    const versoes = await db.versaoDoItem.findMany({ where: { itemId: id } })
    expect(versoes).toMatchObject([
      { numero: 1, resumo: 'Resumo de Desconto máximo.', motivo: 'valor combinado' },
    ])
  })

  test('confirmar exige evidência; com ela grava quem aprovou', async () => {
    const id = await novo('Desconto máximo')
    await expect(mudarSituacao(admin, id, 'confirmado', { motivo: 'ok' }, AGORA)).rejects.toThrow(
      /fonte/,
    )
    const f = await adicionarFonte(
      admin,
      {
        titulo: 'Ata',
        tipo: 'texto',
        projetoId: projetoA,
        classificacao: 'interna',
        texto: 'Desconto até 10%.',
      },
      AGORA,
    )
    await mudarSituacao(
      admin,
      id,
      'confirmado',
      { motivo: 'ata', evidencias: [{ revisaoId: f.revisaoId }] },
      AGORA,
    )
    expect(await db.itemDeConhecimento.findUniqueOrThrow({ where: { id } })).toMatchObject({
      situacao: 'confirmado',
      aprovadoPorId: admin.usuarioId,
      aprovadoEm: AGORA,
    })
  })

  test('evidência de fonte de outro cliente é recusada', async () => {
    const id = await novo('Desconto máximo')
    const fB = await adicionarFonte(
      admin,
      { titulo: 'Ata B', tipo: 'texto', clienteId: clienteB, classificacao: 'interna', texto: 'x' },
      AGORA,
    )
    await expect(
      mudarSituacao(
        admin,
        id,
        'confirmado',
        { motivo: 'x', evidencias: [{ revisaoId: fB.revisaoId }] },
        AGORA,
      ),
    ).rejects.toThrow(/não encontrada/)
  })

  test('relação "substitui" confirmada marca o destino como substituído; relação entre clientes é recusada', async () => {
    const velha = await novo('Regra velha')
    const nova = await novo('Regra nova')
    const deB = await criarItem(
      admin,
      { titulo: 'Do B', resumo: 'x', tipo: 'regra', dimensao: 'negocio', clienteId: clienteB },
      AGORA,
    )
    const rel = await proporRelacao(
      admin,
      { origemId: nova, destinoId: velha, tipo: 'substitui' },
      AGORA,
    )
    await decidirRelacao(admin, rel, 'confirmada', AGORA)
    expect((await db.itemDeConhecimento.findUniqueOrThrow({ where: { id: velha } })).situacao).toBe(
      'substituido',
    )
    await expect(
      proporRelacao(admin, { origemId: nova, destinoId: deB, tipo: 'contradiz' }, AGORA),
    ).rejects.toThrow(/não encontrado/)
    await expect(
      proporRelacao(admin, { origemId: nova, destinoId: nova, tipo: 'afeta' }, AGORA),
    ).rejects.toThrow()
  })

  test('item da empresa não aponta para conteúdo de cliente; trecho de outra revisão é recusado', async () => {
    const daEmpresa = await criarItem(
      admin,
      { titulo: 'Da empresa', resumo: 'x', tipo: 'regra', dimensao: 'negocio' },
      AGORA,
    )
    const deA = await novo('Do A')
    const fA = await adicionarFonte(
      admin,
      { titulo: 'Ata A', tipo: 'texto', projetoId: projetoA, classificacao: 'interna', texto: 'a' },
      AGORA,
    )
    await expect(
      mudarSituacao(
        admin,
        daEmpresa,
        'confirmado',
        { motivo: 'x', evidencias: [{ revisaoId: fA.revisaoId }] },
        AGORA,
      ),
    ).rejects.toThrow(/não encontrada/)
    await expect(
      proporRelacao(admin, { origemId: daEmpresa, destinoId: deA, tipo: 'afeta' }, AGORA),
    ).rejects.toThrow(/não encontrado/)
    const outra = await adicionarFonte(
      admin,
      {
        titulo: 'Outra A',
        tipo: 'texto',
        projetoId: projetoA,
        classificacao: 'interna',
        texto: 'b',
      },
      AGORA,
    )
    const fragOutra = await db.fragmento.findFirstOrThrow({ where: { revisaoId: outra.revisaoId } })
    await expect(
      mudarSituacao(
        admin,
        deA,
        'confirmado',
        { motivo: 'x', evidencias: [{ revisaoId: fA.revisaoId, fragmentoId: fragOutra.id }] },
        AGORA,
      ),
    ).rejects.toThrow(/não encontrada/)
  })

  test('reimportar o catálogo sem mudança não cria versão; com mudança cria', async () => {
    const item = {
      chave: 'padrao',
      camada: 'empresa' as const,
      titulo: 'Padrão',
      resumo: 'Um.',
      versao: '1',
      situacao: 'confirmado' as const,
    }
    await importarConhecimento(admin, [item])
    await importarConhecimento(admin, [item])
    const id = (await db.itemDeConhecimento.findFirstOrThrow()).id
    expect(await db.versaoDoItem.count({ where: { itemId: id } })).toBe(0)
    await importarConhecimento(admin, [{ ...item, resumo: 'Dois.', versao: '2' }])
    expect(await db.versaoDoItem.findMany({ where: { itemId: id } })).toMatchObject([
      { numero: 1, resumo: 'Um.', versao: '1', motivo: 'importação' },
    ])
  })
})
