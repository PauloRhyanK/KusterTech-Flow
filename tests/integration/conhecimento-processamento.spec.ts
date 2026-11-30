import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import type { ResultadoDoWorker } from '@/modules/conhecimento/extracao'
import { adicionarFonte } from '@/modules/conhecimento/fontes'
import {
  pegarTarefaDeConhecimento,
  receberResultadoDeConhecimento,
  reprocessarFonte,
} from '@/modules/conhecimento/processamento'
import {
  entregarOriginalAoWorker,
  pegarTarefaDoWorker,
  receberResultadoDoWorker,
} from '@/modules/conhecimento/recepcao-do-worker'
import { criarWorker } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-01T12:00:00.000Z')
const depois = (ms: number) => new Date(AGORA.getTime() + ms)
const anterior = process.env.FLOW_ARQUIVOS_DIR
let dir: string
let admin: Sujeito
let projetoA: string

const stream = (texto: string) => new Blob([texto]).stream()

async function enviarAudio(titulo = 'Reunião fictícia de cobrança') {
  return adicionarFonte(
    admin,
    {
      titulo,
      tipo: 'audio',
      projetoId: projetoA,
      classificacao: 'confidencial',
      consentimento: 'participantes avisados (teste)',
      arquivo: { nome: 'r.ogg', mime: 'audio/ogg', stream: stream('bytes de áudio falso') },
    },
    AGORA,
  )
}

const transcricao = (tentativa: number) => ({
  tentativa,
  fragmentos: [
    { ordem: 0, inicioSeg: 0, fimSeg: 62, texto: 'Ficou decidido que a cobrança vence no dia 10.' },
    {
      ordem: 1,
      inicioSeg: 62,
      fimSeg: 130,
      texto: 'Regra: todo boleto tem multa de dois por cento.',
    },
  ],
})

type ItemExtraido = Extract<ResultadoDoWorker, { itens: unknown }>['itens'][number]

const extracao = (tentativa: number, itens?: ItemExtraido[]) => ({
  tentativa,
  modelo: 'sonnet',
  custoUsd: 0.12,
  itens: itens ?? [
    {
      tipo: 'decisao',
      dimensao: 'negocio',
      titulo: 'Vencimento no dia 10',
      resumo: 'A cobrança vence no dia 10.',
      fragmentos: [0],
    },
    {
      tipo: 'regra',
      dimensao: 'negocio',
      titulo: 'Multa de 2% no boleto',
      resumo: 'Todo boleto tem multa de 2%.',
      fragmentos: [1, 7],
    },
  ],
})

async function transcrever() {
  const t = await pegarTarefaDeConhecimento(['transcrever'], AGORA)
  expect(t).not.toBeNull()
  expect(await receberResultadoDeConhecimento(t!.id, transcricao(t!.tentativa), AGORA)).toBe(
    'aplicado',
  )
  return t!
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-conhecimento-k2-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-k2@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const cliente = (
    await db.cliente.create({ data: { nome: 'Cliente A', nomeNormalizado: 'cliente a' } })
  ).id
  projetoA = (
    await db.projeto.create({
      data: {
        nome: 'Portal A',
        nomeNormalizado: 'portal a',
        clientes: { create: { clienteId: cliente } },
      },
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

describe('fila do processamento (K2)', () => {
  test('áudio novo abre a transcrição e guarda o original por 90 dias; texto abre a extração', async () => {
    const r = await enviarAudio()
    const fonte = await db.fonteDeConhecimento.findUniqueOrThrow({ where: { id: r.fonteId } })
    expect(fonte.retencaoAte).toEqual(depois(90 * 86_400_000))
    expect(
      await db.tarefaDeConhecimento.findMany({ select: { tipo: true, estado: true } }),
    ).toEqual([{ tipo: 'transcrever', estado: 'aberta' }])
    // mesmo conteúdo de novo: nada novo
    expect((await enviarAudio()).nova).toBe(false)
    expect(await db.tarefaDeConhecimento.count()).toBe(1)

    await adicionarFonte(
      admin,
      {
        titulo: 'Ata fictícia',
        tipo: 'texto',
        projetoId: projetoA,
        classificacao: 'interna',
        texto: 'Ata.',
      },
      AGORA,
    )
    expect(await db.tarefaDeConhecimento.count({ where: { tipo: 'extrair' } })).toBe(1)
  })

  test('transcrição grava fragmentos com início e fim, deixa a fonte disponível e abre a extração', async () => {
    const r = await enviarAudio()
    const t = await pegarTarefaDeConhecimento(['transcrever', 'extrair'], AGORA)
    expect(t).toMatchObject({
      tipo: 'transcrever',
      tentativa: 1,
      original: { mime: 'audio/ogg' },
      fonte: { titulo: 'Reunião fictícia de cobrança', tipo: 'audio' },
    })
    expect(await receberResultadoDeConhecimento(t!.id, transcricao(1), AGORA)).toBe('aplicado')
    const frags = await db.fragmento.findMany({
      where: { revisaoId: r.revisaoId },
      orderBy: { ordem: 'asc' },
      select: { ordem: true, inicioSeg: true, fimSeg: true },
    })
    expect(frags).toEqual([
      { ordem: 0, inicioSeg: 0, fimSeg: 62 },
      { ordem: 1, inicioSeg: 62, fimSeg: 130 },
    ])
    expect(
      (await db.fonteDeConhecimento.findUniqueOrThrow({ where: { id: r.fonteId } })).estado,
    ).toBe('disponivel')
    // repetido (o worker reenviou) e tentativa antiga não gravam de novo
    expect(await receberResultadoDeConhecimento(t!.id, transcricao(1), AGORA)).toBe('repetido')
    expect(await receberResultadoDeConhecimento(t!.id, transcricao(9), AGORA)).toBe('obsoleto')
    const extrair = await pegarTarefaDeConhecimento(['extrair'], AGORA)
    expect(extrair).toMatchObject({ tipo: 'extrair', tentativa: 1 })
    expect(extrair!.fragmentos).toEqual([
      expect.objectContaining({ ordem: 0, inicioSeg: 0, fimSeg: 62 }),
      expect.objectContaining({ ordem: 1, inicioSeg: 62, fimSeg: 130 }),
    ])
  })

  test('só pega o tipo pedido; tarefa presa volta depois do prazo e falha na terceira tentativa', async () => {
    await enviarAudio()
    expect(await pegarTarefaDeConhecimento(['extrair'], AGORA)).toBeNull()
    const t1 = await pegarTarefaDeConhecimento(['transcrever'], AGORA)
    expect(await pegarTarefaDeConhecimento(['transcrever'], depois(60_000))).toBeNull()
    const t2 = await pegarTarefaDeConhecimento(['transcrever'], depois(9 * 3_600_000))
    expect(t2).toMatchObject({ id: t1!.id, tentativa: 2 })
    // a primeira pega chegou atrasada: obsoleta
    expect(
      await receberResultadoDeConhecimento(t1!.id, transcricao(1), depois(9 * 3_600_000)),
    ).toBe('obsoleto')
    const t3 = await pegarTarefaDeConhecimento(['transcrever'], depois(18 * 3_600_000))
    expect(t3).toMatchObject({ tentativa: 3 })
    expect(await pegarTarefaDeConhecimento(['transcrever'], depois(27 * 3_600_000))).toBeNull()
    expect(
      await db.tarefaDeConhecimento.findUniqueOrThrow({ where: { id: t1!.id } }),
    ).toMatchObject({ estado: 'falhou', motivo: expect.stringContaining('tentativas') })
  })

  test('falha devolve a tarefa à fila com o motivo', async () => {
    await enviarAudio()
    const t = await pegarTarefaDeConhecimento(['transcrever'], AGORA)
    expect(
      await receberResultadoDeConhecimento(t!.id, { tentativa: 1, falha: 'sem memória' }, AGORA),
    ).toBe('aplicado')
    expect(await db.tarefaDeConhecimento.findUniqueOrThrow({ where: { id: t!.id } })).toMatchObject(
      { estado: 'aberta', motivo: 'sem memória' },
    )
    expect(await pegarTarefaDeConhecimento(['transcrever'], AGORA)).toMatchObject({ tentativa: 2 })
  })

  test('extração cria propostas com o trecho; fragmento inexistente é ignorado', async () => {
    const r = await enviarAudio()
    await transcrever()
    const e = await pegarTarefaDeConhecimento(['extrair'], AGORA)
    expect(await receberResultadoDeConhecimento(e!.id, extracao(1), AGORA)).toBe('aplicado')
    const itens = await db.itemDeConhecimento.findMany({
      orderBy: { titulo: 'asc' },
      include: { evidencias: { include: { fragmento: { select: { ordem: true } } } } },
    })
    expect(itens.map((i) => [i.titulo, i.tipo, i.situacao, i.sensibilidade, i.projetoId])).toEqual([
      ['Multa de 2% no boleto', 'regra', 'proposta', 'confidencial', projetoA],
      ['Vencimento no dia 10', 'decisao', 'proposta', 'confidencial', projetoA],
    ])
    expect(itens[0]!.evidencias.map((v) => [v.revisaoId, v.fragmento?.ordem])).toEqual([
      [r.revisaoId, 1],
    ])
    expect(await db.demanda.count()).toBe(0)
  })

  test('AC21: reprocessar não duplica, item curado fica e proposta que não volta sai', async () => {
    const r = await enviarAudio()
    await transcrever()
    const e1 = await pegarTarefaDeConhecimento(['extrair'], AGORA)
    await receberResultadoDeConhecimento(e1!.id, extracao(1), AGORA)
    const regra = await db.itemDeConhecimento.findFirstOrThrow({ where: { tipo: 'regra' } })
    await db.itemDeConhecimento.update({
      where: { id: regra.id },
      data: { situacao: 'confirmado', resumo: 'Texto curado.' },
    })

    await reprocessarFonte(admin, r.fonteId, 'extrair')
    const e2 = await pegarTarefaDeConhecimento(['extrair'], AGORA)
    // o contador não volta a zero: o resultado da pega antiga continua obsoleto
    expect(e2).toMatchObject({ id: e1!.id, tentativa: 2 })
    expect(await receberResultadoDeConhecimento(e1!.id, extracao(1), AGORA)).toBe('obsoleto')
    expect(
      await receberResultadoDeConhecimento(
        e2!.id,
        extracao(2, [
          {
            tipo: 'regra',
            dimensao: 'negocio',
            titulo: 'multa de 2%  no BOLETO',
            resumo: 'outro texto',
            fragmentos: [1],
          },
          {
            tipo: 'requisito',
            dimensao: 'produto',
            titulo: 'Aviso por e-mail',
            resumo: 'Avisar antes do vencimento.',
            fragmentos: [0],
          },
        ]),
        AGORA,
      ),
    ).toBe('aplicado')
    const itens = await db.itemDeConhecimento.findMany({
      orderBy: { titulo: 'asc' },
      select: { titulo: true, situacao: true, resumo: true },
    })
    expect(itens).toEqual([
      { titulo: 'Aviso por e-mail', situacao: 'proposta', resumo: 'Avisar antes do vencimento.' },
      { titulo: 'Multa de 2% no boleto', situacao: 'confirmado', resumo: 'Texto curado.' },
    ])
  })

  test('reprocessar a transcrição reabre as duas etapas e não duplica fragmentos', async () => {
    const r = await enviarAudio()
    await transcrever()
    await reprocessarFonte(admin, r.fonteId, 'transcrever')
    const t = await pegarTarefaDeConhecimento(['transcrever'], AGORA)
    expect(t!.tentativa).toBe(2)
    // reprocessar dá 3 tentativas novas
    await receberResultadoDeConhecimento(t!.id, { tentativa: 2, falha: 'x' }, AGORA)
    await receberResultadoDeConhecimento(
      (await pegarTarefaDeConhecimento(['transcrever'], AGORA))!.id,
      { tentativa: 3, falha: 'x' },
      AGORA,
    )
    expect(await receberResultadoDeConhecimento(t!.id, transcricao(4), AGORA)).toBe('obsoleto')
    await transcrever()
    expect(await db.fragmento.count({ where: { revisaoId: r.revisaoId } })).toBe(2)
    expect(await db.tarefaDeConhecimento.count({ where: { estado: 'aberta' } })).toBe(1)
  })
})

describe('rotas do worker', () => {
  const entrada = (authorization: string | null, corpo: object) => {
    const bruto = JSON.stringify(corpo)
    return {
      authorization,
      contentType: 'application/json',
      contentLength: String(Buffer.byteLength(bruto)),
      corpo: async () => bruto,
    }
  }

  test('sem token: 401; com token: pega, baixa o original e devolve', async () => {
    await enviarAudio()
    const { token } = await criarWorker(admin, 'oficina-k2')
    const auth = `Bearer ${token}`
    expect(
      (await pegarTarefaDoWorker(entrada(null, { tipos: ['transcrever'] }), AGORA)).status,
    ).toBe(401)
    const pega = await pegarTarefaDoWorker(entrada(auth, { tipos: ['transcrever'] }), AGORA)
    expect(pega.status).toBe(200)
    const tarefa = (pega.corpo as { tarefa: { id: string } }).tarefa
    expect((await entregarOriginalAoWorker(null, tarefa.id)).status).toBe(401)
    const original = await entregarOriginalAoWorker(auth, tarefa.id)
    expect(original.status).toBe(200)
    expect('mime' in original && original.mime).toBe('audio/ogg')
    expect(
      (await receberResultadoDoWorker(tarefa.id, entrada(auth, transcricao(1)), AGORA)).corpo,
    ).toEqual({ resultado: 'aplicado' })
    expect(
      (await receberResultadoDoWorker(tarefa.id, entrada(auth, { tentativa: 1, x: 1 }), AGORA))
        .status,
    ).toBe(422)
    expect(
      (await receberResultadoDoWorker(tarefa.id, entrada(auth, transcricao(5)), AGORA)).status,
    ).toBe(409)
  })

  test('pedido aceita transcrever_curto (até 3 tipos); reunião de projeto não é curta', async () => {
    await enviarAudio()
    const { token } = await criarWorker(admin, 'oficina-k2-curto')
    const auth = `Bearer ${token}`
    const curto = await pegarTarefaDoWorker(
      entrada(auth, { tipos: ['transcrever_curto', 'extrair'] }),
      AGORA,
    )
    expect(curto).toEqual({ status: 200, corpo: { tarefa: null } })
    const todos = await pegarTarefaDoWorker(
      entrada(auth, { tipos: ['transcrever', 'transcrever_curto', 'extrair'] }),
      AGORA,
    )
    expect((todos.corpo as { tarefa: { tipo: string } }).tarefa.tipo).toBe('transcrever')
    expect((await pegarTarefaDoWorker(entrada(auth, { tipos: ['outro'] }), AGORA)).status).toBe(422)
  })
})
