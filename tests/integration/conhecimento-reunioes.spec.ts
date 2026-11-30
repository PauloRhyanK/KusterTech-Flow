import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { adicionarFonte } from '@/modules/conhecimento/fontes'
import {
  pegarTarefaDeConhecimento,
  receberResultadoDeConhecimento,
} from '@/modules/conhecimento/processamento'
import {
  confirmarFatosEmLote,
  decidirProposta,
  fatosDasReunioes,
  originalParaOuvir,
  reunioesParaODecidir,
  resolverConflito,
} from '@/modules/conhecimento/reunioes'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

// Tudo fictício: reuniões inventadas, áudio de bytes falsos.
const AGORA = new Date('2026-12-01T12:00:00.000Z')
const anterior = process.env.FLOW_ARQUIVOS_DIR
let dir: string
let admin: Sujeito
let leitorB: Sujeito
let projetoA: string

async function reuniao(titulo: string, data: string, falas: string[]) {
  const r = await adicionarFonte(
    admin,
    {
      titulo,
      tipo: 'audio',
      projetoId: projetoA,
      classificacao: 'confidencial',
      dataDoDocumento: new Date(data),
      consentimento: 'participantes avisados (teste)',
      arquivo: {
        nome: 'r.ogg',
        mime: 'audio/ogg',
        stream: new Blob([`audio falso ${titulo}`]).stream(),
      },
    },
    AGORA,
  )
  const t = await pegarTarefaDeConhecimento(['transcrever'], AGORA)
  await receberResultadoDeConhecimento(
    t!.id,
    {
      tentativa: t!.tentativa,
      fragmentos: falas.map((texto, ordem) => ({
        ordem,
        inicioSeg: ordem * 60 + 10,
        fimSeg: ordem * 60 + 40,
        texto,
      })),
    },
    AGORA,
  )
  return r
}

type Item = {
  tipo: 'decisao' | 'regra' | 'requisito' | 'processo'
  titulo: string
  fragmentos: number[]
  contradiz?: string[]
}

async function extrair(itens: Item[]) {
  const e = await pegarTarefaDeConhecimento(['extrair'], AGORA)
  expect(e).not.toBeNull()
  const r = await receberResultadoDeConhecimento(
    e!.id,
    {
      tentativa: e!.tentativa,
      modelo: 'sonnet',
      custoUsd: 0,
      itens: itens.map((i) => ({ dimensao: 'negocio' as const, resumo: i.titulo, ...i })),
    },
    AGORA,
  )
  expect(r).toBe('aplicado')
  return e!
}

const item = (titulo: string) => db.itemDeConhecimento.findFirstOrThrow({ where: { titulo } })

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-reunioes-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-reunioes@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const clienteA = (
    await db.cliente.create({ data: { nome: 'Padaria A', nomeNormalizado: 'padaria a' } })
  ).id
  const clienteB = (
    await db.cliente.create({ data: { nome: 'Loja B', nomeNormalizado: 'loja b' } })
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
  const ub = await criarUsuario({
    email: 'leitor-b@local.test',
    nome: 'Leitor B',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'APROVADOR', clienteId: clienteB }],
  })
  leitorB = { usuarioId: ub.id, papeis: [{ papel: 'APROVADOR', clienteId: clienteB }] }
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

describe('reuniões no Decidir e na Curadoria', () => {
  test('decisões e regras vão ao Decidir com o trecho; fatos simples ficam na curadoria', async () => {
    const r = await reuniao('Alinhamento do portal', '2026-11-18', [
      'a loja abre seis horas, o site também',
      'antes de ir para o site, a Marta dá o ok',
    ])
    await extrair([
      { tipo: 'requisito', titulo: 'O portal abre às 6h', fragmentos: [0] },
      { tipo: 'decisao', titulo: 'O cliente aprova cada publicação', fragmentos: [1] },
    ])
    const { reunioes, conflitos } = await reunioesParaODecidir({ global: true })
    expect(conflitos).toEqual([])
    expect(reunioes).toHaveLength(1)
    expect(reunioes[0]!.fonte.titulo).toBe('Alinhamento do portal')
    expect(reunioes[0]!.fonte.projeto).toBe('Portal A')
    expect(reunioes[0]!.propostas.map((p) => p.titulo)).toEqual([
      'O cliente aprova cada publicação',
    ])
    expect(reunioes[0]!.propostas[0]!.trecho).toMatchObject({
      revisaoId: r.revisaoId,
      inicioSeg: 70,
      audio: true,
      texto: 'antes de ir para o site, a Marta dá o ok',
    })
    const fatos = await fatosDasReunioes(admin)
    expect(fatos).toHaveLength(1)
    expect(fatos[0]!.propostas.map((p) => p.titulo)).toEqual(['O portal abre às 6h'])
    expect(fatos[0]!.foramAoDecidir).toBe(1)
  })

  test('confirmar, contestar com frase e rejeitar; outro cliente não vê nem decide', async () => {
    await reuniao('Alinhamento', '2026-11-18', ['fala um', 'fala dois', 'fala três'])
    await extrair([
      { tipo: 'decisao', titulo: 'Decisão um', fragmentos: [0] },
      { tipo: 'regra', titulo: 'Regra dois', fragmentos: [1] },
      { tipo: 'decisao', titulo: 'Decisão três', fragmentos: [2] },
    ])
    const [um, dois, tres] = await Promise.all([
      item('Decisão um'),
      item('Regra dois'),
      item('Decisão três'),
    ])
    await expect(decidirProposta(leitorB, um.id, 'confirmar')).rejects.toThrow()
    expect((await fatosDasReunioes(leitorB)).length).toBe(0)

    await decidirProposta(admin, um.id, 'confirmar', '', AGORA)
    await expect(decidirProposta(admin, dois.id, 'contestar', '  ')).rejects.toThrow(/errado/)
    await decidirProposta(admin, dois.id, 'contestar', 'só vale para preços', AGORA)
    await decidirProposta(admin, tres.id, 'rejeitar', '', AGORA)
    const depois = await db.itemDeConhecimento.findMany({
      orderBy: { titulo: 'asc' },
      select: { titulo: true, situacao: true, aprovadoPorId: true },
    })
    expect(depois).toEqual([
      { titulo: 'Decisão três', situacao: 'rejeitado', aprovadoPorId: null },
      { titulo: 'Decisão um', situacao: 'confirmado', aprovadoPorId: admin.usuarioId },
      { titulo: 'Regra dois', situacao: 'contestado', aprovadoPorId: null },
    ])
    const versao = await db.versaoDoItem.findFirstOrThrow({ where: { itemId: dois.id } })
    expect(versao.motivo).toBe('só vale para preços')
    await expect(decidirProposta(admin, um.id, 'rejeitar')).rejects.toThrow(/já foi decidida/)
    expect((await reunioesParaODecidir({ global: true })).reunioes).toEqual([])
  })

  test('confirmar fatos em lote só confirma os fatos desta reunião ainda propostos', async () => {
    const r = await reuniao('Alinhamento', '2026-11-18', ['abre às 6h', 'mínimo 30', 'Centro'])
    await extrair([
      { tipo: 'requisito', titulo: 'Abre às 6h', fragmentos: [0] },
      { tipo: 'requisito', titulo: 'Pedido mínimo de R$ 30', fragmentos: [1] },
      { tipo: 'decisao', titulo: 'Entrega só no Centro', fragmentos: [2] },
    ])
    const ids = (await db.itemDeConhecimento.findMany({ select: { id: true } })).map((i) => i.id)
    await expect(confirmarFatosEmLote(leitorB, r.fonteId, ids)).rejects.toThrow()
    const feito = await confirmarFatosEmLote(admin, r.fonteId, ids, AGORA)
    expect(feito).toEqual({ confirmados: 2, ficaram: 1 })
    expect((await item('Entrega só no Centro')).situacao).toBe('proposta')
  })

  test('AC22: duas reuniões discordam, nenhuma revoga a outra; vale a escolhida pelo dono', async () => {
    await reuniao('Alinhamento do portal', '2026-11-18', ['a Marta dá o ok antes do site'])
    await extrair([{ tipo: 'regra', titulo: 'Tudo passa pela Marta', fragmentos: [0] }])
    const antiga = await item('Tudo passa pela Marta')
    await decidirProposta(admin, antiga.id, 'confirmar', '', AGORA)

    await reuniao('Revisão semanal', '2026-11-25', ['preço pode subir direto'])
    const tarefa = await extrair([
      {
        tipo: 'regra',
        titulo: 'Preço sobe sem a Marta',
        fragmentos: [0],
        // um id fora do pacote é ignorado
        contradiz: [antiga.id, '00000000-0000-4000-8000-000000000000'],
      },
    ])
    expect(tarefa.existentes?.map((e) => e.id)).toEqual([antiga.id])
    const nova = await item('Preço sobe sem a Marta')
    expect(await db.relacaoDeConhecimento.count()).toBe(1)

    // a reunião nova sozinha não muda nada: a antiga continua vigente e a nova não confirma direto
    expect((await item('Tudo passa pela Marta')).situacao).toBe('confirmado')
    await expect(decidirProposta(admin, nova.id, 'confirmar')).rejects.toThrow(/discorda/)
    const { reunioes, conflitos } = await reunioesParaODecidir({ global: true })
    expect(reunioes).toEqual([])
    expect(conflitos).toHaveLength(1)
    expect(conflitos[0]!.nova.fonte?.titulo).toBe('Revisão semanal')
    expect(conflitos[0]!.existente.fonte?.titulo).toBe('Alinhamento do portal')
    expect(conflitos[0]!.existente.situacao).toBe('confirmado')
    expect((await fatosDasReunioes(admin)).length).toBe(0)

    await expect(resolverConflito(leitorB, conflitos[0]!.relacaoId, 'nova')).rejects.toThrow()
    await resolverConflito(admin, conflitos[0]!.relacaoId, 'nova', '', AGORA)
    expect((await item('Preço sobe sem a Marta')).situacao).toBe('confirmado')
    expect((await item('Tudo passa pela Marta')).situacao).toBe('substituido')
    const substitui = await db.relacaoDeConhecimento.findFirstOrThrow({
      where: { tipo: 'substitui' },
    })
    expect([substitui.origemId, substitui.destinoId, substitui.estado]).toEqual([
      nova.id,
      antiga.id,
      'confirmada',
    ])
    expect((await reunioesParaODecidir({ global: true })).conflitos).toEqual([])
    await expect(resolverConflito(admin, conflitos[0]!.relacaoId, 'existente')).rejects.toThrow(
      /já foi resolvido/,
    )
  })

  test('AC22: vale a existente ou o texto do dono', async () => {
    await reuniao('Primeira', '2026-11-18', ['tudo pela Marta'])
    await extrair([{ tipo: 'regra', titulo: 'Tudo pela Marta', fragmentos: [0] }])
    const antiga = await item('Tudo pela Marta')
    await reuniao('Segunda', '2026-11-25', ['nada pela Marta'])
    await extrair([
      { tipo: 'regra', titulo: 'Nada pela Marta', fragmentos: [0], contradiz: [antiga.id] },
    ])
    const [c] = (await reunioesParaODecidir({ global: true })).conflitos
    // as duas eram propostas: vale a existente, que fica confirmada; a nova é rejeitada
    await resolverConflito(admin, c!.relacaoId, 'existente', '', AGORA)
    expect((await item('Tudo pela Marta')).situacao).toBe('confirmado')
    expect((await item('Nada pela Marta')).situacao).toBe('rejeitado')

    await reuniao('Terceira', '2026-11-29', ['preço direto'])
    await extrair([
      { tipo: 'regra', titulo: 'Preço direto', fragmentos: [0], contradiz: [antiga.id] },
    ])
    const [c2] = (await reunioesParaODecidir({ global: true })).conflitos
    await expect(resolverConflito(admin, c2!.relacaoId, 'propria', ' ')).rejects.toThrow()
    await resolverConflito(
      admin,
      c2!.relacaoId,
      'propria',
      'Preço sobe direto; o resto passa pela Marta.',
      AGORA,
    )
    const final = await db.itemDeConhecimento.findUniqueOrThrow({ where: { id: c2!.nova.itemId } })
    expect([final.situacao, final.resumo]).toEqual([
      'confirmado',
      'Preço sobe direto; o resto passa pela Marta.',
    ])
    expect((await item('Tudo pela Marta')).situacao).toBe('substituido')
  })

  test('AC22: a proposta que contradiz dois itens, quando vale, tira os dois de vigência', async () => {
    await reuniao('Primeira', '2026-11-10', ['tudo pela Marta', 'Marta aprova preço'])
    await extrair([
      { tipo: 'regra', titulo: 'Tudo pela Marta', fragmentos: [0] },
      { tipo: 'regra', titulo: 'Marta aprova preço', fragmentos: [1] },
    ])
    const x = await item('Tudo pela Marta')
    const y = await item('Marta aprova preço')
    await decidirProposta(admin, x.id, 'confirmar', '', AGORA)
    await decidirProposta(admin, y.id, 'confirmar', '', AGORA)
    await reuniao('Segunda', '2026-11-25', ['preço direto'])
    await extrair([
      { tipo: 'regra', titulo: 'Preço direto', fragmentos: [0], contradiz: [x.id, y.id] },
    ])
    const { conflitos } = await reunioesParaODecidir({ global: true })
    expect(conflitos).toHaveLength(2)
    await resolverConflito(admin, conflitos[0]!.relacaoId, 'nova', '', AGORA)
    expect((await item('Preço direto')).situacao).toBe('confirmado')
    expect((await item('Tudo pela Marta')).situacao).toBe('substituido')
    expect((await item('Marta aprova preço')).situacao).toBe('substituido')
    expect((await reunioesParaODecidir({ global: true })).conflitos).toEqual([])
    expect(
      await db.relacaoDeConhecimento.count({ where: { tipo: 'contradiz', estado: 'proposta' } }),
    ).toBe(0)
  })

  test('AC22: vale a existente fecha os outros conflitos da proposta rejeitada', async () => {
    await reuniao('Primeira', '2026-11-10', ['a', 'b'])
    await extrair([
      { tipo: 'regra', titulo: 'Regra A', fragmentos: [0] },
      { tipo: 'regra', titulo: 'Regra B', fragmentos: [1] },
    ])
    const a = await item('Regra A')
    const b = await item('Regra B')
    await reuniao('Segunda', '2026-11-25', ['c'])
    await extrair([{ tipo: 'regra', titulo: 'Regra C', fragmentos: [0], contradiz: [a.id, b.id] }])
    const { conflitos } = await reunioesParaODecidir({ global: true })
    const comA = conflitos.find((c) => c.existente.itemId === a.id)!
    await resolverConflito(admin, comA.relacaoId, 'existente', '', AGORA)
    expect((await item('Regra C')).situacao).toBe('rejeitado')
    expect((await item('Regra A')).situacao).toBe('confirmado')
    // B segue proposta, sem conflito: volta como proposta comum ao Decidir
    expect((await item('Regra B')).situacao).toBe('proposta')
    const depois = await reunioesParaODecidir({ global: true })
    expect(depois.conflitos).toEqual([])
    expect(depois.reunioes.flatMap((r) => r.propostas.map((p) => p.titulo))).toEqual(['Regra B'])
  })

  test('texto do dono vira também o título (até 200 caracteres)', async () => {
    await reuniao('Primeira', '2026-11-10', ['a'])
    await extrair([{ tipo: 'regra', titulo: 'Regra A', fragmentos: [0] }])
    const a = await item('Regra A')
    await reuniao('Segunda', '2026-11-25', ['c'])
    await extrair([{ tipo: 'regra', titulo: 'Regra C', fragmentos: [0], contradiz: [a.id] }])
    const [c] = (await reunioesParaODecidir({ global: true })).conflitos
    await resolverConflito(admin, c!.relacaoId, 'propria', 'Preço sobe direto.', AGORA)
    const final = await db.itemDeConhecimento.findUniqueOrThrow({ where: { id: c!.nova.itemId } })
    expect([final.titulo, final.resumo, final.situacao]).toEqual([
      'Preço sobe direto.',
      'Preço sobe direto.',
      'confirmado',
    ])
  })

  test('ouvir o trecho: só quem lê a fonte e enquanto o original existe', async () => {
    const r = await reuniao('Alinhamento', '2026-11-18', ['fala'])
    const o = await originalParaOuvir(admin, r.revisaoId)
    expect(o.mime).toBe('audio/ogg')
    await expect(originalParaOuvir(leitorB, r.revisaoId)).rejects.toThrow()
    await db.revisaoDaFonte.update({ where: { id: r.revisaoId }, data: { caminho: null } })
    await expect(originalParaOuvir(admin, r.revisaoId)).rejects.toThrow(/não está mais/)
  })
})
