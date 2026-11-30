import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { LIMITE_DO_HTML_DA_TELA } from '@/modules/estudio/canvas'
import { abrirCanvas, criarTelaNoCanvas, renomearTela } from '@/modules/estudio/canvas-service'
import { sincronizarCanvases } from '@/modules/estudio/canvas-sincronia'
import { ClienteDoopFalso } from '@/modules/estudio/doop-falso'
import { LIMITE_DO_DESENHO } from '@/modules/fabrica-operacao/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const leitor: Sujeito = { usuarioId: 'leitor', papeis: [{ papel: 'LEITOR', clienteId: null }] }
const anterior = process.env.DOOP_URL_PUBLICA

let admin: Sujeito
let clinica: string

beforeEach(async () => {
  delete process.env.DOOP_URL_PUBLICA
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-canvas@local.test', nome: 'Dono Exemplo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
})

afterEach(() => {
  if (anterior === undefined) delete process.env.DOOP_URL_PUBLICA
  else process.env.DOOP_URL_PUBLICA = anterior
})

afterAll(async () => {
  await db.$disconnect()
})

async function novaIdeia(estado = 'explorando') {
  return db.ideia.create({
    data: {
      titulo: 'Portal Exemplo',
      origem: 'ideia',
      estado,
      clienteId: clinica,
      escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
      ferramentas: {},
    },
  })
}

const novaTela = (
  canvasId: string,
  nome: string,
  formato: 'computador' | 'celular' = 'computador',
) =>
  db.$transaction((tx) =>
    criarTelaNoCanvas(tx, canvasId, {
      nome,
      trilha: 'Paciente',
      formato,
      html: `<main>${nome}</main>`,
      autor: 'conversa',
      resumo: 'Primeira versão',
    }),
  )

describe('abrir o Canvas e criar telas (E7a)', () => {
  test('abrirCanvas duas vezes devolve o mesmo', async () => {
    const ideia = await novaIdeia()
    const a = await abrirCanvas(admin, ideia.id, AGORA)
    const b = await abrirCanvas(admin, ideia.id, AGORA)
    expect(b.canvasId).toBe(a.canvasId)
    expect(await db.canvas.count()).toBe(1)
    expect(await db.canvas.findUniqueOrThrow({ where: { id: a.canvasId } })).toMatchObject({
      titulo: 'Portal Exemplo',
      identidade: { nome: 'Clínica Exemplo' },
    })
  })

  test('editor doop com DOOP_URL_PUBLICA, flow sem', async () => {
    const sem = await abrirCanvas(admin, (await novaIdeia()).id, AGORA)
    expect((await db.canvas.findUniqueOrThrow({ where: { id: sem.canvasId } })).editor).toBe('flow')
    process.env.DOOP_URL_PUBLICA = 'https://oficina.exemplo.ts.net:8443'
    const com = await abrirCanvas(admin, (await novaIdeia()).id, AGORA)
    expect((await db.canvas.findUniqueOrThrow({ where: { id: com.canvasId } })).editor).toBe('doop')
  })

  test('ideia em rascunho recusa com a mensagem', async () => {
    for (const estado of ['rascunho', 'arquivada']) {
      const ideia = await novaIdeia(estado)
      await expect(abrirCanvas(admin, ideia.id, AGORA)).rejects.toThrow(
        new ErroDeDominio('Comece a conversa antes de abrir o Canvas.'),
      )
    }
    expect(await db.canvas.count()).toBe(0)
  })

  test('sem configuracoes.gerenciar → ErroDeAutorizacao', async () => {
    const ideia = await novaIdeia()
    await expect(abrirCanvas(leitor, ideia.id, AGORA)).rejects.toBeInstanceOf(ErroDeAutorizacao)
    const { canvasId } = await abrirCanvas(admin, ideia.id, AGORA)
    const { telaId } = await novaTela(canvasId, 'Escolher horário')
    await expect(
      renomearTela(leitor, telaId, { nome: 'Outro', trilha: 'Paciente' }),
    ).rejects.toBeInstanceOf(ErroDeAutorizacao)
  })

  test('criarTelaNoCanvas numera v1 e põe a ordem no fim', async () => {
    const { canvasId } = await abrirCanvas(admin, (await novaIdeia()).id, AGORA)
    const a = await novaTela(canvasId, 'Escolher horário')
    const b = await novaTela(canvasId, 'Confirmar', 'celular')
    const telas = await db.telaDoCanvas.findMany({
      where: { canvasId },
      orderBy: { ordem: 'asc' },
      include: { versoes: true },
    })
    expect(telas.map((t) => [t.id, t.ordem, t.largura, t.altura])).toEqual([
      [a.telaId, 1, 1440, 900],
      [b.telaId, 2, 390, 844],
    ])
    expect(telas[1]!.versoes).toMatchObject([
      {
        id: b.versaoId,
        numero: 1,
        estado: 'proposta',
        autor: 'conversa',
        resumo: 'Primeira versão',
        html: '<main>Confirmar</main>',
      },
    ])
  })

  test('HTML grande demais é recusado', async () => {
    expect(LIMITE_DO_HTML_DA_TELA).toBe(LIMITE_DO_DESENHO)
    const { canvasId } = await abrirCanvas(admin, (await novaIdeia()).id, AGORA)
    await expect(
      db.$transaction((tx) =>
        criarTelaNoCanvas(tx, canvasId, {
          nome: 'Grande',
          trilha: '',
          formato: 'computador',
          html: 'a'.repeat(LIMITE_DO_HTML_DA_TELA + 1),
          autor: 'conversa',
          resumo: '',
        }),
      ),
    ).rejects.toThrow(new ErroDeDominio('A tela passou do tamanho aceito.'))
    expect(await db.telaDoCanvas.count()).toBe(0)
  })

  test('renomear muda a trilha e a próxima sincronia não cria frame novo', async () => {
    const { canvasId } = await abrirCanvas(admin, (await novaIdeia()).id, AGORA)
    const { telaId } = await novaTela(canvasId, 'Escolher horário')
    const doop = new ClienteDoopFalso()
    await sincronizarCanvases(doop, AGORA)
    await sincronizarCanvases(doop, AGORA)
    await renomearTela(admin, telaId, { nome: '  Escolher dia  ', trilha: 'Recepção' })
    expect(await db.telaDoCanvas.findUniqueOrThrow({ where: { id: telaId } })).toMatchObject({
      nome: 'Escolher dia',
      trilha: 'Recepção',
    })
    await sincronizarCanvases(doop, AGORA)
    expect(doop.chamadas.filter((c) => c.op === 'criarFrame')).toHaveLength(1)
    await expect(renomearTela(admin, telaId, { nome: ' ', trilha: '' })).rejects.toThrow(
      new ErroDeDominio('Dê um nome à tela.'),
    )
  })
})
