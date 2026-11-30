import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { adicionarFonte } from '@/modules/conhecimento/fontes'
import {
  pegarTarefaDeConhecimento,
  receberResultadoDeConhecimento,
} from '@/modules/conhecimento/processamento'
import { reterOriginais } from '@/modules/conhecimento/worker'
import { caminhoDoArquivo } from '@/modules/demandas/arquivos'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-01T12:00:00.000Z')
const anterior = process.env.FLOW_ARQUIVOS_DIR
let dir: string
let admin: Sujeito
let projeto: string
const folgado = async () => ({ livres: 900, total: 1000 })
const existe = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  )

async function audio(titulo: string, quando: Date) {
  return adicionarFonte(
    admin,
    {
      titulo,
      tipo: 'audio',
      projetoId: projeto,
      classificacao: 'interna',
      consentimento: 'teste',
      arquivo: { nome: 'a.ogg', mime: 'audio/ogg', stream: new Blob([titulo]).stream() },
    },
    quando,
  )
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-retencao-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-ret@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projeto = (await db.projeto.create({ data: { nome: 'P', nomeNormalizado: 'p' } })).id
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

describe('retenção dos originais (K2)', () => {
  test('depois de 90 dias o áudio sai do disco; a transcrição fica', async () => {
    const velho = await audio('Reunião fictícia velha', new Date(AGORA.getTime() - 91 * 86_400_000))
    const novo = await audio('Reunião fictícia nova', AGORA)
    const t = await pegarTarefaDeConhecimento(['transcrever'], AGORA)
    await receberResultadoDeConhecimento(
      t!.id,
      { tentativa: 1, fragmentos: [{ ordem: 0, inicioSeg: 0, fimSeg: 5, texto: 'Olá.' }] },
      AGORA,
    )
    const r = await reterOriginais(AGORA, folgado)
    expect(r).toEqual({ apagados: 1 })
    expect(await existe(caminhoDoArquivo(velho.fonteId, velho.revisaoId, 'conhecimento'))).toBe(
      false,
    )
    expect(await existe(caminhoDoArquivo(novo.fonteId, novo.revisaoId, 'conhecimento'))).toBe(true)
    const rv = await db.revisaoDaFonte.findUniqueOrThrow({ where: { id: velho.revisaoId } })
    expect(rv).toMatchObject({ caminho: null, originalApagadoEm: AGORA })
    expect(await db.fragmento.count({ where: { revisaoId: velho.revisaoId } })).toBe(1)
    // de novo: nada mais a apagar
    expect(await reterOriginais(AGORA, folgado)).toEqual({ apagados: 0 })
  })
})
