import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { configurarIdeia, consolidarIdeia, criarIdeia } from '@/modules/estudio/service'
import { obterConsolidacao } from '@/modules/estudio/queries'
import { limparBanco } from './banco-de-teste'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' ? true : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)

let admin: Sujeito
let clinica: string
let portal: string

async function repositorio(projetoId: string, n: number): Promise<string> {
  return (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(7700 + n),
        instalacaoId: BigInt(1),
        nomeCompleto: `exemplo/portal-${n}`,
        urlHtml: `https://github.com/exemplo/portal-${n}`,
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
}

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-consolidar-telas@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  portal = (
    await db.projeto.create({
      data: {
        nome: 'Portal Exemplo',
        nomeNormalizado: 'portal exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  await repositorio(portal, 1)
})

afterAll(async () => {
  await db.$disconnect()
})

/** Ideia em conversa, com decisões, pendência e material no painel. */
async function ideiaEmConversa(
  o: {
    projetoId?: string | null
    clienteId?: string | null
    nivel?: 'aprovar_desenho' | 'vai_sozinho'
  } = {},
): Promise<string> {
  const { ideiaId } = await criarIdeia(
    admin,
    {
      origem: 'ideia',
      texto: 'Agenda online da Clínica Exemplo',
      clienteId: o.clienteId === undefined ? clinica : o.clienteId,
      projetoId: o.projetoId === undefined ? portal : o.projetoId,
    },
    min(-60),
  )
  await configurarIdeia(
    admin,
    ideiaId,
    {
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: o.nivel ?? 'aprovar_desenho',
      escopo: { clientes: [clinica], projetos: [], padroes: false },
      ferramentas: {},
    },
    min(-60),
  )
  const registro = (texto: string, tipo: string, estado: string, bloqueia = false) =>
    db.registroDaIdeia.create({
      data: { ideiaId, tipo, texto, estado, bloqueia, origem: { ref: 'teste' } },
    })
  await registro('Paciente marca pelo celular.', 'decisao', 'aprovada')
  await registro('Retorno só até 30 dias.', 'decisao', 'aprovada')
  await registro('Cobrar taxa de marcação.', 'decisao', 'recusada')
  await registro('Lembrete por SMS.', 'decisao', 'proposta')
  await registro('Quem pode cancelar?', 'pendencia', 'aberta')
  await db.materialDaIdeia.create({
    data: { ideiaId, tipo: 'referencia', titulo: 'Caderno da recepção', origem: { ref: 'x' } },
  })
  return ideiaId
}

const consolidar = (ideiaId: string, extra: Partial<Parameters<typeof consolidarIdeia>[2]> = {}) =>
  consolidarIdeia(
    admin,
    ideiaId,
    { projetoId: null, repositorioId: null, temTela: false, telas: [], ...extra },
    AGORA,
  )

type Estado = 'proposta' | 'aprovada' | 'substituida' | 'antiga' | 'recusada'

/** Canvas da ideia com uma tela por item; cada item é a lista de estados das versões v1..vN. */
async function canvasCom(ideiaId: string, telas: Estado[][]) {
  const canvas = await db.canvas.create({ data: { ideiaId, titulo: 'Agenda online' } })
  const criadas: { telaId: string; versoes: string[] }[] = []
  for (const [i, estados] of telas.entries()) {
    const tela = await db.telaDoCanvas.create({
      data: {
        canvasId: canvas.id,
        nome: `Tela ${i + 1} da agenda`,
        trilha: 'Paciente',
        ordem: i + 1,
      },
    })
    const versoes: string[] = []
    for (const [j, estado] of estados.entries()) {
      versoes.push(
        (
          await db.versaoDaTela.create({
            data: {
              telaId: tela.id,
              numero: j + 1,
              html: `<main>Tela ${i + 1} v${j + 1}</main>`,
              autor: 'parceiro',
              estado,
            },
          })
        ).id,
      )
    }
    criadas.push({ telaId: tela.id, versoes })
  }
  return { canvasId: canvas.id, telas: criadas }
}

describe('consolidar com as telas do Canvas (E10)', () => {
  test('consolidar com 3 telas aprovadas grava telasAprovadas e temTela', async () => {
    const ideiaId = await ideiaEmConversa()
    const c = await canvasCom(ideiaId, [
      ['aprovada'],
      ['substituida', 'aprovada', 'antiga'],
      ['aprovada', 'recusada'],
    ])
    const { demandaId } = await consolidar(ideiaId, {
      temTela: false,
      telas: c.telas.map((t) => t.telaId),
    })
    const d = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(d.temTela).toBe(true)
    expect(d.telasAprovadas).toEqual([
      c.telas[0]!.versoes[0],
      c.telas[1]!.versoes[1],
      c.telas[2]!.versoes[0],
    ])
  })

  test('só as telas escolhidas vão, na ordem do mapa', async () => {
    const ideiaId = await ideiaEmConversa()
    const c = await canvasCom(ideiaId, [['aprovada'], ['proposta'], ['aprovada']])
    const { demandaId } = await consolidar(ideiaId, {
      telas: [c.telas[2]!.telaId, c.telas[0]!.telaId],
    })
    const d = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(d.telasAprovadas).toEqual([c.telas[0]!.versoes[0], c.telas[2]!.versoes[0]])
  })

  test('tela com proposta mais nova bloqueia com o motivo', async () => {
    const ideiaId = await ideiaEmConversa()
    const c = await canvasCom(ideiaId, [['aprovada'], ['aprovada', 'proposta']])
    await expect(consolidar(ideiaId, { telas: c.telas.map((t) => t.telaId) })).rejects.toThrow(
      'A tela 2 tem uma versão esperando você.',
    )
    expect(await db.demanda.count()).toBe(0)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe('explorando')
  })

  test('tela nunca aprovada bloqueia', async () => {
    const ideiaId = await ideiaEmConversa()
    const c = await canvasCom(ideiaId, [['proposta']])
    await expect(consolidar(ideiaId, { telas: [c.telas[0]!.telaId] })).rejects.toThrow(
      'A tela 1 ainda não foi aprovada.',
    )
    expect(await db.demanda.count()).toBe(0)
  })

  test('tela de outro canvas é recusada', async () => {
    const outra = await ideiaEmConversa()
    const c = await canvasCom(outra, [['aprovada']])
    const ideiaId = await ideiaEmConversa()
    await canvasCom(ideiaId, [['aprovada']])
    await expect(consolidar(ideiaId, { telas: [c.telas[0]!.telaId] })).rejects.toThrow(
      'Tela não encontrada.',
    )
    expect(await db.demanda.count()).toBe(0)
  })

  test('sem canvas segue como hoje', async () => {
    const ideiaId = await ideiaEmConversa()
    const { demandaId } = await consolidar(ideiaId, { temTela: true })
    const d = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(d.temTela).toBe(true)
    expect(d.telasAprovadas).toEqual([])
  })

  test('o canvas passa a ter o projeto da demanda', async () => {
    const ideiaId = await ideiaEmConversa()
    const c = await canvasCom(ideiaId, [['aprovada']])
    await consolidar(ideiaId, { telas: [c.telas[0]!.telaId] })
    expect((await db.canvas.findUniqueOrThrow({ where: { id: c.canvasId } })).projetoId).toBe(
      portal,
    )
  })

  test('canvas sem telas escolhidas também fica com o projeto', async () => {
    const ideiaId = await ideiaEmConversa()
    const c = await canvasCom(ideiaId, [['proposta']])
    await consolidar(ideiaId, { temTela: true })
    expect((await db.canvas.findUniqueOrThrow({ where: { id: c.canvasId } })).projetoId).toBe(
      portal,
    )
  })

  test('a folha lista as telas: a aprovada pronta, as outras com o motivo', async () => {
    const ideiaId = await ideiaEmConversa()
    const c = await canvasCom(ideiaId, [['aprovada'], ['aprovada', 'proposta'], ['proposta']])
    const dados = await obterConsolidacao(admin, ideiaId)
    expect(dados!.telas).toEqual([
      { id: c.telas[0]!.telaId, n: 1, nome: 'Tela 1 da agenda', versao: 1, motivo: null },
      {
        id: c.telas[1]!.telaId,
        n: 2,
        nome: 'Tela 2 da agenda',
        versao: null,
        motivo: 'A tela 2 tem uma versão esperando você.',
      },
      {
        id: c.telas[2]!.telaId,
        n: 3,
        nome: 'Tela 3 da agenda',
        versao: null,
        motivo: 'A tela 3 ainda não foi aprovada.',
      },
    ])
  })

  test('sem canvas a folha não tem a seção de telas', async () => {
    const ideiaId = await ideiaEmConversa()
    expect((await obterConsolidacao(admin, ideiaId))!.telas).toBeNull()
  })
})
