import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { abrirDemanda } from '@/modules/demandas/service'
import { sincronizarCanvases } from '@/modules/estudio/canvas-sincronia'
import { obterComparacao } from '@/modules/estudio/canvas-queries'
import {
  aprovarTodas,
  aprovarVersaoDaTela,
  manterVersaoAprovada,
} from '@/modules/estudio/canvas-service'
import { ClienteDoopFalso } from '@/modules/estudio/doop-falso'
import {
  AGORA,
  cenario,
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
  a = await prepararAmbiente('admin-aprovar@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

const HTML_V2 =
  '<!doctype html><main><h1 data-doop-id="titulo">Seus dados</h1>' +
  '<label data-doop-id="convenio">Convênio</label>' +
  '<button data-doop-id="confirmar" class="maior">Confirmar horário</button></main>'

/** A tela 2 com a v1 aprovada e a v2 do parceiro proposta (feita a pedido). */
async function comProposta() {
  const c = await cenario(a, { pedido: false })
  await db.versaoDaTela.update({
    where: { id: c.versaoId },
    data: { estado: 'aprovada', aprovadaEm: new Date('2026-11-28T12:00:00Z') },
  })
  const v2 = await db.versaoDaTela.create({
    data: {
      telaId: c.telaId,
      numero: 2,
      html: HTML_V2,
      autor: 'parceiro',
      resumo: 'Botão maior',
      baseId: c.versaoId,
      mudancas: [{ sinal: '~', texto: 'Botão maior', doPedido: true }],
    },
  })
  return { ...c, v1: c.versaoId, v2: v2.id }
}

const estados = async (telaId: string) =>
  (await db.versaoDaTela.findMany({ where: { telaId }, orderBy: { numero: 'asc' } })).map((v) => [
    v.numero,
    v.estado,
  ])

describe('comparar versões e aprovar tela por tela (E8b)', () => {
  test('aprovar a proposta mais nova muda os estados e grava quem', async () => {
    const { ideiaId, telaId, v2 } = await comProposta()
    expect(await aprovarVersaoDaTela(a.admin, v2, AGORA)).toEqual({ numero: 2 })
    expect(await estados(telaId)).toEqual([
      [1, 'substituida'],
      [2, 'aprovada'],
    ])
    const v = await db.versaoDaTela.findUniqueOrThrow({ where: { id: v2 } })
    expect(v).toMatchObject({ aprovadaPorId: a.admin.usuarioId, aprovadaEm: AGORA })
    const m = await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId, autor: 'sistema' } })
    expect(m.texto).toBe('Tela 2 aprovada na v2.')
  })

  test('aprovar uma antiga → "Há uma versão mais nova desta tela."', async () => {
    const { telaId, v2 } = await comProposta()
    await db.versaoDaTela.update({ where: { id: v2 }, data: { estado: 'antiga' } })
    await db.versaoDaTela.create({
      data: { telaId, numero: 3, html: '<main>v3</main>', autor: 'parceiro', resumo: 'x' },
    })
    await expect(aprovarVersaoDaTela(a.admin, v2, AGORA)).rejects.toThrow(
      'Só uma versão proposta pode ser aprovada.',
    )
  })

  test('aprovar uma proposta que não é a mais nova → recusa', async () => {
    const { telaId, v2 } = await comProposta()
    await db.versaoDaTela.create({
      data: { telaId, numero: 3, html: '<main>v3</main>', autor: 'parceiro', resumo: 'x' },
    })
    await expect(aprovarVersaoDaTela(a.admin, v2, AGORA)).rejects.toThrow(
      'Há uma versão mais nova desta tela.',
    )
  })

  test('clique duplo em aprovar não quebra o índice único', async () => {
    const { telaId, v2 } = await comProposta()
    const r = await Promise.allSettled([
      aprovarVersaoDaTela(a.admin, v2, AGORA),
      aprovarVersaoDaTela(a.admin, v2, AGORA),
    ])
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    const recusa = r.find((x) => x.status === 'rejected') as PromiseRejectedResult
    expect(String(recusa.reason)).toContain('Só uma versão proposta pode ser aprovada.')
    expect(await estados(telaId)).toEqual([
      [1, 'substituida'],
      [2, 'aprovada'],
    ])
  })

  test('manter recusa a v2 e o próximo ciclo da sincronia leva a v1 ao Doop', async () => {
    process.env.DOOP_URL_PUBLICA = 'http://localhost:4410'
    const doop = new ClienteDoopFalso()
    const { canvasId, telaId, v2 } = await comProposta()
    await db.canvas.update({ where: { id: canvasId }, data: { editor: 'doop' } })
    // canvas, frames e envio da v2 (a atual)
    for (const s of [0, 1, 2, 3]) await sincronizarCanvases(doop, min(s))
    const tela = await db.telaDoCanvas.findUniqueOrThrow({ where: { id: telaId } })
    expect(doop.frames.get(tela.externoId!)!.html).toContain('Confirmar horário')
    expect(await manterVersaoAprovada(a.admin, v2, min(4))).toEqual({ numero: 1 })
    expect(await estados(telaId)).toEqual([
      [1, 'aprovada'],
      [2, 'recusada'],
    ])
    await sincronizarCanvases(doop, min(5))
    expect(doop.frames.get(tela.externoId!)!.html).not.toContain('Confirmar horário')
    await sincronizarCanvases(doop, min(6))
    expect(doop.frames.get(tela.externoId!)!.aprovacao).toBe('ready_for_dev')
    delete process.env.DOOP_URL_PUBLICA
  })

  test('depois de aprovar, a sincronia põe ready_for_dev', async () => {
    const doop = new ClienteDoopFalso()
    const { canvasId, telaId, v2 } = await comProposta()
    await db.canvas.update({ where: { id: canvasId }, data: { editor: 'doop' } })
    for (const s of [0, 1, 2, 3]) await sincronizarCanvases(doop, min(s))
    const tela = await db.telaDoCanvas.findUniqueOrThrow({ where: { id: telaId } })
    expect(doop.frames.get(tela.externoId!)!.aprovacao).toBe('draft')
    await aprovarVersaoDaTela(a.admin, v2, min(4))
    await sincronizarCanvases(doop, min(5))
    expect(doop.frames.get(tela.externoId!)!.aprovacao).toBe('ready_for_dev')
  })

  test('manter sem aprovada é recusado', async () => {
    const c = await cenario(a, { pedido: false })
    await expect(manterVersaoAprovada(a.admin, c.versaoId, AGORA)).rejects.toThrow(
      'Esta tela ainda não tem versão aprovada.',
    )
  })

  test('aprovar todas só em conjunto', async () => {
    const { ideiaId, canvasId } = await comProposta()
    await expect(aprovarTodas(a.admin, canvasId, AGORA)).rejects.toThrow(
      'Aprovar todas só vale com "Desenhos: aprovar o conjunto".',
    )
    await db.ideia.update({ where: { id: ideiaId }, data: { aprovacaoVisual: 'conjunto' } })
    // a tela 1 tem só a v1 proposta; a tela 2, a v2 proposta sobre a v1 aprovada
    expect(await aprovarTodas(a.admin, canvasId, AGORA)).toEqual({ aprovadas: 2 })
    const telas = await db.telaDoCanvas.findMany({
      where: { canvasId },
      include: { versoes: { where: { estado: 'aprovada' } } },
      orderBy: { ordem: 'asc' },
    })
    expect(telas.map((t) => t.versoes.map((v) => v.numero))).toEqual([[1], [2]])
  })

  test('sem permissão → ErroDeAutorizacao', async () => {
    const { v2 } = await comProposta()
    const leitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: null }] }
    await expect(aprovarVersaoDaTela(leitor, v2, AGORA)).rejects.toThrow()
    expect(await db.versaoDaTela.count({ where: { estado: 'aprovada' } })).toBe(1)
  })

  test('obterComparacao: a aprovada contra a proposta, com o aviso e as diferenças', async () => {
    const { ideiaId, telaId, v1, v2 } = await comProposta()
    const c = await obterComparacao(a.admin, ideiaId, telaId, {})
    expect(c).toMatchObject({
      canvasTitulo: 'Portal Exemplo',
      tela: { id: telaId, n: 2, nome: 'Seus dados', largura: 390, altura: 844 },
      a: { id: v1, numero: 1, estado: 'aprovada', rotulo: 'Aprovada em 28/11', marcar: [] },
      b: {
        id: v2,
        numero: 2,
        estado: 'proposta',
        rotulo: 'Proposta',
        autor: 'parceiro',
        mudancas: [{ sinal: '~', texto: 'Botão maior', doPedido: true }],
        marcar: ['convenio', 'confirmar'],
      },
      aprovada: 1,
      avisoDeAprovada: 'Esta tela já estava aprovada na v1. A v2 só vale depois do seu ok.',
      podeAprovar: { ok: true },
      podeManter: true,
    })
    // escolher os lados pela URL
    const c2 = await obterComparacao(a.admin, ideiaId, telaId, { a: 2, b: 1 })
    expect([c2?.a?.numero, c2?.b.numero]).toEqual([2, 1])
    expect(c2?.podeAprovar).toEqual({
      ok: false,
      motivo: 'Só uma versão proposta pode ser aprovada.',
    })
    // depois de aprovar a v2, a comparação padrão é contra a que ela substituiu
    await aprovarVersaoDaTela(a.admin, v2, AGORA)
    const c3 = await obterComparacao(a.admin, ideiaId, telaId, {})
    expect([c3?.a?.numero, c3?.a?.estado, c3?.b.numero, c3?.b.estado]).toEqual([
      1,
      'substituida',
      2,
      'aprovada',
    ])
    expect(c3?.avisoDeAprovada).toBeNull()
  })

  test('obterComparacao de ideia sem acesso ou tela de outra ideia → null', async () => {
    const { ideiaId, telaId } = await comProposta()
    const outro: Sujeito = {
      usuarioId: a.admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: '00000000-0000-4000-8000-000000000000' }],
    }
    expect(await obterComparacao(outro, ideiaId, telaId, {})).toBeNull()
    expect(
      await obterComparacao(a.admin, '00000000-0000-4000-8000-000000000001', telaId, {}),
    ).toBeNull()
  })

  test('a demanda que usa a tela: o aviso a cita e aprovar a nova troca a versão nela (E10)', async () => {
    const { ideiaId, telaId, v1, v2 } = await comProposta()
    const projetoId = (
      await db.projeto.create({
        data: { nome: 'Portal Exemplo', nomeNormalizado: 'portal exemplo', motorPadrao: 'v2' },
      })
    ).id
    const repositorioId = (
      await db.repositorioGitHub.create({
        data: {
          githubId: BigInt(9601),
          instalacaoId: BigInt(1),
          nomeCompleto: 'exemplo/portal',
          urlHtml: 'https://github.com/exemplo/portal',
          privado: false,
          projetoId,
          vinculadoEm: AGORA,
          catalogadoEm: AGORA,
        } as never,
      })
    ).id
    const { id: demandaId } = await db.$transaction((tx) =>
      abrirDemanda(
        tx,
        {
          projetoId,
          repositorioId,
          titulo: 'Marcação pelo paciente',
          descricao: null,
          tipo: 'ajuste',
          nivel: 'aprovar_desenho',
          temTela: true,
          origem: 'flow',
          usuarioId: a.admin.usuarioId,
        },
        AGORA,
      ),
    )
    await db.demanda.update({ where: { id: demandaId }, data: { ideiaId, telasAprovadas: [v1] } })

    const c = await obterComparacao(a.admin, ideiaId, telaId, {})
    expect(c?.avisoDeAprovada).toBe(
      'Esta tela já estava aprovada na v1. A v2 só vale depois do seu ok, e a demanda Marcação pelo paciente usa esta tela.',
    )

    await aprovarVersaoDaTela(a.admin, v2, AGORA)
    const d = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(d.telasAprovadas).toEqual([v2])
    const textos = (
      await db.mensagemDaIdeia.findMany({
        where: { ideiaId, autor: 'sistema' },
        orderBy: { seq: 'asc' },
      })
    ).map((m) => m.texto)
    expect(textos).toEqual([
      'Tela 2 aprovada na v2.',
      'A demanda Marcação pelo paciente passa a usar a v2 da tela 2.',
    ])
  })
  test('manter com uma antiga entre a aprovada e a proposta leva a aprovada ao Doop (revisão #373)', async () => {
    const doop = new ClienteDoopFalso()
    const { canvasId, telaId, v1, v2 } = await comProposta()
    await db.canvas.update({ where: { id: canvasId }, data: { editor: 'doop' } })
    for (const s of [0, 1, 2, 3]) await sincronizarCanvases(doop, min(s))
    // v2 vira antiga (feita sobre versão desatualizada) e chega a v3 proposta
    await db.versaoDaTela.update({ where: { id: v2 }, data: { estado: 'antiga' } })
    const v3 = await db.versaoDaTela.create({
      data: {
        telaId,
        numero: 3,
        html: '<main>v3 do parceiro</main>',
        autor: 'parceiro',
        resumo: 'v3',
      },
    })
    await sincronizarCanvases(doop, min(4))
    const tela = await db.telaDoCanvas.findUniqueOrThrow({ where: { id: telaId } })
    expect(doop.frames.get(tela.externoId!)!.html).toBe('<main>v3 do parceiro</main>')
    await manterVersaoAprovada(a.admin, v3.id, min(5))
    for (const s of [6, 7]) await sincronizarCanvases(doop, min(s))
    const html = doop.frames.get(tela.externoId!)!.html
    expect(html).not.toContain('Confirmar horário') // a v2 antiga nunca vai
    expect(html).not.toContain('v3 do parceiro')
    const v1Html = (await db.versaoDaTela.findUniqueOrThrow({ where: { id: v1 } })).html
    expect(html).toContain(v1Html.slice(-20))
  })

  test('aprovar e o resultado do desenhar na mesma tela ao mesmo tempo terminam os dois', async () => {
    for (let i = 0; i < 3; i++) {
      a = await prepararAmbiente('admin-aprovar@local.test')
      const { telaId, versaoId } = await cenario(a)
      const t = (await pedir(a))!
      expect(t.finalidade).toBe('desenhar')
      const [r1, r2] = await Promise.allSettled([
        enviar(a, t, {
          tipo: 'turno',
          modelo: 'opus',
          saida: {
            mensagem: 'Fiz a v2.',
            resumo: 'Botão maior',
            mudancas: [{ sinal: '~', texto: 'Botão maior' }],
            html: '<main><button data-doop-id="confirmar">Maior</button></main>',
          },
        }),
        aprovarVersaoDaTela(a.admin, versaoId, AGORA),
      ])
      expect(r1).toEqual({ status: 'fulfilled', value: 'aplicado' })
      // aprovar a v1 vale se veio antes; depois da v2 a regra recusa, nunca um deadlock
      if (r2.status === 'rejected') {
        expect(r2.reason).toBeInstanceOf(ErroDeDominio)
      }
      expect(
        await db.versaoDaTela.count({ where: { telaId, numero: 2, estado: 'proposta' } }),
      ).toBe(1)
    }
  })
})
