import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { criarIdeia } from '@/modules/estudio/service'
import type { Sujeito } from '@/lib/auth/autorizar'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-07T15:00:00.000Z')
let admin: Sujeito
let ideiaId: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-estudio-sessao@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  ideiaId = (
    await criarIdeia(
      admin,
      { origem: 'ideia', texto: 'Agenda online', clienteId: null, projetoId: null },
      AGORA,
    )
  ).ideiaId
})

afterAll(async () => {
  await db.$disconnect()
})

describe('banco da sessão ao vivo', () => {
  test('a resposta ao vivo é única por ideia', async () => {
    await db.respostaAoVivo.create({ data: { ideiaId, estado: 'Pensando…' } })
    await expect(
      db.respostaAoVivo.create({ data: { ideiaId, estado: 'Pensando…' } }),
    ).rejects.toMatchObject({ code: 'P2002' })
  })

  test('a ideia nasce com a sessão desligada e a mensagem aceita passos', async () => {
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
    expect(ideia.sessaoAoVivo).toBe(false)
    expect(ideia.sessaoClaude).toBeNull()
    const m = await db.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'parceiro',
        texto: 'oi',
        passos: [{ rotulo: 'Li X', estado: 'feito' }],
      },
    })
    expect(m.entregueAoAtendenteEm).toBeNull()
  })
})
