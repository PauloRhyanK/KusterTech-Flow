import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import {
  autenticarWorker,
  criarAparelho,
  criarWorker,
  revogarAparelho,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

process.env.FLOW_MODULOS_EXTRAS = 'fabrica-operacao'

let admin: Sujeito
let leitor: Sujeito

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-aparelhos@local.test',
    nome: 'Admin Aparelhos',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  leitor = { usuarioId: usuario.id, papeis: [{ papel: 'LEITOR', clienteId: null }] }
})

afterAll(async () => {
  await db.$disconnect()
})

describe('aparelho da Fábrica', () => {
  test('o token do aparelho registra um worker por vaga, uma vez só', async () => {
    const { id, token } = await criarAparelho(admin, 'mac', true)
    expect(token.startsWith('fa_')).toBe(true)

    const um = await autenticarWorker(`Bearer ${token}.1`)
    const deNovo = await autenticarWorker(`Bearer ${token}.1`)
    const dois = await autenticarWorker(`Bearer ${token}.2`)

    expect(um).not.toBeNull()
    expect(deNovo).toEqual(um)
    expect(dois!.id).not.toBe(um!.id)
    const workers = await db.workerDaFabrica.findMany({ orderBy: { nome: 'asc' } })
    expect(workers.map((w) => [w.nome, w.aparelhoId])).toEqual([
      ['mac-1', id],
      ['mac-2', id],
    ])
  })

  test('vaga inválida ou token desconhecido não autentica nem cria worker', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    for (const sufixo of ['', '.0', '.9', '.x']) {
      expect(await autenticarWorker(`Bearer ${token}${sufixo}`)).toBeNull()
    }
    expect(await autenticarWorker('Bearer fa_naoexiste.1')).toBeNull()
    expect(await db.workerDaFabrica.count()).toBe(0)
  })

  test('aparelho revogado: os workers dele param de autenticar', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    await autenticarWorker(`Bearer ${token}.1`)
    await revogarAparelho(admin, 'mac')
    expect(await autenticarWorker(`Bearer ${token}.1`)).toBeNull()
    expect(await autenticarWorker(`Bearer ${token}.2`)).toBeNull()
    expect(await db.workerDaFabrica.count({ where: { revogadoEm: null } })).toBe(0)
  })

  test('worker do aparelho pausado não autentica; o de token próprio segue valendo', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    const w = await autenticarWorker(`Bearer ${token}.1`)
    await db.workerDaFabrica.update({ where: { id: w!.id }, data: { pausado: true } })
    expect(await autenticarWorker(`Bearer ${token}.1`)).toBeNull()

    const antigo = await criarWorker(admin, 'oficina-1')
    expect(await autenticarWorker(`Bearer ${antigo.token}`)).toEqual({ id: antigo.id })
  })

  test('o token do aparelho não toma um worker de token próprio com o mesmo nome', async () => {
    const proprio = await criarWorker(admin, 'mac-1')
    const { token } = await criarAparelho(admin, 'mac', false)
    expect(await autenticarWorker(`Bearer ${token}.1`)).toBeNull()
    expect(await autenticarWorker(`Bearer ${proprio.token}`)).toEqual({ id: proprio.id })
  })

  test('só quem gerencia a configuração cria ou revoga; nome inválido ou repetido é recusado', async () => {
    await expect(criarAparelho(leitor, 'mac', true)).rejects.toThrow()
    await expect(criarAparelho(admin, 'Mac do Paulo', true)).rejects.toThrow('Nome do aparelho')
    await criarAparelho(admin, 'mac', true)
    await expect(criarAparelho(admin, 'mac', true)).rejects.toThrow('Já existe')
    await expect(revogarAparelho(leitor, 'mac')).rejects.toThrow()
    await expect(revogarAparelho(admin, 'vps')).rejects.toThrow('não existe')
  })
})
