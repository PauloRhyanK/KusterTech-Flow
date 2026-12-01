import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { sincronizarCanvases } from '@/modules/estudio/canvas-sincronia'
import { novaVersaoDaTela } from '@/modules/estudio/canvas-service'
import { ClienteDoopFalso } from '@/modules/estudio/doop-falso'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const seg = (n: number) => new Date(AGORA.getTime() + n * 1000)

let doop: ClienteDoopFalso

beforeEach(async () => {
  await limparBanco()
  doop = new ClienteDoopFalso()
})

afterAll(async () => {
  await db.$disconnect()
})

async function novoCanvas(titulo = 'Portal Exemplo') {
  const ideia = await db.ideia.create({
    data: {
      titulo,
      origem: 'ideia',
      estado: 'explorando',
      escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
      ferramentas: {},
    },
  })
  return db.canvas.create({ data: { ideiaId: ideia.id, titulo, editor: 'doop' } })
}

async function novaTela(canvasId: string, nome = 'Escolher horário', html = '<main>v1</main>') {
  const tela = await db.telaDoCanvas.create({
    data: { canvasId, nome, trilha: 'Paciente', ordem: 1 },
  })
  await db.versaoDaTela.create({ data: { telaId: tela.id, numero: 1, html, autor: 'parceiro' } })
  return tela
}

const versoes = (telaId: string) =>
  db.versaoDaTela.findMany({ where: { telaId }, orderBy: { numero: 'asc' } })

/** Canvas e tela já no Doop, com a v1 enviada (três ciclos: canvas, frame, envio). */
async function telaSincronizada() {
  const canvas = await novoCanvas()
  const tela = await novaTela(canvas.id)
  await sincronizarCanvases(doop, seg(0))
  await sincronizarCanvases(doop, seg(20))
  await sincronizarCanvases(doop, seg(40))
  const t = await db.telaDoCanvas.findUniqueOrThrow({ where: { id: tela.id } })
  return { canvas, tela: t, frameId: t.externoId! }
}

describe('sincronia do Canvas com o Doop (E7a)', () => {
  test('canvas novo é criado no Doop e a tela ganha frame no ciclo seguinte', async () => {
    const canvas = await novoCanvas()
    const tela = await novaTela(canvas.id)

    expect(await sincronizarCanvases(doop, seg(0))).toMatchObject({ canvases: 1, falhas: 0 })
    const c1 = await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })
    expect(c1.externoId).not.toBeNull()
    expect(doop.canvases.get(c1.externoId!)?.nome).toBe('Portal Exemplo')
    expect(
      (await db.telaDoCanvas.findUniqueOrThrow({ where: { id: tela.id } })).externoId,
    ).toBeNull()

    await sincronizarCanvases(doop, seg(20))
    const t = await db.telaDoCanvas.findUniqueOrThrow({ where: { id: tela.id } })
    expect(t.externoId).not.toBeNull()
    expect(doop.frames.get(t.externoId!)).toMatchObject({
      nome: 'Escolher horário',
      pagina: 'Paciente',
    })
  })

  test('um canvas flow sem externoId passa a doop na primeira sincronia', async () => {
    const canvas = await novoCanvas()
    await db.canvas.update({ where: { id: canvas.id }, data: { editor: 'flow' } })
    await sincronizarCanvases(doop, seg(0))
    expect(await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })).toMatchObject({
      editor: 'doop',
      sincronizadoEm: seg(0),
    })
  })

  test('versão do parceiro é enviada com If-Match e ganha versaoExterna', async () => {
    const { tela, frameId } = await telaSincronizada()
    const [v1] = await versoes(tela.id)
    expect(doop.frames.get(frameId)!.html).toBe('<main>v1</main>')
    expect(v1!.versaoExterna).toBe(String(doop.frames.get(frameId)!.versao))
    expect(tela.versaoExterna).toBe(v1!.versaoExterna)
    const envio = doop.chamadas.find((c) => c.op === 'gravarHtml')!
    expect(envio.seVersao).not.toBeNull()
  })

  test('o envio troca data-ir pela navegação do Doop', async () => {
    const canvas = await novoCanvas()
    const t1 = await novaTela(canvas.id, 'Escolher horário')
    const t2 = await novaTela(canvas.id, 'Confirmar')
    await db.versaoDaTela.update({
      where: { telaId_numero: { telaId: t1.id, numero: 1 } },
      data: { html: `<button data-ir="${t2.id}">Confirmar</button>` },
    })
    for (const s of [0, 20, 40]) await sincronizarCanvases(doop, seg(s))
    const f1 = (await db.telaDoCanvas.findUniqueOrThrow({ where: { id: t1.id } })).externoId!
    const f2 = (await db.telaDoCanvas.findUniqueOrThrow({ where: { id: t2.id } })).externoId!
    expect(doop.frames.get(f1)!.html).toBe(
      `<button data-doop-on="click" data-doop-action="navigate:${f2}">Confirmar</button>`,
    )
  })

  test('edição no Doop vira v2 dono_no_doop proposta e a v1 proposta vira antiga', async () => {
    const { tela, frameId } = await telaSincronizada()
    doop.editarNoDoop(frameId, '<main>editada</main>')
    await sincronizarCanvases(doop, seg(60))
    const [v1, v2] = await versoes(tela.id)
    expect(v1!.estado).toBe('antiga')
    expect(v2).toMatchObject({
      numero: 2,
      autor: 'dono_no_doop',
      estado: 'proposta',
      resumo: 'Editada no Doop',
      html: '<main>editada</main>',
      baseId: v1!.id,
      versaoExterna: String(doop.frames.get(frameId)!.versao),
    })
  })

  test('rodar o ciclo duas vezes não duplica a versão', async () => {
    const { tela, frameId } = await telaSincronizada()
    doop.editarNoDoop(frameId, '<main>editada</main>')
    await sincronizarCanvases(doop, seg(60))
    await sincronizarCanvases(doop, seg(80))
    await sincronizarCanvases(doop, seg(100))
    expect(await versoes(tela.id)).toHaveLength(2)
  })

  test('dono edita com parceiro pendente (409) → Doop fica com o HTML do dono e a do parceiro vira antiga', async () => {
    const { tela, frameId } = await telaSincronizada()
    await db.versaoDaTela.create({
      data: { telaId: tela.id, numero: 2, html: '<main>do parceiro</main>', autor: 'parceiro' },
    })
    doop.edicaoAntesDaGravacao.set(frameId, '<main>do dono</main>')
    await sincronizarCanvases(doop, seg(60)) // 409: nada gravado por cima
    for (const s of [80, 100, 120]) await sincronizarCanvases(doop, seg(s))
    expect(doop.frames.get(frameId)!.html).toBe('<main>do dono</main>')
    const vs = await versoes(tela.id)
    expect(vs.map((v) => [v.numero, v.autor, v.estado, v.html])).toEqual([
      [1, 'parceiro', 'antiga', '<main>v1</main>'],
      [2, 'parceiro', 'antiga', '<main>do parceiro</main>'],
      [3, 'dono_no_doop', 'proposta', '<main>do dono</main>'],
    ])
    expect(vs[1]!.observacao).toBe(
      'Feita sobre uma versão desatualizada: o dono editou a tela no Doop (v3). O parceiro precisa refazer sobre ela.',
    )
    expect(vs[0]!.observacao).toBeNull()
    expect(vs[2]).toMatchObject({ baseId: vs[0]!.id, observacao: null })
    expect(doop.chamadas.filter((c) => c.op === 'gravarHtml')).toHaveLength(2)
  })

  test('dono edita no Doop antes do envio da versão do parceiro → a edição do dono vence', async () => {
    const { tela, frameId } = await telaSincronizada()
    await db.versaoDaTela.create({
      data: { telaId: tela.id, numero: 2, html: '<main>do parceiro</main>', autor: 'parceiro' },
    })
    doop.editarNoDoop(frameId, '<main>do dono</main>')
    for (const s of [60, 80, 100]) await sincronizarCanvases(doop, seg(s))
    expect(doop.frames.get(frameId)!.html).toBe('<main>do dono</main>')
    expect((await versoes(tela.id)).map((v) => [v.numero, v.estado])).toEqual([
      [1, 'antiga'],
      [2, 'antiga'],
      [3, 'proposta'],
    ])
  })

  test('dono edita no Doop antes do envio da versão do pedido → o pedido volta aberto sobre a do dono (E8a)', async () => {
    const { tela, frameId } = await telaSincronizada()
    const v1 = (await versoes(tela.id))[0]!
    const pedido = await db.pedidoNaTela.create({
      data: {
        telaId: tela.id,
        versaoBaseId: v1.id,
        elemento: { doopId: null, seletor: 'body>main', nome: 'Tela', texto: '' },
        texto: 'Mais espaço',
        estado: 'atendido',
      },
    })
    const v2 = await db.versaoDaTela.create({
      data: {
        telaId: tela.id,
        numero: 2,
        html: '<main>do parceiro</main>',
        autor: 'parceiro',
        pedidoId: pedido.id,
      },
    })
    await db.pedidoNaTela.update({ where: { id: pedido.id }, data: { versaoGeradaId: v2.id } })
    doop.editarNoDoop(frameId, '<main>do dono</main>')
    for (const s of [60, 80]) await sincronizarCanvases(doop, seg(s))
    const v3 = (await versoes(tela.id))[2]!
    expect(v3).toMatchObject({ autor: 'dono_no_doop', estado: 'proposta' })
    const aberto = await db.pedidoNaTela.findFirstOrThrow({
      where: { telaId: tela.id, estado: 'aberto' },
    })
    expect(aberto).toMatchObject({ versaoBaseId: v3.id, texto: 'Mais espaço' })
    expect((await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedido.id } })).estado).toBe(
      'atendido',
    )
  })

  test('pedido ainda aberto passa a valer sobre a edição do dono (E8a)', async () => {
    const { tela, frameId } = await telaSincronizada()
    const v1 = (await versoes(tela.id))[0]!
    const pedido = await db.pedidoNaTela.create({
      data: {
        telaId: tela.id,
        versaoBaseId: v1.id,
        elemento: { doopId: null, seletor: 'body>main', nome: 'Tela', texto: '' },
        texto: 'Mais espaço',
      },
    })
    doop.editarNoDoop(frameId, '<main>do dono</main>')
    await sincronizarCanvases(doop, seg(60))
    const v2 = (await versoes(tela.id))[1]!
    expect(v2.autor).toBe('dono_no_doop')
    expect(await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedido.id } })).toMatchObject({
      estado: 'aberto',
      versaoBaseId: v2.id,
    })
  })

  test('versão do parceiro que chega antiga depois da edição do dono nunca vai ao Doop (E8a)', async () => {
    const { tela, frameId } = await telaSincronizada()
    // o dono edita no Doop enquanto o parceiro desenha sobre a v1
    doop.editarNoDoop(frameId, '<main>do dono</main>')
    await sincronizarCanvases(doop, seg(60))
    // o resultado do desenhar chega depois: feito sobre a v1, entra antiga (decisão 14)
    const r = await db.$transaction((tx) =>
      novaVersaoDaTela(tx, tela.id, {
        html: '<main>do parceiro</main>',
        autor: 'parceiro',
        resumo: 'Maior',
        sobre: 1,
      }),
    )
    expect(r.desatualizada).toBe(true)
    for (const s of [80, 100, 120]) await sincronizarCanvases(doop, seg(s))
    expect(doop.frames.get(frameId)!.html).toBe('<main>do dono</main>')
    expect((await versoes(tela.id)).map((v) => [v.numero, v.estado, v.autor])).toEqual([
      [1, 'antiga', 'parceiro'],
      [2, 'proposta', 'dono_no_doop'],
      [3, 'antiga', 'parceiro'],
    ])
  })

  test('editando duas vezes cada, o dono nunca é sobrescrito', async () => {
    const { tela, frameId } = await telaSincronizada()
    let s = 60
    for (const rodada of [1, 2]) {
      const numero = (await versoes(tela.id)).length + 1
      await db.versaoDaTela.create({
        data: {
          telaId: tela.id,
          numero,
          html: `<main>parceiro ${rodada}</main>`,
          autor: 'parceiro',
        },
      })
      doop.edicaoAntesDaGravacao.set(frameId, `<main>dono ${rodada}</main>`)
      for (let i = 0; i < 4; i++) {
        await sincronizarCanvases(doop, seg(s))
        s += 20
        expect(doop.frames.get(frameId)!.html).toBe(`<main>dono ${rodada}</main>`)
      }
    }
    expect((await versoes(tela.id)).map((v) => [v.numero, v.autor, v.estado])).toEqual([
      [1, 'parceiro', 'antiga'],
      [2, 'parceiro', 'antiga'],
      [3, 'dono_no_doop', 'antiga'],
      [4, 'parceiro', 'antiga'],
      [5, 'dono_no_doop', 'proposta'],
    ])
  })

  test('versão pendente já aprovada não é renumerada nem alterada', async () => {
    const { tela, frameId } = await telaSincronizada()
    await db.versaoDaTela.updateMany({
      where: { telaId: tela.id },
      data: { estado: 'substituida' },
    })
    const v2 = await db.versaoDaTela.create({
      data: {
        telaId: tela.id,
        numero: 2,
        html: '<main>aprovada, ainda não enviada</main>',
        autor: 'parceiro',
        estado: 'aprovada',
      },
    })
    doop.editarNoDoop(frameId, '<main>do dono</main>')
    for (const s of [60, 80, 100]) await sincronizarCanvases(doop, seg(s))
    const depois = await db.versaoDaTela.findUniqueOrThrow({ where: { id: v2.id } })
    expect(depois).toMatchObject({
      numero: 2,
      estado: 'aprovada',
      html: '<main>aprovada, ainda não enviada</main>',
      observacao: null,
    })
    expect((await versoes(tela.id)).at(-1)).toMatchObject({
      numero: 3,
      autor: 'dono_no_doop',
      estado: 'proposta',
    })
    expect(doop.frames.get(frameId)).toMatchObject({
      html: '<main>do dono</main>',
      aprovacao: 'draft',
    })
  })

  test('aprovada e atual no Doop → ready_for_dev', async () => {
    const { tela, frameId } = await telaSincronizada()
    await db.versaoDaTela.updateMany({ where: { telaId: tela.id }, data: { estado: 'aprovada' } })
    await sincronizarCanvases(doop, seg(60))
    expect(doop.frames.get(frameId)!.aprovacao).toBe('ready_for_dev')
    // aprovar muda a versão no Doop; o ciclo seguinte não traz isso como edição
    await sincronizarCanvases(doop, seg(80))
    await sincronizarCanvases(doop, seg(100))
    expect(await versoes(tela.id)).toHaveLength(1)
    expect(doop.chamadas.filter((c) => c.op === 'definirAprovacao')).toHaveLength(1)
    expect(
      (await db.telaDoCanvas.findUniqueOrThrow({ where: { id: tela.id } })).aprovacaoExterna,
    ).toBe('ready_for_dev')
  })

  test('edição do dono entre o get_canvas e o set_frame_approval não é adotada como versão do Flow', async () => {
    const { tela, frameId } = await telaSincronizada()
    await db.versaoDaTela.updateMany({ where: { telaId: tela.id }, data: { estado: 'aprovada' } })
    doop.edicaoAntesDaAprovacao.set(frameId, '<main>do dono, na corrida</main>')
    await sincronizarCanvases(doop, seg(60))
    const v1 = (await versoes(tela.id))[0]!
    expect(v1.versaoExterna).not.toBe(String(doop.frames.get(frameId)!.versao))
    for (const s of [80, 100, 120]) await sincronizarCanvases(doop, seg(s))
    const [a, b] = await versoes(tela.id)
    expect(a).toMatchObject({ estado: 'aprovada', html: '<main>v1</main>' })
    expect(b).toMatchObject({
      autor: 'dono_no_doop',
      estado: 'proposta',
      html: '<main>do dono, na corrida</main>',
    })
    expect(doop.frames.get(frameId)).toMatchObject({
      html: '<main>do dono, na corrida</main>',
      aprovacao: 'draft',
    })
  })

  test('ready_for_dev clicado no Doop é desfeito e não vira aprovação nem versão', async () => {
    const { tela, frameId } = await telaSincronizada()
    doop.aprovarNoDoop(frameId)
    for (const s of [60, 80, 100]) await sincronizarCanvases(doop, seg(s))
    expect(doop.frames.get(frameId)!.aprovacao).toBe('draft')
    const vs = await versoes(tela.id)
    expect(vs).toHaveLength(1)
    expect(vs[0]!.estado).toBe('proposta')
  })

  test('data-ir, carimbos do Doop e aprovar no Doop não criam versão nova', async () => {
    doop.carimbar = true
    const canvas = await novoCanvas()
    const t1 = await novaTela(canvas.id, 'Escolher horário')
    const t2 = await novaTela(canvas.id, 'Confirmar')
    await db.versaoDaTela.update({
      where: { telaId_numero: { telaId: t1.id, numero: 1 } },
      data: { html: `<main><button data-ir="${t2.id}">Confirmar</button></main>` },
    })
    for (const s of [0, 20, 40]) await sincronizarCanvases(doop, seg(s))
    const f1 = (await db.telaDoCanvas.findUniqueOrThrow({ where: { id: t1.id } })).externoId!
    expect(doop.frames.get(f1)!.html).toContain('data-doop-id=')
    expect(doop.frames.get(f1)!.html).toContain('navigate:')
    for (const s of [60, 80]) await sincronizarCanvases(doop, seg(s))
    doop.aprovarNoDoop(f1)
    for (const s of [100, 120, 140]) await sincronizarCanvases(doop, seg(s))
    expect(await versoes(t1.id)).toHaveLength(1)
    expect(await versoes(t2.id)).toHaveLength(1)
    expect(doop.frames.get(f1)!.aprovacao).toBe('draft')
  })

  test('edição no Doop de tela aprovada não muda a aprovada', async () => {
    const { tela, frameId } = await telaSincronizada()
    await db.versaoDaTela.updateMany({ where: { telaId: tela.id }, data: { estado: 'aprovada' } })
    await sincronizarCanvases(doop, seg(60))
    doop.editarNoDoop(frameId, '<main>editada</main>')
    for (const s of [80, 100, 120]) await sincronizarCanvases(doop, seg(s))
    const [v1, v2] = await versoes(tela.id)
    expect(v1!.estado).toBe('aprovada')
    expect(v2).toMatchObject({ estado: 'proposta', autor: 'dono_no_doop' })
    expect(doop.frames.get(frameId)!.aprovacao).toBe('draft')
  })

  test('tela criada no Doop entra no Flow como proposta', async () => {
    const { canvas } = await telaSincronizada()
    const c = await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })
    doop.criarNoDoop(c.externoId!, {
      nome: 'Fila do dia',
      pagina: 'Recepção',
      html: '<main>fila</main>',
    })
    await sincronizarCanvases(doop, seg(60))
    await sincronizarCanvases(doop, seg(80))
    const telas = await db.telaDoCanvas.findMany({
      where: { canvasId: canvas.id },
      orderBy: { ordem: 'asc' },
      include: { versoes: true },
    })
    expect(telas).toHaveLength(2)
    expect(telas[1]).toMatchObject({ nome: 'Fila do dia', trilha: 'Recepção', ordem: 2 })
    expect(telas[1]!.versoes).toMatchObject([
      { numero: 1, autor: 'dono_no_doop', estado: 'proposta', html: '<main>fila</main>' },
    ])
  })

  test('tela criada no Doop com nome e página longos é cortada em 120 e 60', async () => {
    const { canvas } = await telaSincronizada()
    const c = await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })
    doop.criarNoDoop(c.externoId!, {
      nome: 'N'.repeat(500),
      pagina: 'P'.repeat(500),
      html: '<p></p>',
    })
    await sincronizarCanvases(doop, seg(60))
    const nova = await db.telaDoCanvas.findFirstOrThrow({
      where: { canvasId: canvas.id, ordem: 2 },
    })
    expect(nova.nome).toHaveLength(120)
    expect(nova.trilha).toHaveLength(60)
  })

  test('tela grande demais no Doop grava o aviso no canvas', async () => {
    const { canvas } = await telaSincronizada()
    doop.erro = 'grande_demais'
    await sincronizarCanvases(doop, seg(60))
    expect((await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })).erroDeSincronia).toBe(
      'Uma tela no Doop passou do tamanho aceito; diminua-a lá para voltar a sincronizar.',
    )
  })

  test('Doop fora do ar grava "O Doop não respondeu; mostrando as telas guardadas no Flow." e falhasDeSincronia 1', async () => {
    const { canvas } = await telaSincronizada()
    doop.erro = 'fora_do_ar'
    expect(await sincronizarCanvases(doop, seg(60))).toMatchObject({ falhas: 1 })
    expect(await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })).toMatchObject({
      erroDeSincronia: 'O Doop não respondeu; mostrando as telas guardadas no Flow.',
      falhasDeSincronia: 1,
    })
    doop.erro = null
    await sincronizarCanvases(doop, seg(80))
    expect(await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })).toMatchObject({
      erroDeSincronia: null,
      falhasDeSincronia: 0,
    })
  })

  test('chave recusada para o ciclo e grava "A chave do Doop foi recusada; confira a instalação."', async () => {
    const a = await novoCanvas('Canvas A')
    const b = await novoCanvas('Canvas B')
    await db.canvas.update({ where: { id: a.id }, data: { sincronizadoEm: seg(-100) } })
    await db.canvas.update({ where: { id: b.id }, data: { sincronizadoEm: seg(-50) } })
    doop.erro = 'chave_recusada'
    expect(await sincronizarCanvases(doop, seg(0))).toMatchObject({ canvases: 1, falhas: 1 })
    expect(doop.chamadas).toHaveLength(1)
    expect(await db.canvas.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({
      erroDeSincronia: 'A chave do Doop foi recusada; confira a instalação.',
      falhasDeSincronia: 1,
    })
    expect((await db.canvas.findUniqueOrThrow({ where: { id: b.id } })).falhasDeSincronia).toBe(0)
  })

  test('frame apagado no Doop marca removidaNoDoopEm e mantém as versões', async () => {
    const { tela, frameId } = await telaSincronizada()
    doop.apagarNoDoop(frameId)
    await sincronizarCanvases(doop, seg(60))
    const t = await db.telaDoCanvas.findUniqueOrThrow({ where: { id: tela.id } })
    expect(t.removidaNoDoopEm).toEqual(seg(60))
    expect(await versoes(tela.id)).toHaveLength(1)
    await sincronizarCanvases(doop, seg(80))
    expect(doop.chamadas.filter((c) => c.op === 'criarFrame')).toHaveLength(1)
  })

  test('canvas apagado no Doop volta ao visualizador do Flow com aviso e sai da sincronia', async () => {
    const { canvas } = await telaSincronizada()
    const c = await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })
    doop.canvases.delete(c.externoId!)
    await sincronizarCanvases(doop, seg(60))
    // uma leitura só não basta: confere de novo no ciclo seguinte
    expect(await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })).toMatchObject({
      editor: 'doop',
      erroDeSincronia: 'O Doop não encontrou o canvas; confiro de novo no próximo ciclo.',
    })
    await sincronizarCanvases(doop, seg(70))
    expect(await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })).toMatchObject({
      editor: 'flow',
      erroDeSincronia: 'O canvas foi apagado no Doop; as telas continuam guardadas no Flow.',
    })
    const chamadas = doop.chamadas.length
    expect(await sincronizarCanvases(doop, seg(80))).toMatchObject({ canvases: 0 })
    expect(doop.chamadas).toHaveLength(chamadas)
  })

  test('canvas que some numa leitura e volta na seguinte continua sincronizando', async () => {
    const { canvas } = await telaSincronizada()
    const c = await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })
    const guardado = doop.canvases.get(c.externoId!)!
    doop.canvases.delete(c.externoId!)
    await sincronizarCanvases(doop, seg(60))
    doop.canvases.set(c.externoId!, guardado)
    await sincronizarCanvases(doop, seg(80))
    expect(await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })).toMatchObject({
      editor: 'doop',
      erroDeSincronia: null,
    })
  })

  test('frame criado no Doop sem a resposta chegar ao Flow é vinculado, sem tela fantasma', async () => {
    const canvas = await novoCanvas()
    const tela = await novaTela(canvas.id)
    await sincronizarCanvases(doop, seg(0))
    const c = await db.canvas.findUniqueOrThrow({ where: { id: canvas.id } })
    // o POST criou o frame vazio, mas a gravação no Flow se perdeu
    const orfao = doop.criarNoDoop(c.externoId!, {
      nome: 'Escolher horário',
      pagina: 'Paciente',
      html: '',
    })
    for (const s of [20, 40, 60]) await sincronizarCanvases(doop, seg(s))
    expect(await db.telaDoCanvas.count({ where: { canvasId: canvas.id } })).toBe(1)
    expect((await db.telaDoCanvas.findUniqueOrThrow({ where: { id: tela.id } })).externoId).toBe(
      orfao,
    )
    expect(doop.frames.size).toBe(1)
    expect(doop.frames.get(orfao)!.html).toBe('<main>v1</main>')
  })

  test('até 20 canvases por ciclo, os mais antigos em sincronizadoEm primeiro', async () => {
    for (let i = 0; i < 22; i++) {
      const c = await novoCanvas(`Canvas ${i}`)
      await db.canvas.update({ where: { id: c.id }, data: { sincronizadoEm: seg(-1000 + i) } })
    }
    expect(await sincronizarCanvases(doop, seg(0))).toMatchObject({ canvases: 20 })
    const nomes = [...doop.canvases.values()].map((c) => c.nome)
    expect(nomes).toContain('Canvas 0')
    expect(nomes).not.toContain('Canvas 21')
  })
})
