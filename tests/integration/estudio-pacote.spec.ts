import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { POST } from '@/app/api/estudio/ideias/[id]/pacote/route'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { pacotesDaIdeia, reunioesDaIdeia } from '@/modules/estudio/reunioes-da-ideia'
import { lerZip } from '@/modules/estudio/pacote'
import { obterConversa } from '@/modules/estudio/queries'
import { anexarPacote, removerPacote } from '@/modules/estudio/pacote-service'
import { criarIdeia } from '@/modules/estudio/service'
import { limparBanco } from './banco-de-teste'

const sessao = vi.hoisted(() => ({ atual: null as { sujeito: Sujeito } | null }))
vi.mock('@/lib/auth/sessao', () => ({ obterSessao: async () => sessao.atual }))
vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-12-05T15:00:00.000Z')
const anterior = process.env.FLOW_ARQUIVOS_DIR
const enc = new TextEncoder()
let dir: string
let admin: Sujeito
let ideiaId: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-estudio-pacote-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-estudio-pacote@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  sessao.atual = { sujeito: admin }
  ideiaId = (
    await criarIdeia(
      admin,
      { origem: 'ideia', texto: 'Agenda online', clienteId: null, projetoId: null },
      AGORA,
    )
  ).ideiaId
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

const PDF = enc.encode('%PDF-1.4 falso')
const zipDeTres = () =>
  zipSync({
    '00-INDEX.md': enc.encode('# Índice\nO pacote do CAIS.'),
    '11-MILESTONES/M2.md': enc.encode('# M2\nA recepção confirma cada horário.'),
    '11-MILESTONES/dados.txt': enc.encode('um texto simples do pacote'),
  })

function leitura(zip: Uint8Array) {
  const r = lerZip(zip)
  if (!r.ok) throw new Error('zip de teste inválido')
  return r
}

/** O corpo multipart serializado, com `content-length` (como o navegador manda). */
async function requisicao(
  id: string,
  form: FormData | null,
  origem = 'http://flow.local',
  corpo?: { bytes: Uint8Array; tipo: string; semTamanho?: boolean },
) {
  const serializado = form ? new Response(form) : null
  const bytes = corpo?.bytes ?? new Uint8Array(await serializado!.arrayBuffer())
  const tipo = corpo?.tipo ?? serializado!.headers.get('content-type')!
  return POST(
    new Request(`http://flow.local/api/estudio/ideias/${id}/pacote`, {
      method: 'POST',
      headers: {
        origin: origem,
        host: 'flow.local',
        'content-type': tipo,
        ...(corpo?.semTamanho ? {} : { 'content-length': String(bytes.length) }),
      },
      body: bytes as BlobPart,
    }),
    { params: Promise.resolve({ id }) },
  )
}

describe('anexarPacote', () => {
  test('zip com 3 md cria 1 pacote, 3 fontes com caminho e fragmentos, e 1 mensagem do dono', async () => {
    const r = await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'CAIS-V2', leitura: leitura(zipDeTres()) },
      AGORA,
    )
    expect(r).toMatchObject({ fontes: 3, naoEntraram: [] })
    expect(await db.pacoteDaIdeia.count()).toBe(1)
    const fontes = await db.fonteDeConhecimento.findMany({
      where: { pacoteId: r.pacoteId },
      orderBy: { caminho: 'asc' },
    })
    expect(fontes.map((f) => [f.caminho, f.ideiaId, f.estado])).toEqual([
      ['00-INDEX.md', ideiaId, 'disponivel'],
      ['11-MILESTONES/M2.md', ideiaId, 'disponivel'],
      ['11-MILESTONES/dados.txt', ideiaId, 'disponivel'],
    ])
    expect(
      await db.fragmento.count({ where: { revisao: { fonte: { pacoteId: r.pacoteId } } } }),
    ).toBe(3)
    expect(await db.tarefaDeConhecimento.count()).toBe(0)
    const mensagens = await db.mensagemDaIdeia.findMany({
      where: { ideiaId, pacoteId: { not: null } },
    })
    expect(mensagens.map((m) => [m.texto, m.pacoteId])).toEqual([
      ['Anexei o pacote CAIS-V2 (3 arquivos).', r.pacoteId],
    ])
  })

  test('pdf do pacote fica aguardando o K2: fonte criada, sem fragmentos', async () => {
    const r = await anexarPacote(
      admin,
      ideiaId,
      {
        titulo: 'misto',
        leitura: leitura(zipSync({ 'a.md': enc.encode('# a'), 'contrato.pdf': PDF })),
      },
      AGORA,
    )
    const pdf = await db.fonteDeConhecimento.findFirstOrThrow({
      where: { pacoteId: r.pacoteId, caminho: 'contrato.pdf' },
    })
    expect(pdf).toMatchObject({ tipo: 'pdf', estado: 'aguardando_processamento' })
    expect(await db.fragmento.count({ where: { revisao: { fonteId: pdf.id } } })).toBe(0)
    expect(await db.tarefaDeConhecimento.count({ where: { revisao: { fonteId: pdf.id } } })).toBe(0)
  })

  test('mesmo zip enviado de novo substitui o anterior; arquivos soltos somam', async () => {
    const zip = zipDeTres()
    const a = await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'CAIS-V2', substitui: true, leitura: leitura(zip) },
      AGORA,
    )
    const b = await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'CAIS-V2', substitui: true, leitura: leitura(zip) },
      AGORA,
    )
    expect(a.pacoteId).not.toBe(b.pacoteId)
    expect(await db.pacoteDaIdeia.findMany({ select: { id: true, estado: true } })).toEqual(
      expect.arrayContaining([
        { id: a.pacoteId, estado: 'removido' },
        { id: b.pacoteId, estado: 'ativo' },
      ]),
    )
    expect(
      await db.fonteDeConhecimento.count({ where: { ideiaId, estado: { not: 'removida' } } }),
    ).toBe(3)
    const aviso = await db.mensagemDaIdeia.findFirstOrThrow({ where: { pacoteId: b.pacoteId } })
    expect(aviso.texto).toContain('no lugar do anterior')

    // arquivos soltos (sem `substitui`) somam; um zip chamado "3 arquivos" não tira os soltos de mesmo título,
    // só o zip anterior de mesmo nome
    await anexarPacote(admin, ideiaId, { titulo: '3 arquivos', leitura: leitura(zip) }, AGORA)
    await anexarPacote(admin, ideiaId, { titulo: '3 arquivos', leitura: leitura(zip) }, AGORA)
    expect(await db.pacoteDaIdeia.count({ where: { estado: 'ativo' } })).toBe(3)
    await anexarPacote(
      admin,
      ideiaId,
      { titulo: '3 arquivos', substitui: true, leitura: leitura(zip) },
      AGORA,
    )
    expect(await db.pacoteDaIdeia.count({ where: { estado: 'ativo' } })).toBe(4)
    await anexarPacote(
      admin,
      ideiaId,
      { titulo: '3 arquivos', substitui: true, leitura: leitura(zip) },
      AGORA,
    )
    expect(
      await db.pacoteDaIdeia.groupBy({
        by: ['origem'],
        where: { estado: 'ativo', titulo: '3 arquivos' },
        _count: true,
        orderBy: { origem: 'asc' },
      }),
    ).toEqual([
      { origem: 'arquivos', _count: 2 },
      { origem: 'zip', _count: 1 },
    ])
  })

  test('reenvio com conteúdo diferente: só o novo fica ativo e é o que se lê', async () => {
    const v1 = zipSync({ 'cais/regras.md': enc.encode('# Regras\nversão 1') })
    const v2 = zipSync({ 'cais/regras.md': enc.encode('# Regras\nversão 2') })
    await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'CAIS-V2', substitui: true, leitura: leitura(v1) },
      AGORA,
    )
    const novo = await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'CAIS-V2', substitui: true, leitura: leitura(v2) },
      AGORA,
    )
    const ativas = await db.fonteDeConhecimento.findMany({
      where: { ideiaId, estado: { not: 'removida' } },
      select: {
        pacoteId: true,
        revisoes: { select: { fragmentos: { select: { texto: true } } } },
      },
    })
    expect(ativas).toHaveLength(1)
    expect(ativas[0]!.pacoteId).toBe(novo.pacoteId)
    expect(ativas[0]!.revisoes[0]!.fragmentos.map((f) => f.texto).join('')).toContain('versão 2')
  })

  test('fonte que ficou ativa num pacote substituído sai no envio seguinte', async () => {
    const zip = zipDeTres()
    const velho = await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'CAIS-V2', substitui: true, leitura: leitura(zip) },
      AGORA,
    )
    // simula a limpeza que falhou: o pacote saiu, as fontes ficaram
    await db.pacoteDaIdeia.update({ where: { id: velho.pacoteId }, data: { estado: 'removido' } })
    await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'OUTRO', substitui: true, leitura: leitura(zip) },
      AGORA,
    )
    expect(
      await db.fonteDeConhecimento.count({
        where: { pacoteId: velho.pacoteId, estado: { not: 'removida' } },
      }),
    ).toBe(0)
  })

  test('dois envios simultâneos do mesmo zip: fica exatamente um pacote ativo, inteiro', async () => {
    const zip = zipDeTres()
    const envios = await Promise.allSettled([
      anexarPacote(
        admin,
        ideiaId,
        { titulo: 'CAIS-V2', substitui: true, leitura: leitura(zip) },
        AGORA,
      ),
      anexarPacote(
        admin,
        ideiaId,
        { titulo: 'CAIS-V2', substitui: true, leitura: leitura(zip) },
        AGORA,
      ),
    ])
    expect(envios.every((e) => e.status === 'fulfilled')).toBe(true)
    const ativos = await db.pacoteDaIdeia.findMany({ where: { ideiaId, estado: 'ativo' } })
    expect(ativos).toHaveLength(1)
    const fontes = await db.fonteDeConhecimento.findMany({
      where: { ideiaId, estado: { not: 'removida' } },
      select: { pacoteId: true },
    })
    expect(fontes).toHaveLength(3)
    expect(fontes.every((f) => f.pacoteId === ativos[0]!.id)).toBe(true)
  })

  test('sem permissão de editar a ideia → recusado, nada criado', async () => {
    const leitor: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: null }],
    }
    await expect(
      anexarPacote(leitor, ideiaId, { titulo: 'x', leitura: leitura(zipDeTres()) }, AGORA),
    ).rejects.toBeInstanceOf(ErroDeAutorizacao)
    expect(await db.pacoteDaIdeia.count()).toBe(0)
  })

  test('removerPacote marca as fontes removidas e a ideia não as lê mais', async () => {
    const r = await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'CAIS-V2', leitura: leitura(zipDeTres()) },
      AGORA,
    )
    await db.$transaction(async (tx) => {
      // as fontes do pacote saem das vagas de reuniões; o índice do pacote as cobre
      expect(await reunioesDaIdeia(tx, ideiaId)).toEqual({ reunioes: [], deFora: [] })
      expect((await pacotesDaIdeia(tx, ideiaId)).pacotes[0]?.indice).toHaveLength(3)
    })
    await removerPacote(admin, r.pacoteId, AGORA)
    expect(
      (await db.fonteDeConhecimento.findMany({ where: { pacoteId: r.pacoteId } })).map(
        (f) => f.estado,
      ),
    ).toEqual(['removida', 'removida', 'removida'])
    expect((await db.pacoteDaIdeia.findUniqueOrThrow({ where: { id: r.pacoteId } })).estado).toBe(
      'removido',
    )
    await db.$transaction(async (tx) => {
      expect(await pacotesDaIdeia(tx, ideiaId)).toEqual({ pacotes: [], agrupado: false })
    })
  })
})

describe('POST /api/estudio/ideias/[id]/pacote', () => {
  const formComZip = (nome: string, tipo: string, zip: Uint8Array) => {
    const f = new FormData()
    f.append('arquivos', new File([zip as BlobPart], nome, { type: tipo }))
    return f
  }

  test('zip válido: 201 com pacoteId, fontes e o que não entrou', async () => {
    const zip = zipSync({ 'a.md': enc.encode('# a'), 'foto.png': enc.encode('x') })
    const res = await requisicao(ideiaId, formComZip('CAIS-V2.zip', 'application/zip', zip))
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({
      fontes: 1,
      naoEntraram: [{ caminho: 'foto.png', motivo: 'tipo_nao_aceito' }],
    })
    expect((await db.pacoteDaIdeia.findFirstOrThrow()).titulo).toBe('CAIS-V2')
  })

  test('vários arquivos soltos: título "N arquivos"', async () => {
    const f = new FormData()
    f.append('arquivos', new File(['# a'], 'docs/a.md', { type: 'text/markdown' }))
    f.append('arquivos', new File(['b'], 'b.txt', { type: 'text/plain' }))
    const res = await requisicao(ideiaId, f)
    expect(res.status).toBe(201)
    expect((await db.pacoteDaIdeia.findFirstOrThrow()).titulo).toBe('2 arquivos')
  })

  test('pela rota, zip reenviado substitui e arquivos soltos somam, mesmo com o mesmo título', async () => {
    const zip = zipSync({ 'a.md': enc.encode('# a'), 'b.md': enc.encode('# b') })
    await requisicao(ideiaId, formComZip('2 arquivos.zip', 'application/zip', zip))
    await requisicao(ideiaId, formComZip('2 arquivos.zip', 'application/zip', zip))
    expect(await db.pacoteDaIdeia.count({ where: { estado: 'ativo' } })).toBe(1)
    for (let i = 0; i < 2; i++) {
      const f = new FormData()
      f.append('arquivos', new File(['# a'], 'a.md', { type: 'text/markdown' }))
      f.append('arquivos', new File(['b'], 'b.txt', { type: 'text/plain' }))
      expect((await requisicao(ideiaId, f)).status).toBe(201)
    }
    expect(await db.pacoteDaIdeia.count({ where: { estado: 'ativo' } })).toBe(3)
  })

  test('zip com tipo errado: 415; zip corrompido: 422 zip_invalido', async () => {
    const errado = await requisicao(ideiaId, formComZip('a.zip', 'image/png', zipDeTres()))
    expect(errado.status).toBe(415)
    const ruim = await requisicao(
      ideiaId,
      formComZip('a.zip', 'application/zip', enc.encode('não é zip')),
    )
    expect(ruim.status).toBe(422)
    expect(await ruim.json()).toEqual({ motivo: 'zip_invalido' })
  })

  test('tudo recusado: 422 vazio com a lista e nada criado', async () => {
    const zip = zipSync({ 'foto.png': enc.encode('x') })
    const res = await requisicao(ideiaId, formComZip('a.zip', 'application/zip', zip))
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      motivo: 'vazio',
      naoEntraram: [{ caminho: 'foto.png', motivo: 'tipo_nao_aceito' }],
    })
    expect(await db.pacoteDaIdeia.count()).toBe(0)
  })

  test('sem configuracoes.gerenciar: 403 antes de ler o corpo (I3)', async () => {
    sessao.atual = {
      sujeito: { usuarioId: admin.usuarioId, papeis: [{ papel: 'LEITOR', clienteId: null }] },
    }
    // corpo que não é multipart de verdade: se fosse lido antes, seria 400
    const lixo = { bytes: enc.encode('não é multipart'), tipo: 'multipart/form-data; boundary=x' }
    const res = await requisicao(ideiaId, null, undefined, lixo)
    expect(res.status).toBe(403)
    expect(await db.pacoteDaIdeia.count()).toBe(0)
  })

  test('ideia fora do escopo do leitor (ou inexistente): 404 antes de ler o corpo', async () => {
    const lixo = { bytes: enc.encode('não é multipart'), tipo: 'multipart/form-data; boundary=x' }
    const outra = '00000000-0000-4000-8000-000000000000'
    expect((await requisicao(outra, null, undefined, lixo)).status).toBe(404)
    // com acesso, o mesmo corpo chega à leitura e falha lá
    expect((await requisicao(ideiaId, null, undefined, lixo)).status).toBe(400)
  })

  test('sem content-length: 411, nada lido (I3)', async () => {
    const serializado = new Response(formComZip('a.zip', 'application/zip', zipDeTres()))
    const res = await requisicao(ideiaId, null, undefined, {
      bytes: new Uint8Array(await serializado.arrayBuffer()),
      tipo: serializado.headers.get('content-type')!,
      semTamanho: true,
    })
    expect(res.status).toBe(411)
    expect(await db.pacoteDaIdeia.count()).toBe(0)
  })

  test('sem sessão 401, outra origem 403', async () => {
    const f = formComZip('a.zip', 'application/zip', zipDeTres())
    expect((await requisicao(ideiaId, f, 'http://outro.site')).status).toBe(403)
    sessao.atual = null
    expect(
      (await requisicao(ideiaId, formComZip('a.zip', 'application/zip', zipDeTres()))).status,
    ).toBe(401)
  })
})

describe('pacote na conversa', () => {
  test('a mensagem do pacote traz o título, os caminhos e o que não entrou', async () => {
    const zip = zipSync({
      'b.md': enc.encode('# b'),
      'a/a.md': enc.encode('# a'),
      'logo.png': enc.encode('x'),
    })
    const r = await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'CAIS-V2', leitura: leitura(zip) },
      AGORA,
    )
    const tela = await obterConversa(admin, ideiaId, AGORA)
    const m = tela!.mensagens.find((x) => x.pacote)
    expect(m?.pacote).toEqual({
      titulo: 'CAIS-V2',
      total: 2,
      caminhos: ['a/a.md', 'b.md'],
      naoEntraram: [{ caminho: 'logo.png', motivo: 'tipo_nao_aceito' }],
    })
    expect(r.fontes).toBe(2)
  })
})

describe('texto do aviso', () => {
  test('um arquivo só diz "(1 arquivo)"', async () => {
    const r = await anexarPacote(
      admin,
      ideiaId,
      { titulo: 'um', leitura: leitura(zipSync({ 'a.md': enc.encode('# a') })) },
      AGORA,
    )
    const m = await db.mensagemDaIdeia.findFirstOrThrow({ where: { pacoteId: r.pacoteId } })
    expect(m.texto).toBe('Anexei o pacote um (1 arquivo).')
  })
})
