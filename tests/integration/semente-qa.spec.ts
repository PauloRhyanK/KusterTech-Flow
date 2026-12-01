import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { semearQa } from '@/modules/fabrica/semente-qa'
import { limparBanco } from './banco-de-teste'

const EMAIL = 'qa@flow.test'
const AGORA = new Date('2026-11-30T12:00:00.000Z')

beforeEach(async () => {
  await limparBanco()
  vi.stubEnv('FABRICA_QA_EMAIL', EMAIL)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('semente de QA', () => {
  test('rodar duas vezes deixa um worker só, com o sinal de 47 min atrás', async () => {
    const usuario = await db.usuario.create({
      data: { email: EMAIL, nome: 'QA', senhaHash: 'hash-ficticio' },
    })

    await semearQa(db, new Date(AGORA.getTime() - 60_000))
    await semearQa(db, AGORA)

    const workers = await db.workerDaFabrica.findMany()
    expect(workers).toHaveLength(1)
    expect(workers[0]).toMatchObject({ nome: 'qa-worker-falso', criadoPorId: usuario.id })
    expect(workers[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/)
    expect(workers[0]!.ultimoSinalEm?.toISOString()).toBe('2026-11-30T11:13:00.000Z')
  })

  test('sem o usuário de FABRICA_QA_EMAIL, recusa e não grava', async () => {
    await expect(semearQa(db, AGORA)).rejects.toThrow()
    expect(await db.workerDaFabrica.count()).toBe(0)
  })

  test('sem FABRICA_QA_EMAIL, recusa', async () => {
    vi.stubEnv('FABRICA_QA_EMAIL', '')
    await expect(semearQa(db, AGORA)).rejects.toThrow('FABRICA_QA_EMAIL')
  })
})
