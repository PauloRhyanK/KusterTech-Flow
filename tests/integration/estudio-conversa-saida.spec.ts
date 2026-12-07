import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { configurarIdeia, criarIdeia } from '@/modules/estudio/service'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import {
  LIMITE_DO_CORPO_DO_TURNO,
  pedirTarefa,
  receberResultadoDoWorker,
} from '@/modules/fabrica-operacao/recepcao'
import { criarWorker, type TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { LIMITE_DO_HTML_NO_PACOTE } from '@/modules/estudio/turno'
import { limparBanco } from './banco-de-teste'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)

let admin: Sujeito
let clinica: string
let workerId: string
let token: string

beforeEach(async () => {
  delete process.env.DOOP_URL_PUBLICA
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-saida@local.test', nome: 'Dono Exemplo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  const w = await criarWorker(admin, 'oficina-saida')
  workerId = w.id
  token = w.token
})

afterAll(async () => {
  await db.$disconnect()
})

type Config = Parameters<typeof configurarIdeia>[2]

async function ideiaEmConversa(ferramentas: Config['ferramentas'] = {}): Promise<string> {
  const { ideiaId } = await criarIdeia(
    admin,
    { origem: 'ideia', texto: 'Portal Exemplo', clienteId: clinica },
    min(-60),
  )
  await configurarIdeia(
    admin,
    ideiaId,
    {
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: 'aprovar_desenho',
      escopo: { clientes: [clinica], projetos: [], padroes: false },
      ferramentas,
    },
    min(-60),
  )
  return ideiaId
}

async function pedir(agora: Date = AGORA): Promise<TarefaParaWorker> {
  const r = await pedirTarefa(`Bearer ${token}`, agora, 'planejamento,estudio')
  const t = (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
  expect(t?.finalidade).toBe('conversar')
  return t!
}

const responder = (
  t: TarefaParaWorker,
  saida: unknown,
  arquivos?: Record<string, string>,
  agora: Date = AGORA,
) =>
  receberResultadoDoTurno(
    workerId,
    {
      idExterno: randomUUID(),
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: 'opus', saida, ...(arquivos ? { arquivos } : {}) },
    },
    agora,
  )

const tela = (nome: string, arquivo: string, resumo = 'Primeira versão') => ({
  nome,
  trilha: 'Paciente',
  arquivo,
  resumo,
})

const DUAS_TELAS = {
  mensagem: 'Desenhei duas telas.',
  propostas: {
    telas: [
      tela('Escolher horário', 'saida/telas/escolher-horario.html'),
      { ...tela('Confirmar', 'saida/telas/confirmar.html'), formato: 'celular' },
    ],
  },
}
const ARQUIVOS = {
  'saida/telas/escolher-horario.html': '<main>Horários</main>',
  'saida/telas/confirmar.html': '<main>Confirmar</main>',
}

describe('a conversa entrega telas e diagramas (E9)', () => {
  test('resposta com 2 telas abre o canvas com a v1 de cada', async () => {
    const ideiaId = await ideiaEmConversa()
    const t = await pedir()
    expect(t.conversa?.ferramentas.liberadas).toContain('diagramas_e_telas')
    expect(t.conversa?.canvas).toBeNull()
    expect(await responder(t, DUAS_TELAS, ARQUIVOS)).toBe('aplicado')

    const canvas = await db.canvas.findUniqueOrThrow({
      where: { ideiaId },
      include: { telas: { orderBy: { ordem: 'asc' }, include: { versoes: true } } },
    })
    expect(canvas.titulo).toBe('Portal Exemplo')
    expect(
      canvas.telas.map((x) => [x.nome, x.trilha, x.largura, x.versoes.map((v) => v.numero)]),
    ).toEqual([
      ['Escolher horário', 'Paciente', 1440, [1]],
      ['Confirmar', 'Paciente', 390, [1]],
    ])
    expect(canvas.telas[0]!.versoes[0]).toMatchObject({
      autor: 'conversa',
      estado: 'proposta',
      html: '<main>Horários</main>',
      resumo: 'Primeira versão',
    })
    const msg = await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId, autor: 'parceiro' } })
    expect(msg.ferramentas).toEqual([
      {
        nome: 'diagramas_e_telas',
        resumo: 'Telas e diagramas desta resposta',
        fontes: [],
        desenhos: { telas: 2, diagramas: [] },
      },
    ])
  })

  test('o pacote seguinte leva as telas do canvas', async () => {
    const ideiaId = await ideiaEmConversa()
    await responder(await pedir(), DUAS_TELAS, ARQUIVOS)
    await db.mensagemDaIdeia.create({
      data: { ideiaId, autor: 'dono', texto: 'Ajuste o confirmar.', criadaEm: min(1) },
    })
    const t = await pedir(min(2))
    expect(t.conversa?.canvas?.telas.map((x) => [x.nome, x.trilha])).toEqual([
      ['Escolher horário', 'Paciente'],
      ['Confirmar', 'Paciente'],
    ])
  })

  test('tela de mesmo nome ganha v2 proposta e a v1 proposta vira antiga', async () => {
    const ideiaId = await ideiaEmConversa()
    await responder(await pedir(), DUAS_TELAS, ARQUIVOS)
    await db.mensagemDaIdeia.create({
      data: { ideiaId, autor: 'dono', texto: 'Botão maior.', criadaEm: min(1) },
    })
    const t = await pedir(min(2))
    const r = await responder(
      t,
      {
        mensagem: 'Aumentei o botão.',
        propostas: { telas: [tela('CONFIRMAR', 'saida/telas/confirmar.html', 'Botão maior')] },
      },
      { 'saida/telas/confirmar.html': '<main><button>Confirmar</button></main>' },
      min(3),
    )
    expect(r).toBe('aplicado')
    const versoes = await db.versaoDaTela.findMany({
      where: { tela: { nome: 'Confirmar' } },
      orderBy: { numero: 'asc' },
    })
    expect(versoes.map((v) => [v.numero, v.estado, v.resumo])).toEqual([
      [1, 'antiga', 'Primeira versão'],
      [2, 'proposta', 'Botão maior'],
    ])
    expect(versoes[1]!.baseId).toBe(versoes[0]!.id)
    expect(await db.telaDoCanvas.count()).toBe(2)
  })

  test('diagrama vira material com html', async () => {
    const ideiaId = await ideiaEmConversa()
    await responder(
      await pedir(),
      {
        mensagem: 'Fiz o fluxo.',
        propostas: {
          materiais: [
            {
              titulo: 'Fluxo do agendamento',
              tipo: 'diagrama',
              arquivo: 'saida/diagramas/fluxo.html',
              resumo: 'Do pedido à confirmação',
            },
          ],
        },
      },
      { 'saida/diagramas/fluxo.html': '<svg>fluxo</svg>' },
    )
    const material = await db.materialDaIdeia.findFirstOrThrow({ where: { ideiaId } })
    expect(material).toMatchObject({
      tipo: 'diagrama',
      titulo: 'Fluxo do agendamento',
      html: '<svg>fluxo</svg>',
    })
    const msg = await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId, autor: 'parceiro' } })
    expect(msg.ferramentas).toEqual([
      {
        nome: 'diagramas_e_telas',
        resumo: 'Telas e diagramas desta resposta',
        fontes: [],
        desenhos: {
          telas: 0,
          diagramas: [{ materialId: material.id, titulo: 'Fluxo do agendamento' }],
        },
      },
    ])
    expect(await db.canvas.count()).toBe(0)
  })

  test("ideia com a ferramenta em 'nao' descarta telas e diagramas", async () => {
    const ideiaId = await ideiaEmConversa({ diagramas_e_telas: 'nao' })
    const t = await pedir()
    expect(t.conversa?.ferramentas.liberadas).not.toContain('diagramas_e_telas')
    const r = await responder(
      t,
      {
        ...DUAS_TELAS,
        propostas: {
          ...DUAS_TELAS.propostas,
          materiais: [{ titulo: 'Fluxo', tipo: 'diagrama', arquivo: 'saida/diagramas/fluxo.html' }],
        },
      },
      { ...ARQUIVOS, 'saida/diagramas/fluxo.html': '<svg/>' },
    )
    expect(r).toBe('aplicado')
    expect(await db.canvas.count()).toBe(0)
    expect(await db.materialDaIdeia.count({ where: { ideiaId } })).toBe(0)
    const msg = await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId, autor: 'parceiro' } })
    expect(msg.texto).toBe('Desenhei duas telas.')
    expect(msg.ferramentas).toEqual([])
  })

  test('desligada depois de o turno começar também descarta', async () => {
    const ideiaId = await ideiaEmConversa()
    const t = await pedir()
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
    await db.ideia.update({
      where: { id: ideiaId },
      data: { ferramentas: { ...(ideia.ferramentas as object), diagramas_e_telas: 'nao' } },
    })
    expect(await responder(t, DUAS_TELAS, ARQUIVOS)).toBe('aplicado')
    expect(await db.canvas.count()).toBe(0)
  })

  test('o evento guarda o resumo dos arquivos, não o HTML', async () => {
    await ideiaEmConversa()
    await responder(await pedir(), DUAS_TELAS, ARQUIVOS)
    const evento = await db.eventoOperacional.findFirstOrThrow({
      where: { tipo: 'resultado_do_turno' },
    })
    expect(JSON.stringify(evento.dados)).not.toContain('<main>Horários</main>')
  })

  test('corpo maior só para o turno com a ferramenta liberada', async () => {
    const grande = '<main>' + 'a'.repeat(200_000) + '</main>'
    const envio = () => {
      const bruto = JSON.stringify({
        idExterno: randomUUID(),
        geracao: 1,
        resultado: {
          tipo: 'turno',
          modelo: 'opus',
          saida: DUAS_TELAS,
          arquivos: { ...ARQUIVOS, 'saida/telas/escolher-horario.html': grande },
        },
      })
      expect(Buffer.byteLength(bruto)).toBeGreaterThan(LIMITE_DO_CORPO_DO_TURNO)
      return {
        authorization: `Bearer ${token}`,
        contentType: 'application/json',
        contentLength: String(Buffer.byteLength(bruto)),
        corpo: async () => bruto,
      }
    }
    await ideiaEmConversa()
    const com = await pedir()
    expect((await receberResultadoDoWorker(com.execucaoId, envio(), AGORA)).status).toBe(200)
    expect(await db.versaoDaTela.count({ where: { html: grande } })).toBe(1)

    await ideiaEmConversa({ diagramas_e_telas: 'nao' })
    const sem = await pedir(min(1))
    expect((await receberResultadoDoWorker(sem.execucaoId, envio(), min(1))).status).toBe(413)
  })

  describe('a edição do dono no Doop vence (decisão 14)', () => {
    async function comEdicaoDoDono() {
      const ideiaId = await ideiaEmConversa()
      await responder(await pedir(), DUAS_TELAS, ARQUIVOS)
      const tela = await db.telaDoCanvas.findFirstOrThrow({ where: { nome: 'Confirmar' } })
      await db.versaoDaTela.updateMany({ where: { telaId: tela.id }, data: { estado: 'antiga' } })
      await db.versaoDaTela.create({
        data: {
          telaId: tela.id,
          numero: 2,
          html: '<main>Confirmar do dono</main>',
          autor: 'dono_no_doop',
          estado: 'proposta',
          resumo: 'Editada no Doop',
        },
      })
      await db.mensagemDaIdeia.create({
        data: { ideiaId, autor: 'dono', texto: 'Mude o botão.', criadaEm: min(1) },
      })
      return { ideiaId, tela, t: await pedir(min(2)) }
    }
    const mudanca = (sobre?: number) => ({
      mensagem: 'Mudei o botão.',
      propostas: {
        telas: [{ ...tela('Confirmar', 'saida/telas/confirmar.html', 'Botão maior'), sobre }],
      },
    })
    const novo = { 'saida/telas/confirmar.html': '<main>Confirmar do parceiro</main>' }

    test('o pacote leva o HTML atual de cada tela e a versão', async () => {
      const { t } = await comEdicaoDoDono()
      const confirmar = t.conversa?.canvas?.telas.find((x) => x.nome === 'Confirmar')
      expect(confirmar).toMatchObject({ versao: 2, html: '<main>Confirmar do dono</main>' })
    })

    test('versão da conversa feita sem a edição do dono entra antiga com a nota', async () => {
      const { tela: confirmar, t } = await comEdicaoDoDono()
      expect(await responder(t, mudanca(), novo, min(3))).toBe('aplicado')
      const versoes = await db.versaoDaTela.findMany({
        where: { telaId: confirmar.id },
        orderBy: { numero: 'asc' },
      })
      expect(versoes.map((v) => [v.numero, v.autor, v.estado])).toEqual([
        [1, 'conversa', 'antiga'],
        [2, 'dono_no_doop', 'proposta'],
        [3, 'conversa', 'antiga'],
      ])
      expect(versoes[2]!.observacao).toBe(
        'Feita sobre uma versão desatualizada: o dono editou a tela no Doop (v2). O parceiro precisa refazer sobre ela.',
      )
    })

    test('versão feita sobre a edição do dono entra proposta', async () => {
      const { tela: confirmar, t } = await comEdicaoDoDono()
      await responder(t, mudanca(2), novo, min(3))
      const versoes = await db.versaoDaTela.findMany({
        where: { telaId: confirmar.id },
        orderBy: { numero: 'asc' },
      })
      expect(versoes.map((v) => [v.numero, v.estado])).toEqual([
        [1, 'antiga'],
        [2, 'antiga'],
        [3, 'proposta'],
      ])
      expect(versoes[2]!.baseId).toBe(versoes[1]!.id)
    })

    test('dois turnos desatualizados seguidos não passam por cima do dono; o terceiro, sobre ele, entra', async () => {
      const { ideiaId, tela: confirmar, t } = await comEdicaoDoDono()
      await responder(t, mudanca(), novo, min(3))
      // 2º turno: o pacote ainda manda a v2 do dono como vigente (nunca a v3 antiga do parceiro)
      await db.mensagemDaIdeia.create({
        data: { ideiaId, autor: 'dono', texto: 'De novo.', criadaEm: min(4) },
      })
      const t2 = await pedir(min(5))
      expect(t2.conversa?.canvas?.telas.find((x) => x.nome === 'Confirmar')).toMatchObject({
        versao: 2,
        html: '<main>Confirmar do dono</main>',
      })
      await responder(t2, mudanca(3), novo, min(6))
      const estados = async () =>
        (
          await db.versaoDaTela.findMany({
            where: { telaId: confirmar.id },
            orderBy: { numero: 'asc' },
          })
        ).map((v) => [v.numero, v.autor, v.estado])
      expect(await estados()).toEqual([
        [1, 'conversa', 'antiga'],
        [2, 'dono_no_doop', 'proposta'],
        [3, 'conversa', 'antiga'],
        [4, 'conversa', 'antiga'],
      ])
      // 3º turno, feito sobre a versão do dono
      await db.mensagemDaIdeia.create({
        data: { ideiaId, autor: 'dono', texto: 'Agora sobre a minha.', criadaEm: min(7) },
      })
      const t3 = await pedir(min(8))
      expect(t3.conversa?.canvas?.telas.find((x) => x.nome === 'Confirmar')?.versao).toBe(2)
      await responder(t3, mudanca(2), novo, min(9))
      expect(await estados()).toEqual([
        [1, 'conversa', 'antiga'],
        [2, 'dono_no_doop', 'antiga'],
        [3, 'conversa', 'antiga'],
        [4, 'conversa', 'antiga'],
        [5, 'conversa', 'proposta'],
      ])
      const v5 = await db.versaoDaTela.findFirstOrThrow({
        where: { telaId: confirmar.id, numero: 5 },
      })
      const v2 = await db.versaoDaTela.findFirstOrThrow({
        where: { telaId: confirmar.id, numero: 2 },
      })
      expect(v5.baseId).toBe(v2.id)
    })
  })

  test('HTML grande no pacote vai cortado', async () => {
    const ideiaId = await ideiaEmConversa()
    const grande = '<main>' + 'a'.repeat(40_000) + '</main>'
    await responder(await pedir(), DUAS_TELAS, {
      ...ARQUIVOS,
      'saida/telas/escolher-horario.html': grande,
    })
    await db.mensagemDaIdeia.create({
      data: { ideiaId, autor: 'dono', texto: 'Segue.', criadaEm: min(1) },
    })
    const telas = (await pedir(min(2))).conversa!.canvas!.telas
    expect(telas[0]!.html.length).toBe(LIMITE_DO_HTML_NO_PACOTE)
    expect(telas[0]!.htmlCortado).toBe(true)
    expect(telas[1]).toMatchObject({ html: '<main>Confirmar</main>', htmlCortado: false })
  })
})

describe('resposta do parceiro fora do formato', () => {
  test('null nos opcionais e resumo de tela longo não derrubam a resposta', async () => {
    const ideiaId = await ideiaEmConversa()
    const t = await pedir()
    const saida = {
      mensagem: 'Desenhei a tela.',
      pergunta: null,
      especialista: null,
      propostas: {
        decisoes: [{ texto: 'Visão diária', substitui: null, ref: null }],
        telas: [tela('Contatos', 'saida/telas/escolher-horario.html', 'r'.repeat(300))],
      },
    }
    expect(await responder(t, saida, ARQUIVOS)).toBe('aplicado')
    const msg = await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId, autor: 'parceiro' } })
    expect(msg.texto).toBe('Desenhei a tela.')
  })

  test('resposta recusada grava qual campo quebrou', async () => {
    await ideiaEmConversa()
    const t = await pedir()
    await responder(t, { mensagem: '' })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t.execucaoId } })
    expect(turno.falhou).toBe(true)
    expect((turno.resultado as { motivo: string }).motivo).toMatch(
      /^a resposta do agente não está no formato pedido \(mensagem: /,
    )
  })
})
