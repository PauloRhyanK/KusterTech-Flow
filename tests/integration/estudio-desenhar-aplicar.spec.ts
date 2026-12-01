import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { pedirMudancaNaTela } from '@/modules/estudio/canvas-service'
import { TRAVA_DA_IDEIA } from '@/modules/estudio/service'
import {
  LIMITE_DO_CORPO_DO_DESENHO,
  LIMITE_DO_CORPO_DO_TURNO,
  receberResultadoDoWorker,
} from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import {
  AGORA,
  cenario,
  ELEMENTO,
  enviar,
  min,
  pedir,
  prepararAmbiente,
  type Ambiente,
} from './estudio-canvas-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

let a: Ambiente

beforeEach(async () => {
  delete process.env.DOOP_URL_PUBLICA
  a = await prepararAmbiente('admin-aplicar@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

const SAIDA = {
  mensagem: 'Fiz a v2 da tela 2: botão maior.',
  resumo: 'Botão maior',
  mudancas: [
    { sinal: '~', texto: 'Botão maior' },
    { sinal: '+', texto: 'Campo "Convênio", opcional' },
  ],
  html: '<main><button data-doop-id="confirmar" class="maior">Confirmar horário</button></main>',
}

const turno = (t: TarefaParaWorker, saida: unknown = SAIDA, agora = AGORA, id?: string) =>
  enviar(a, t, { tipo: 'turno', modelo: 'opus', saida }, agora, id)

describe('o Flow grava a versão do turno desenhar (E8a)', () => {
  test('aplicar cria a v2 proposta com resumo, mudanças e o pedido atendido', async () => {
    const { telaId, versaoId, pedidoId } = await cenario(a)
    const t = (await pedir(a))!
    expect(t.finalidade).toBe('desenhar')
    expect(await turno(t)).toBe('aplicado')
    const v2 = await db.versaoDaTela.findFirstOrThrow({ where: { telaId, numero: 2 } })
    expect(v2).toMatchObject({
      autor: 'parceiro',
      estado: 'proposta',
      baseId: versaoId,
      pedidoId,
      resumo: 'Botão maior',
      html: SAIDA.html,
      mudancas: [
        { sinal: '~', texto: 'Botão maior', doPedido: true },
        { sinal: '+', texto: 'Campo "Convênio", opcional', doPedido: true },
      ],
    })
    const p = await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId! } })
    expect(p).toMatchObject({ estado: 'atendido', versaoGeradaId: v2.id })
    const tr = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t.execucaoId } })
    expect(tr).toMatchObject({ falhou: false, resultado: { tipo: 'turno', modelo: 'opus' } })
    expect(tr.encerradoEm).not.toBeNull()
  })

  test('a v1 proposta vira antiga', async () => {
    const { telaId } = await cenario(a)
    await turno((await pedir(a))!)
    const v1 = await db.versaoDaTela.findFirstOrThrow({ where: { telaId, numero: 1 } })
    expect(v1.estado).toBe('antiga')
  })

  test('a aprovada continua aprovada até o dono aprovar a nova', async () => {
    const { telaId, versaoId } = await cenario(a)
    await db.versaoDaTela.update({ where: { id: versaoId }, data: { estado: 'aprovada' } })
    await turno((await pedir(a))!)
    const versoes = await db.versaoDaTela.findMany({
      where: { telaId },
      orderBy: { numero: 'asc' },
    })
    expect(versoes.map((v) => v.estado)).toEqual(['aprovada', 'proposta'])
  })

  test('a mensagem do parceiro entra na conversa com o turno', async () => {
    const { ideiaId } = await cenario(a)
    const t = (await pedir(a))!
    await turno(t)
    const m = await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId, autor: 'parceiro' } })
    expect(m).toMatchObject({ texto: SAIDA.mensagem, turnoId: t.execucaoId })
  })

  test('o mesmo envio repetido não cria outra versão', async () => {
    const { telaId } = await cenario(a)
    const t = (await pedir(a))!
    expect(await turno(t, SAIDA, AGORA, 'envio-1')).toBe('aplicado')
    expect(await turno(t, SAIDA, AGORA, 'envio-1')).toBe('repetido')
    expect(await db.versaoDaTela.count({ where: { telaId } })).toBe(2)
  })

  test('base desatualizada falha o pedido e avisa', async () => {
    const { ideiaId, telaId, pedidoId } = await cenario(a)
    const t = (await pedir(a))!
    // a conversa mandou outra versão da tela enquanto o parceiro desenhava
    await db.versaoDaTela.updateMany({ where: { telaId }, data: { estado: 'antiga' } })
    await db.versaoDaTela.create({
      data: { telaId, numero: 2, html: '<main>v2</main>', autor: 'conversa', resumo: 'Outra' },
    })
    expect(await turno(t)).toBe('aplicado')
    expect(await db.versaoDaTela.count({ where: { telaId } })).toBe(2)
    const p = await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId! } })
    expect(p.estado).toBe('falhou')
    const aviso = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId, autor: 'sistema' },
    })
    expect(aviso.texto).toBe('A tela 2 mudou enquanto o parceiro desenhava; peça de novo.')
  })

  test('edição do dono no Doop no meio do turno vence: a do parceiro fica antiga e o pedido volta sobre ela', async () => {
    const { ideiaId, telaId, pedidoId } = await cenario(a)
    const t = (await pedir(a))!
    await db.versaoDaTela.updateMany({ where: { telaId }, data: { estado: 'antiga' } })
    const doDono = await db.versaoDaTela.create({
      data: {
        telaId,
        numero: 2,
        html: '<main>do dono</main>',
        autor: 'dono_no_doop',
        resumo: 'Editada no Doop',
        versaoExterna: 'etag-2',
      },
    })
    expect(await turno(t)).toBe('aplicado')
    const v3 = await db.versaoDaTela.findFirstOrThrow({ where: { telaId, numero: 3 } })
    expect(v3).toMatchObject({ estado: 'antiga', autor: 'parceiro', pedidoId })
    expect(v3.observacao).toContain('o dono editou a tela no Doop (v2)')
    expect((await db.versaoDaTela.findUniqueOrThrow({ where: { id: doDono.id } })).estado).toBe(
      'proposta',
    )
    const antigo = await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId! } })
    expect(antigo).toMatchObject({ estado: 'falhou', versaoGeradaId: v3.id })
    const novo = await db.pedidoNaTela.findFirstOrThrow({ where: { telaId, estado: 'aberto' } })
    expect(novo).toMatchObject({ versaoBaseId: doDono.id, texto: 'Deixar o botão maior' })
    const aviso = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId, autor: 'sistema' },
    })
    expect(aviso.texto).toBe(
      'Você editou a tela 2 no Doop enquanto o parceiro desenhava; pedi de novo sobre a sua versão.',
    )
    // e o próximo turno desenha sobre a versão do dono
    const t2 = (await pedir(a, min(1)))!
    expect(t2.finalidade).toBe('desenhar')
    expect(t2.desenho?.html).toBe('<main>do dono</main>')
    expect(t2.desenho?.pacote.base).toEqual({ numero: 2 })
  })

  test('resposta fora do contrato conta como saída inválida e devolve o pedido', async () => {
    const { pedidoId } = await cenario(a)
    const t = (await pedir(a))!
    expect(
      await turno(t, { mensagem: 'sem mudanças', resumo: 'x', mudancas: [], html: '<p/>' }),
    ).toBe('aplicado')
    const tr = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t.execucaoId } })
    expect(tr).toMatchObject({ falhou: true, resultado: { tipo: 'saida_invalida' } })
    expect((await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId! } })).estado).toBe(
      'aberto',
    )
  })

  test('a rota aceita o corpo do desenhar até o limite do desenho', async () => {
    await cenario(a)
    const t = (await pedir(a))!
    const html = `<main>${'x'.repeat(200_000)}</main>`
    const corpo = JSON.stringify({
      idExterno: 'grande-1',
      geracao: 1,
      resultado: { tipo: 'turno', modelo: 'opus', saida: { ...SAIDA, html } },
    })
    expect(Buffer.byteLength(corpo)).toBeGreaterThan(LIMITE_DO_CORPO_DO_TURNO)
    expect(Buffer.byteLength(corpo)).toBeLessThan(LIMITE_DO_CORPO_DO_DESENHO)
    const r = await receberResultadoDoWorker(
      t.execucaoId,
      {
        authorization: `Bearer ${a.token}`,
        contentType: 'application/json',
        contentLength: String(Buffer.byteLength(corpo)),
        corpo: async () => corpo,
      },
      AGORA,
    )
    expect(r.status).toBe(200)
  })

  test('resultado do desenhar e pedido na mesma tela ao mesmo tempo terminam sem deadlock', async () => {
    for (let i = 0; i < 3; i++) {
      a = await prepararAmbiente('admin-aplicar@local.test')
      const { telaId } = await cenario(a)
      const t = (await pedir(a))!
      const base = await db.versaoDaTela.findFirstOrThrow({ where: { telaId, numero: 1 } })
      const [r1, r2] = await Promise.allSettled([
        turno(t),
        pedirMudancaNaTela(a.admin, telaId, {
          versaoBaseId: base.id,
          elemento: ELEMENTO,
          texto: 'Outra coisa',
        }),
      ])
      expect(r1).toEqual({ status: 'fulfilled', value: 'aplicado' })
      // o pedido é recusado pela regra (já há pedido ou versão mais nova), nunca por deadlock
      if (r2.status === 'rejected') expect(r2.reason).toBeInstanceOf(ErroDeDominio)
    }
  })

  test('ordem das travas: quem segura a ideia e depois pega a tela não trava com o resultado do desenhar', async () => {
    const { ideiaId, telaId } = await cenario(a)
    const t = (await pedir(a))!
    let aplicar: Promise<string> | null = null
    // como pedir/aprovar: trava da ideia → linha da ideia → linha da tela
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
        await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
        aplicar = turno(t)
        await new Promise((r) => setTimeout(r, 800))
        await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id = ${telaId} FOR UPDATE`
      },
      { timeout: 20_000 },
    )
    expect(await aplicar).toBe('aplicado')
  })
})
