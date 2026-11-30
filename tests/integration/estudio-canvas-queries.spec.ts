import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { obterCanvas } from '@/modules/estudio/canvas-queries'
import { abrirCanvas, criarTelaNoCanvas } from '@/modules/estudio/canvas-service'
import { obterConversa } from '@/modules/estudio/queries'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const anterior = process.env.DOOP_URL_PUBLICA

let admin: Sujeito
let clinica: string
let loja: string

beforeEach(async () => {
  delete process.env.DOOP_URL_PUBLICA
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-canvas-q@local.test', nome: 'Dono Exemplo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  loja = (
    await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
  ).id
})

afterEach(() => {
  if (anterior === undefined) delete process.env.DOOP_URL_PUBLICA
  else process.env.DOOP_URL_PUBLICA = anterior
})

afterAll(async () => {
  await db.$disconnect()
})

async function novaIdeia() {
  return db.ideia.create({
    data: {
      titulo: 'Agenda online',
      origem: 'ideia',
      estado: 'explorando',
      clienteId: clinica,
      escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
      ferramentas: {},
    },
  })
}

const tela = (canvasId: string, nome: string, trilha: string) =>
  db.$transaction((tx) =>
    criarTelaNoCanvas(tx, canvasId, {
      nome,
      trilha,
      formato: 'celular',
      html: `<main>${nome}</main>`,
      autor: 'conversa',
      resumo: 'Primeira proposta',
    }),
  )

async function aprovar(versaoId: string) {
  await db.versaoDaTela.update({
    where: { id: versaoId },
    data: { estado: 'aprovada', aprovadaEm: AGORA },
  })
}

/** O canvas do protótipo: 4 telas, 3 aprovadas e a 2 com a v2 em revisão. */
async function canvasDoPrototipo() {
  const ideia = await novaIdeia()
  const { canvasId } = await abrirCanvas(admin, ideia.id, AGORA)
  const t1 = await tela(canvasId, 'Escolher horário', 'Paciente')
  const t2 = await tela(canvasId, 'Seus dados', 'Paciente')
  const t3 = await tela(canvasId, 'Pronto', 'Paciente')
  const t4 = await tela(canvasId, 'Painel do dia', 'Recepção')
  for (const t of [t1, t2, t3, t4]) await aprovar(t.versaoId)
  await db.versaoDaTela.create({
    data: { telaId: t2.telaId, numero: 2, html: '<main>v2</main>', autor: 'parceiro' },
  })
  return { ideia, canvasId, t1, t2, t3, t4 }
}

describe('obterCanvas (E7b)', () => {
  test('leitor sem acesso à ideia recebe null', async () => {
    const { ideia } = await canvasDoPrototipo()
    const deFora: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: loja }],
    }
    expect(await obterCanvas(deFora, ideia.id)).toBeNull()
    expect(await obterCanvas(admin, '00000000-0000-4000-8000-000000000000')).toBeNull()
  })

  test('ideia sem canvas → canvas null', async () => {
    const ideia = await novaIdeia()
    const lido = await obterCanvas(admin, ideia.id)
    expect(lido).toMatchObject({
      ideia: { id: ideia.id, titulo: 'Agenda online', aprovacaoVisual: 'cada_tela' },
      canvas: null,
      doop: null,
      mapa: [],
      telas: [],
    })
  })

  test('doop.url só com DOOP_URL_PUBLICA e externoId', async () => {
    const { ideia, canvasId } = await canvasDoPrototipo()
    expect((await obterCanvas(admin, ideia.id))!.doop).toBeNull()
    process.env.DOOP_URL_PUBLICA = 'https://oficina.exemplo.invalid:8445/'
    expect((await obterCanvas(admin, ideia.id))!.doop).toBeNull()
    await db.canvas.update({
      where: { id: canvasId },
      data: { externoId: 'cnv_exemplo', editor: 'doop' },
    })
    const lido = await obterCanvas(admin, ideia.id)
    expect(lido!.doop).toEqual({ url: 'https://oficina.exemplo.invalid:8445/c/cnv_exemplo' })
    expect(lido!.canvas!.editor).toBe('doop')
  })

  test('mapa agrupa por trilha e numera; versões da mais nova para a mais antiga', async () => {
    const { ideia, t2 } = await canvasDoPrototipo()
    await db.telaDoCanvas.update({ where: { id: t2.telaId }, data: { externoId: 'frm_2' } })
    const lido = (await obterCanvas(admin, ideia.id))!
    expect(lido.canvas).toMatchObject({ titulo: 'Agenda online', identidade: 'Clínica Exemplo' })
    expect(lido.mapa.map((g) => [g.trilha, g.telas.map((t) => `${t.n} ${t.nome}`)])).toEqual([
      ['Paciente', ['1 Escolher horário', '2 Seus dados', '3 Pronto']],
      ['Recepção', ['4 Painel do dia']],
    ])
    const seusDados = lido.telas.find((t) => t.id === t2.telaId)!
    expect(seusDados).toMatchObject({
      n: 2,
      trilha: 'Paciente',
      largura: 390,
      altura: 844,
      frameId: 'frm_2',
      removida: false,
      situacao: { bola: 'warn', rotulo: 'v2 em revisão' },
    })
    expect(seusDados.versoes.map((v) => [v.numero, v.estado, v.autor])).toEqual([
      [2, 'proposta', 'parceiro'],
      [1, 'aprovada', 'conversa'],
    ])
    expect(seusDados.atualId).toBe(seusDados.versoes[0]!.id)
    expect(lido.telas.map((t) => t.n)).toEqual([1, 2, 3, 4])
  })

  test('aviso mostra o erro da sincronia', async () => {
    const { ideia, canvasId } = await canvasDoPrototipo()
    expect((await obterCanvas(admin, ideia.id))!.canvas!.aviso).toBeNull()
    await db.canvas.update({
      where: { id: canvasId },
      data: { erroDeSincronia: 'O Doop não respondeu; mostrando as telas guardadas no Flow.' },
    })
    expect((await obterCanvas(admin, ideia.id))!.canvas!.aviso).toBe(
      'O Doop não respondeu; mostrando as telas guardadas no Flow.',
    )
  })

  test('sincronizando: com o Doop, versão atual ainda não enviada', async () => {
    const { ideia, canvasId } = await canvasDoPrototipo()
    expect((await obterCanvas(admin, ideia.id))!.canvas!.sincronizando).toBe(false)
    await db.canvas.update({ where: { id: canvasId }, data: { editor: 'doop' } })
    expect((await obterCanvas(admin, ideia.id))!.canvas!.sincronizando).toBe(true)
  })

  test('obterConversa conta 4 telas, 3 aprovadas e 1 em revisão', async () => {
    const { ideia } = await canvasDoPrototipo()
    const conversa = await obterConversa(admin, ideia.id, AGORA)
    expect(conversa!.canvas).toEqual({
      telas: 4,
      aprovadas: 3,
      emRevisao: 1,
      versao: expect.any(Number),
      lista: [
        {
          id: expect.any(String),
          n: 1,
          nome: 'Escolher horário',
          rotulo: 'Aprovada v1',
          bola: 'ok',
        },
        { id: expect.any(String), n: 2, nome: 'Seus dados', rotulo: 'v2 em revisão', bola: 'warn' },
        { id: expect.any(String), n: 3, nome: 'Pronto', rotulo: 'Aprovada v1', bola: 'ok' },
        { id: expect.any(String), n: 4, nome: 'Painel do dia', rotulo: 'Aprovada v1', bola: 'ok' },
      ],
    })
    const semCanvas = await novaIdeia()
    expect((await obterConversa(admin, semCanvas.id, AGORA))!.canvas).toBeNull()
  })
})
