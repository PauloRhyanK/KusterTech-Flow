import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import {
  configurarIdeia,
  criarIdeia,
  decidirRegistro,
  liberarWeb,
  resolverPendencia,
  responderNaIdeia,
} from '@/modules/estudio/service'
import { pegarTurnoDaConversa } from '@/modules/estudio/turno'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { criarWorker, type TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)

let admin: Sujeito
let clinica: string
let workerId: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-estudio@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  workerId = (await criarWorker(admin, 'oficina-estudio')).id
})

afterAll(async () => {
  await db.$disconnect()
})

async function ideia(ferramentas: Record<string, string> = {}): Promise<string> {
  const { ideiaId } = await criarIdeia(
    admin,
    { origem: 'ideia', texto: 'Agenda online', clienteId: clinica },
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
      ferramentas: ferramentas as never,
    },
    min(-60),
  )
  return ideiaId
}

/** Um turno do parceiro respondido com `saida`. */
async function turno(saida: unknown, agora: Date = AGORA): Promise<TarefaParaWorker> {
  const t = await pegarTurnoDaConversa(workerId, agora)
  if (t === null) throw new Error('sem turno de conversa')
  const r = await receberResultadoDoTurno(
    workerId,
    {
      idExterno: randomUUID(),
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: 'opus', saida },
    },
    agora,
  )
  expect(r).toBe('aplicado')
  return t
}

const PERGUNTA = {
  mensagem: 'Preciso de você.',
  pergunta: { texto: 'Como o paciente recebe a confirmação?', opcoes: ['WhatsApp', 'E-mail'] },
}

const sem = { opcao: null, ferramentasPedidas: [] }

describe('o dono na conversa', () => {
  test('responder cria a mensagem do dono e a vez passa ao parceiro', async () => {
    const ideiaId = await ideia()
    await turno({ mensagem: 'Oi.' })
    expect(await pegarTurnoDaConversa(workerId, min(1))).toBeNull()
    const { mensagemId } = await responderNaIdeia(
      admin,
      ideiaId,
      { texto: 'Quero marcação pelo celular.', ...sem },
      min(2),
    )
    expect(await db.mensagemDaIdeia.findUniqueOrThrow({ where: { id: mensagemId } })).toMatchObject(
      { autor: 'dono', texto: 'Quero marcação pelo celular.', usuarioId: admin.usuarioId },
    )
    const t = await pegarTurnoDaConversa(workerId, min(3))
    expect(t?.conversa?.motivo).toBe('mensagem')
  })

  test('mensagem vazia sem opção é recusada', async () => {
    const ideiaId = await ideia()
    await expect(responderNaIdeia(admin, ideiaId, { texto: '  ', ...sem })).rejects.toThrow(
      'Escreva uma mensagem.',
    )
  })

  test('opção fora da pergunta é recusada', async () => {
    const ideiaId = await ideia()
    await turno(PERGUNTA)
    await expect(
      responderNaIdeia(admin, ideiaId, { texto: '', opcao: 'SMS', ferramentasPedidas: [] }),
    ).rejects.toThrow('Essa opção não está na última pergunta.')
  })

  test('opção depois de já respondida é recusada', async () => {
    const ideiaId = await ideia()
    await turno(PERGUNTA)
    await responderNaIdeia(admin, ideiaId, { texto: 'Os dois.', ...sem }, min(1))
    await expect(
      responderNaIdeia(admin, ideiaId, { texto: '', opcao: 'WhatsApp', ferramentasPedidas: [] }),
    ).rejects.toThrow('Essa pergunta já foi respondida.')
  })

  test('responder a pergunta resolve a pendência dela', async () => {
    const ideiaId = await ideia()
    await turno(PERGUNTA)
    const { mensagemId } = await responderNaIdeia(
      admin,
      ideiaId,
      { texto: '', opcao: 'WhatsApp', ferramentasPedidas: [] },
      min(1),
    )
    expect(await db.mensagemDaIdeia.findUniqueOrThrow({ where: { id: mensagemId } })).toMatchObject(
      { texto: 'WhatsApp', opcao: 'WhatsApp' },
    )
    expect(
      await db.registroDaIdeia.findFirstOrThrow({ where: { ideiaId, tipo: 'pendencia' } }),
    ).toMatchObject({ estado: 'resolvida', resposta: 'WhatsApp', decididoPorId: admin.usuarioId })
  })

  test('ferramenta pedida em modo auto ou nao é ignorada; em manual fica', async () => {
    const ideiaId = await ideia({ conhecimento: 'manual', demandas_parecidas: 'nao' })
    const { mensagemId } = await responderNaIdeia(admin, ideiaId, {
      texto: 'Consulte.',
      opcao: null,
      ferramentasPedidas: ['conhecimento', 'demandas_parecidas', 'ler_projeto'],
    })
    expect(
      (await db.mensagemDaIdeia.findUniqueOrThrow({ where: { id: mensagemId } }))
        .ferramentasPedidas,
    ).toEqual(['conhecimento'])
    const t = await pegarTurnoDaConversa(workerId, min(1))
    expect(t?.conversa?.ferramentas.liberadas).toEqual(['conhecimento', 'diagramas_e_telas'])
  })

  test('ideia em rascunho não aceita mensagem', async () => {
    const { ideiaId } = await criarIdeia(admin, { origem: 'ideia', texto: 'Rascunho' })
    await expect(responderNaIdeia(admin, ideiaId, { texto: 'Oi', ...sem })).rejects.toThrow(
      'Comece a conversa em "Como vamos trabalhar".',
    )
  })

  test('leitor de outro cliente não escreve na ideia', async () => {
    const ideiaId = await ideia()
    const outro: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: randomUUID() }],
    }
    await expect(responderNaIdeia(outro, ideiaId, { texto: 'Oi', ...sem })).rejects.toThrow()
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, texto: 'Oi' } })).toBe(0)
  })
})

describe('decisões e pendências', () => {
  test('aprovar decisão proposta: aprovada e no próximo pacote em decisoesAprovadas', async () => {
    const ideiaId = await ideia()
    await turno({ mensagem: 'Proponho.', propostas: { decisoes: [{ texto: 'Sem conta.' }] } })
    const d = await db.registroDaIdeia.findFirstOrThrow({ where: { ideiaId, tipo: 'decisao' } })
    await decidirRegistro(admin, d.id, 'aprovar', min(1))
    expect(await db.registroDaIdeia.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({
      estado: 'aprovada',
      decididoPorId: admin.usuarioId,
      decididoEm: min(1),
    })
    await responderNaIdeia(admin, ideiaId, { texto: 'Siga.', ...sem }, min(2))
    const t = await pegarTurnoDaConversa(workerId, min(3))
    expect(t?.conversa?.painel.decisoesAprovadas).toEqual([{ id: d.id, texto: 'Sem conta.' }])
  })

  test('recusar decisão proposta', async () => {
    const ideiaId = await ideia()
    await turno({ mensagem: 'Proponho.', propostas: { decisoes: [{ texto: 'Sem conta.' }] } })
    const d = await db.registroDaIdeia.findFirstOrThrow({ where: { ideiaId, tipo: 'decisao' } })
    await decidirRegistro(admin, d.id, 'recusar', min(1))
    expect((await db.registroDaIdeia.findUniqueOrThrow({ where: { id: d.id } })).estado).toBe(
      'recusada',
    )
  })

  test('aprovar a substituta marca a antiga como substituida', async () => {
    const ideiaId = await ideia()
    await turno({ mensagem: 'Proponho.', propostas: { decisoes: [{ texto: 'Por SMS.' }] } })
    const antiga = await db.registroDaIdeia.findFirstOrThrow({
      where: { ideiaId, tipo: 'decisao' },
    })
    await decidirRegistro(admin, antiga.id, 'aprovar', min(1))
    await responderNaIdeia(admin, ideiaId, { texto: 'Melhor WhatsApp.', ...sem }, min(2))
    await turno(
      {
        mensagem: 'Troco.',
        propostas: { decisoes: [{ texto: 'Por WhatsApp.', substitui: antiga.id }] },
      },
      min(3),
    )
    const nova = await db.registroDaIdeia.findFirstOrThrow({
      where: { ideiaId, tipo: 'decisao', texto: 'Por WhatsApp.' },
    })
    expect(nova.substituiId).toBe(antiga.id)
    await decidirRegistro(admin, nova.id, 'aprovar', min(4))
    expect((await db.registroDaIdeia.findUniqueOrThrow({ where: { id: antiga.id } })).estado).toBe(
      'substituida',
    )
  })

  test('recusar uma decisão aprovada é recusado', async () => {
    const ideiaId = await ideia()
    await turno({ mensagem: 'Proponho.', propostas: { decisoes: [{ texto: 'Sem conta.' }] } })
    const d = await db.registroDaIdeia.findFirstOrThrow({ where: { ideiaId, tipo: 'decisao' } })
    await decidirRegistro(admin, d.id, 'aprovar')
    await expect(decidirRegistro(admin, d.id, 'recusar')).rejects.toThrow(
      'Só uma decisão proposta pode ser aprovada ou recusada.',
    )
  })

  test('registro inexistente e de ideia fora do escopo dão a mesma mensagem', async () => {
    await expect(decidirRegistro(admin, randomUUID(), 'aprovar')).rejects.toThrow(
      'Registro não encontrado.',
    )
    await expect(resolverPendencia(admin, randomUUID())).rejects.toThrow('Registro não encontrado.')
  })

  test('resolver pendência aberta', async () => {
    const ideiaId = await ideia()
    await turno({ mensagem: 'Anotei.', propostas: { pendencias: [{ texto: 'Quem cancela?' }] } })
    const p = await db.registroDaIdeia.findFirstOrThrow({ where: { ideiaId, tipo: 'pendencia' } })
    await resolverPendencia(admin, p.id, min(1))
    expect(await db.registroDaIdeia.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({
      estado: 'resolvida',
      decididoPorId: admin.usuarioId,
    })
    await expect(resolverPendencia(admin, p.id)).rejects.toThrow('Esta pendência já foi resolvida.')
  })
})

describe('pesquisa e navegador', () => {
  test('liberarWeb faz o próximo pacote trazer web: true e é idempotente', async () => {
    const ideiaId = await ideia()
    expect((await pegarTurnoDaConversa(workerId, AGORA))?.conversa?.ferramentas.web).toBe(false)
    await db.turnoDePlanejamento.updateMany({
      data: { encerradoEm: AGORA, falhou: true, tentarDepoisDe: AGORA },
    })
    await liberarWeb(admin, ideiaId, min(1))
    await liberarWeb(admin, ideiaId, min(2))
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).webLiberadaEm).toEqual(
      min(1),
    )
    expect((await pegarTurnoDaConversa(workerId, min(3)))?.conversa?.ferramentas.web).toBe(true)
  })
})
