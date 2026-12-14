import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: { demanda: { findUnique } } }))

import { conferirVinculoDoExecutor } from './paperclip-service'

const empresa = '83ad3c55-8aff-4140-9f43-7b0fcd5e22ca'
const demanda = '75b039aa-ed44-4d46-ac17-7897b82b4a70'
const tarefa = '975dbfee-1067-4036-b351-5380434672b7'
const chave = Buffer.alloc(32, 1)
const assinar = (d = demanda, t = tarefa) =>
  `Bearer ${createHmac('sha256', chave).update(`vinculo:${d}:${t}`).digest('hex')}`

beforeEach(() => {
  vi.stubEnv('PAPERCLIP_URL', 'https://paperclip.example/')
  vi.stubEnv('PAPERCLIP_EMPRESA', empresa)
  vi.stubEnv('PAPERCLIP_CANAL', 'flow/entregas')
  vi.stubEnv('PAPERCLIP_TOKEN', 'teste')
  vi.stubEnv('PAPERCLIP_PACOTE_CHAVE', chave.toString('base64'))
  vi.stubEnv('PAPERCLIP_REPOSITORIOS', 'Time/Produto')
  findUnique.mockReset()
})
afterEach(() => vi.unstubAllEnvs())

const ativa = (paperclipTarefaId: string | null) => ({
  paperclipTarefaId,
  encerrada: null,
  projeto: { arquivadoEm: null },
})

describe('conferirVinculoDoExecutor', () => {
  it('responde 401 sem cabeçalho, malformado ou com assinatura inválida', async () => {
    expect(await conferirVinculoDoExecutor(demanda, tarefa, null)).toBe(401)
    expect(await conferirVinculoDoExecutor(demanda, tarefa, 'Bearer abc')).toBe(401)
    expect(await conferirVinculoDoExecutor(demanda, tarefa, `Bearer ${'0'.repeat(64)}`)).toBe(401)
    expect(await conferirVinculoDoExecutor(demanda, tarefa, assinar(demanda, empresa))).toBe(401)
    expect(findUnique).not.toHaveBeenCalled()
  })

  it('responde 401 quando o Paperclip não está configurado', async () => {
    vi.stubEnv('PAPERCLIP_URL', '')
    expect(await conferirVinculoDoExecutor(demanda, tarefa, assinar())).toBe(401)
    expect(findUnique).not.toHaveBeenCalled()
  })

  it('responde 409 enquanto a tarefa não está vinculada', async () => {
    findUnique.mockResolvedValue(ativa(null))
    expect(await conferirVinculoDoExecutor(demanda, tarefa, assinar())).toBe(409)
  })

  it('responde 200 com vínculo igual e 404 com outra tarefa ou demanda ausente', async () => {
    findUnique.mockResolvedValue(ativa(tarefa))
    expect(await conferirVinculoDoExecutor(demanda, tarefa, assinar())).toBe(200)
    findUnique.mockResolvedValue(ativa(empresa))
    expect(await conferirVinculoDoExecutor(demanda, tarefa, assinar())).toBe(404)
    findUnique.mockResolvedValue(null)
    expect(await conferirVinculoDoExecutor(demanda, tarefa, assinar())).toBe(404)
  })
})
