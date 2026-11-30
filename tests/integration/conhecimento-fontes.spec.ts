import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { adicionarFonte, removerFonte } from '@/modules/conhecimento/fontes'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-01T12:00:00.000Z')
const anterior = process.env.FLOW_ARQUIVOS_DIR
let dir: string
let admin: Sujeito
let doA: Sujeito
let clienteA: string
let clienteB: string
let projetoA: string

const stream = (texto: string) => new Blob([texto]).stream()

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-conhecimento-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-k@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clienteA = (
    await db.cliente.create({ data: { nome: 'Cliente A', nomeNormalizado: 'cliente a' } })
  ).id
  clienteB = (
    await db.cliente.create({ data: { nome: 'Cliente B', nomeNormalizado: 'cliente b' } })
  ).id
  projetoA = (
    await db.projeto.create({
      data: {
        nome: 'Portal A',
        nomeNormalizado: 'portal a',
        clientes: { create: { clienteId: clienteA } },
      },
    })
  ).id
  doA = { usuarioId: u.id, papeis: [{ papel: 'APROVADOR', clienteId: clienteA }] }
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

const base = () => ({
  titulo: 'Reunião fictícia de cobrança',
  tipo: 'texto' as const,
  projetoId: projetoA,
  classificacao: 'interna' as const,
})

describe('fontes do conhecimento (K1)', () => {
  test('texto vira fonte disponível com fragmentos; o original fica no armazenamento privado', async () => {
    const r = await adicionarFonte(
      admin,
      { ...base(), texto: 'Primeiro.\n\nSegundo parágrafo.' },
      AGORA,
    )
    expect(r.nova).toBe(true)
    const fonte = await db.fonteDeConhecimento.findUniqueOrThrow({ where: { id: r.fonteId } })
    expect(fonte).toMatchObject({ estado: 'disponivel', criadaPorId: admin.usuarioId })
    const frag = await db.fragmento.findMany({
      where: { revisaoId: r.revisaoId },
      orderBy: { ordem: 'asc' },
    })
    expect(frag.map((f) => f.texto)).toEqual(['Primeiro.\n\nSegundo parágrafo.'])
    const rev = await db.revisaoDaFonte.findUniqueOrThrow({ where: { id: r.revisaoId } })
    expect(rev.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await readdir(join(dir, 'conhecimento', r.fonteId))).toEqual([r.revisaoId])
  })

  test('mesmo conteúdo de novo não cria revisão; conteúdo novo com o mesmo título vira a revisão 2', async () => {
    const r1 = await adicionarFonte(admin, { ...base(), texto: 'Igual.' }, AGORA)
    const r2 = await adicionarFonte(admin, { ...base(), texto: 'Igual.' }, AGORA)
    expect(r2).toEqual({ ...r1, nova: false })
    const r3 = await adicionarFonte(admin, { ...base(), texto: 'Diferente.' }, AGORA)
    expect(r3.fonteId).toBe(r1.fonteId)
    expect(
      (await db.revisaoDaFonte.findUniqueOrThrow({ where: { id: r3.revisaoId } })).numero,
    ).toBe(2)
  })

  test('arquivo de áudio fica guardado e aguardando processamento; tipo fora da lista é recusado', async () => {
    const r = await adicionarFonte(
      admin,
      {
        ...base(),
        tipo: 'audio',
        consentimento: 'Gravação autorizada pelo cliente',
        arquivo: { nome: 'r.mp3', mime: 'audio/mpeg', stream: stream('ID3...') },
      },
      AGORA,
    )
    expect(
      (await db.fonteDeConhecimento.findUniqueOrThrow({ where: { id: r.fonteId } })).estado,
    ).toBe('aguardando_processamento')
    await expect(
      adicionarFonte(
        admin,
        {
          ...base(),
          tipo: 'documento',
          arquivo: { nome: 'x.exe', mime: 'application/x-msdownload', stream: stream('MZ') },
        },
        AGORA,
      ),
    ).rejects.toThrow(/tipo de arquivo/i)
    await expect(
      adicionarFonte(
        admin,
        {
          ...base(),
          tipo: 'audio',
          arquivo: { nome: 'r.mp3', mime: 'audio/mpeg', stream: stream('x') },
        },
        AGORA,
      ),
    ).rejects.toThrow(/autoriza/i)
  })

  test('quem não importa conhecimento não adiciona fonte', async () => {
    await expect(adicionarFonte(doA, { ...base(), texto: 'x' }, AGORA)).rejects.toBeInstanceOf(
      ErroDeAutorizacao,
    )
  })

  test('fonte de projeto de um cliente não pode ser marcada como de outro cliente', async () => {
    await expect(
      adicionarFonte(admin, { ...base(), clienteId: clienteB, texto: 'x' }, AGORA),
    ).rejects.toThrow(/cliente/)
  })

  test('remover apaga o texto e o original, guarda a trilha e contesta os itens que ela sustentava', async () => {
    const r = await adicionarFonte(
      admin,
      { ...base(), texto: 'A decisão sobre cobrança foi adiada.' },
      AGORA,
    )
    const item = await db.itemDeConhecimento.create({
      data: {
        chave: 'cobranca',
        camada: 'projeto',
        projetoId: projetoA,
        titulo: 'Cobrança adiada',
        resumo: 'Fica para depois.',
        versao: '1',
        situacao: 'confirmado',
        evidencias: { create: { revisaoId: r.revisaoId } },
      },
    })
    const saida = await removerFonte(admin, r.fonteId, 'Substituída pela ata oficial.', AGORA)
    expect(saida.itensAfetados).toEqual([item.id])
    expect(await db.fragmento.count()).toBe(0)
    expect(await readdir(join(dir, 'conhecimento', r.fonteId)).catch(() => [])).toEqual([])
    const fonte = await db.fonteDeConhecimento.findUniqueOrThrow({
      where: { id: r.fonteId },
      include: { revisoes: true },
    })
    expect(fonte).toMatchObject({
      estado: 'removida',
      removidaPorId: admin.usuarioId,
      motivoRemocao: 'Substituída pela ata oficial.',
    })
    expect(fonte.revisoes[0]).toMatchObject({
      caminho: null,
      hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect(await db.itemDeConhecimento.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject(
      {
        situacao: 'contestado',
      },
    )
    expect(await db.versaoDoItem.findMany({ where: { itemId: item.id } })).toMatchObject([
      { numero: 1, situacao: 'confirmado', motivo: 'fonte removida' },
    ])
    await expect(removerFonte(doA, r.fonteId, 'x', AGORA)).rejects.toBeInstanceOf(ErroDeAutorizacao)
  })
})
