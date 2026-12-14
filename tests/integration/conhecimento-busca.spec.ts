import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { buscarConhecimento } from '@/modules/conhecimento/busca'
import { adicionarFonte, removerFonte } from '@/modules/conhecimento/fontes'
import { criarItem, mudarSituacao } from '@/modules/conhecimento/itens'
import { importarConhecimento } from '@/modules/conhecimento/service'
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
let projetoB: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-conhecimento-busca-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-b@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clienteA = (await db.cliente.create({ data: { nome: 'A', nomeNormalizado: 'a' } })).id
  clienteB = (await db.cliente.create({ data: { nome: 'B', nomeNormalizado: 'b' } })).id
  const proj = (nome: string, clienteId: string) =>
    db.projeto.create({
      data: { nome, nomeNormalizado: nome.toLowerCase(), clientes: { create: { clienteId } } },
    })
  projetoA = (await proj('Portal A', clienteA)).id
  projetoB = (await proj('Portal B', clienteB)).id
  const v = await criarUsuario({
    email: 'aprovador-a@local.test',
    nome: 'Aprovador A',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'APROVADOR', clienteId: clienteA }],
  })
  doA = { usuarioId: v.id, papeis: [{ papel: 'APROVADOR', clienteId: clienteA }] }
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

async function confirmado(titulo: string, projetoId: string, texto: string) {
  const f = await adicionarFonte(
    admin,
    { titulo: `Fonte ${titulo}`, tipo: 'texto', projetoId, classificacao: 'interna', texto },
    AGORA,
  )
  const id = await criarItem(
    admin,
    { titulo, resumo: texto, tipo: 'decisao', dimensao: 'negocio', projetoId },
    AGORA,
  )
  await mudarSituacao(
    admin,
    id,
    'confirmado',
    { motivo: 'ata', evidencias: [{ revisaoId: f.revisaoId }] },
    AGORA,
  )
  return { itemId: id, ...f }
}

describe('busca do conhecimento (K1)', () => {
  test('acha decisão por "decisões", com trecho da fonte e item vigente', async () => {
    await confirmado(
      'Decisão sobre reembolso',
      projetoA,
      'A decisão do reembolso ficou com o gerente.',
    )
    const r = await buscarConhecimento(admin, 'decisões de reembolso', {}, AGORA)
    expect(r.itens).toMatchObject([{ titulo: 'Decisão sobre reembolso', vigente: true }])
    expect(r.trechos[0]).toMatchObject({ fonteTitulo: 'Fonte Decisão sobre reembolso', revisao: 1 })
    expect(r.trechos[0]!.trecho).toMatch(/reembolso/)
  })

  test('proposta só aparece quando pedida, e nunca como vigente', async () => {
    await criarItem(
      admin,
      {
        titulo: 'Reembolso automático',
        resumo: 'Ideia.',
        tipo: 'ideia',
        dimensao: 'produto',
        projetoId: projetoA,
      },
      AGORA,
    )
    expect((await buscarConhecimento(admin, 'reembolso', {}, AGORA)).itens).toEqual([])
    expect(
      (await buscarConhecimento(admin, 'reembolso', { incluirPropostas: true }, AGORA)).itens,
    ).toMatchObject([{ situacao: 'proposta', vigente: false }])
  })

  test('AC24: usuário do cliente A não acha nada do cliente B, nem pista; a consulta fica registrada sem o texto', async () => {
    await confirmado('Cláusula sigilosa zebra', projetoB, 'Multa zebra de rescisão do cliente B.')
    await confirmado('Regra pública do A', projetoA, 'Prazo de entrega do A.')
    const r = await buscarConhecimento(doA, 'zebra rescisão', {}, AGORA)
    expect(r).toEqual({ itens: [], trechos: [] })
    expect((await buscarConhecimento(doA, 'prazo entrega', {}, AGORA)).itens).toHaveLength(1)
    const consulta = await db.consultaDeConhecimento.findFirstOrThrow({
      where: { usuarioId: doA.usuarioId },
      orderBy: { criadaEm: 'asc' },
    })
    expect(consulta).toMatchObject({ finalidade: 'busca', resultados: [] })
    expect(JSON.stringify(consulta)).not.toMatch(/zebra/)
    // filtrar pelo projeto do outro cliente também não abre nada
    expect(await buscarConhecimento(doA, 'zebra', { projetoId: projetoB }, AGORA)).toEqual({
      itens: [],
      trechos: [],
    })
  })

  test('caracteres especiais não quebram; fonte removida some da busca', async () => {
    const f = await confirmado('Cobrança trimestral', projetoA, 'Cobrança trimestral combinada.')
    await expect(buscarConhecimento(admin, "a' & b: (c | !", {}, AGORA)).resolves.toBeDefined()
    await removerFonte(admin, f.fonteId, 'Ata errada.', AGORA)
    expect((await buscarConhecimento(admin, 'trimestral', {}, AGORA)).trechos).toEqual([])
  })

  test('revisão nova da fonte tira a antiga da busca', async () => {
    const base = {
      titulo: 'Ata viva',
      tipo: 'texto' as const,
      projetoId: projetoA,
      classificacao: 'interna' as const,
    }
    await adicionarFonte(admin, { ...base, texto: 'Valor antigo: girafa.' }, AGORA)
    await adicionarFonte(admin, { ...base, texto: 'Valor novo: elefante.' }, AGORA)
    expect((await buscarConhecimento(admin, 'girafa', {}, AGORA)).trechos).toEqual([])
    expect((await buscarConhecimento(admin, 'elefante', {}, AGORA)).trechos).toMatchObject([
      { revisao: 2 },
    ])
  })

  test('importa e encontra capacidades por escopo sem duplicar fichas em paralelo', async () => {
    const base = {
      tipo: 'capacidade',
      resumo: 'Guia de uso do conector.',
      situacao: 'confirmado',
      versao: '1',
      origemUrl: 'https://example.invalid/contrato',
    }
    const comum = { ...base, camada: 'biblioteca', chave: 'comum', titulo: 'Conector comum' }
    const resultados = await Promise.all([
      importarConhecimento(admin, [comum]),
      importarConhecimento(admin, [comum]),
    ])
    expect(resultados.reduce((total, r) => total + r.criados, 0)).toBe(1)
    await importarConhecimento(admin, [
      { ...base, camada: 'projeto', chave: 'alfa', projeto: 'Portal A', titulo: 'Conector alfa' },
      { ...base, camada: 'projeto', chave: 'beta', projeto: 'Portal B', titulo: 'Conector beta' },
    ])
    const filtros = { somenteCapacidades: true, projetoId: projetoA }
    const resultado = await buscarConhecimento(doA, 'conector', filtros, AGORA)
    expect(resultado.itens.map((item) => item.titulo).sort()).toEqual([
      'Conector alfa',
      'Conector comum',
    ])
    expect(resultado.itens[0]?.origemUrl).toBe(base.origemUrl)
    expect(resultado.trechos).toEqual([])
    expect(await buscarConhecimento(doA, 'conector', { ...filtros, projetoId: projetoB })).toEqual({
      itens: [],
      trechos: [],
    })
  })

  test('capacidade de outro cliente não aparece na busca do projeto, nem para o admin', async () => {
    const base = {
      tipo: 'capacidade',
      camada: 'biblioteca',
      resumo: 'Guia de uso do conector.',
      situacao: 'confirmado',
      versao: '1',
    }
    await importarConhecimento(admin, [
      { ...base, chave: 'do-a', cliente: 'A', titulo: 'Conector do cliente A' },
      { ...base, chave: 'do-b', cliente: 'B', titulo: 'Conector do cliente B' },
    ])
    const filtros = { somenteCapacidades: true, projetoId: projetoA }
    const doAdmin = await buscarConhecimento(admin, 'conector', filtros, AGORA)
    expect(doAdmin.itens.map((i) => i.titulo)).toEqual(['Conector do cliente A'])
    const doUsuarioA = await buscarConhecimento(doA, 'conector', filtros, AGORA)
    expect(doUsuarioA.itens.map((i) => i.titulo)).toEqual(['Conector do cliente A'])
  })

  test('reimportar com outro tipo guarda o tipo anterior na versão', async () => {
    const base = {
      camada: 'biblioteca',
      chave: 'regra-x',
      titulo: 'Regra X',
      resumo: 'Texto.',
      situacao: 'confirmado',
      versao: '1',
    }
    await importarConhecimento(admin, [{ ...base, tipo: 'capacidade' }])
    // o importador só aceita capacidade; o tipo anterior vem de um item que já existia como decisão
    await db.itemDeConhecimento.updateMany({
      where: { chave: 'regra-x' },
      data: { tipo: 'decisao' },
    })
    await importarConhecimento(admin, [{ ...base, tipo: 'capacidade', titulo: 'Regra X v2' }])
    const item = await db.itemDeConhecimento.findFirstOrThrow({ where: { chave: 'regra-x' } })
    expect(item.tipo).toBe('capacidade')
    const versoes = await db.versaoDoItem.findMany({ where: { itemId: item.id } })
    expect(versoes).toMatchObject([{ numero: 1, tipo: 'decisao' }])
  })

  test('leitor sem permissão de conhecimento não busca', async () => {
    const leitor: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: null }],
    }
    await expect(buscarConhecimento(leitor, 'x', {}, AGORA)).rejects.toThrow()
  })
})
