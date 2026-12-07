import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import {
  autenticarAtendente,
  proximasDoAtendente,
  type MensagemParaSessao,
} from '@/modules/estudio/atendente-service'
import { NOME_DO_ATENDENTE } from '@/modules/estudio/model'
import { criarIdeia } from '@/modules/estudio/service'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import { criarWorker, type TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import type { Sujeito } from '@/lib/auth/autorizar'
import { limparBanco } from './banco-de-teste'
import {
  AGORA as AGORA_DO_CENARIO,
  ideiaEmConversa,
  min,
  prepararAmbiente,
  type Ambiente,
} from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-12-07T15:00:00.000Z')
let admin: Sujeito
let ideiaId: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-estudio-sessao@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  ideiaId = (
    await criarIdeia(
      admin,
      { origem: 'ideia', texto: 'Agenda online', clienteId: null, projetoId: null },
      AGORA,
    )
  ).ideiaId
})

afterAll(async () => {
  await db.$disconnect()
})

describe('banco da sessão ao vivo', () => {
  test('a resposta ao vivo é única por ideia', async () => {
    await db.respostaAoVivo.create({ data: { ideiaId, estado: 'Pensando…' } })
    await expect(
      db.respostaAoVivo.create({ data: { ideiaId, estado: 'Pensando…' } }),
    ).rejects.toMatchObject({ code: 'P2002' })
  })

  test('a ideia nasce com a sessão desligada e a mensagem aceita passos', async () => {
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
    expect(ideia.sessaoAoVivo).toBe(false)
    expect(ideia.sessaoClaude).toBeNull()
    const m = await db.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'parceiro',
        texto: 'oi',
        passos: [{ rotulo: 'Li X', estado: 'feito' }],
      },
    })
    expect(m.entregueAoAtendenteEm).toBeNull()
  })
})

describe('atendente: próximas mensagens', () => {
  let a: Ambiente
  let atendente: { id: string; token: string }
  let ideia: string

  beforeEach(async () => {
    a = await prepararAmbiente('admin-atendente@local.test')
    atendente = await criarWorker(a.admin, NOME_DO_ATENDENTE)
    ideia = await ideiaEmConversa(a)
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: true } })
  })

  const entrada = (corpo: object, token: string = atendente.token) => ({
    authorization: `Bearer ${token}`,
    contentType: 'application/json',
    contentLength: null,
    corpo: async () => JSON.stringify(corpo),
  })

  type Resposta = { mensagens: MensagemParaSessao[]; fechar: string[]; parar: string[] }
  async function proximas(abertas: string[] = [], esperaMs = 50): Promise<Resposta> {
    const r = await proximasDoAtendente(entrada({ abertas }), 'fabrica', AGORA_DO_CENARIO, esperaMs)
    expect(r.status).toBe(200)
    return r.corpo as Resposta
  }

  test('proximas entrega as duas mensagens do dono em ordem e marca entregues', async () => {
    await db.mensagemDaIdeia.create({
      data: { ideiaId: ideia, autor: 'dono', texto: 'E o horário?', criadaEm: min(-1) },
    })
    const r = await proximas()
    expect(r.mensagens.map((m) => [m.ideiaId, m.texto])).toEqual([
      [ideia, 'Agenda online da Clínica Exemplo'],
      [ideia, 'E o horário?'],
    ])
    const [primeira, segunda] = r.mensagens as [MensagemParaSessao, MensagemParaSessao]
    expect(primeira.abrir).toMatchObject({
      sessaoClaude: null,
      conta: 'fabrica',
      modelo: 'opus',
      autonomia: 'assistido',
      web: false,
      orcamentoUsd: null,
    })
    expect(primeira.abrir!.pacote.painel.decisoesAprovadas).toHaveLength(2)
    expect(primeira.abrir!.pacote.motivo).toBe('mensagem')
    expect(segunda.abrir).toBeNull()
    const dono = await db.mensagemDaIdeia.findMany({ where: { ideiaId: ideia, autor: 'dono' } })
    expect(dono.every((m) => m.entregueAoAtendenteEm !== null)).toBe(true)
    expect(primeira.mensagemId).toBe(dono.find((m) => m.texto === primeira.texto)!.id)
    expect((await proximas()).mensagens).toEqual([])
  })

  test('proximas com a ideia já aberta não manda abrir', async () => {
    const r = await proximas([ideia])
    expect(r.mensagens).toHaveLength(1)
    expect(r.mensagens[0]!.abrir).toBeNull()
    expect(r.fechar).toEqual([])
  })

  test('a sessão guardada na mesma conta volta em abrir para o --resume', async () => {
    await db.ideia.update({
      where: { id: ideia },
      data: { sessaoClaude: 'sessao-1', sessaoConta: 'fabrica' },
    })
    const r = await proximas()
    expect(r.mensagens[0]!.abrir).toMatchObject({ sessaoClaude: 'sessao-1', conta: 'fabrica' })
  })

  test('interruptor desligado põe a ideia em fechar', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: false } })
    const r = await proximas([ideia])
    expect(r).toEqual({ mensagens: [], fechar: [ideia], parar: [] })
    const dono = await db.mensagemDaIdeia.findMany({ where: { ideiaId: ideia, autor: 'dono' } })
    expect(dono.every((m) => m.entregueAoAtendenteEm === null)).toBe(true)
  })

  test('ideia arquivada também sai em fechar', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { estado: 'arquivada' } })
    expect((await proximas([ideia])).fechar).toEqual([ideia])
  })

  test('pedido de parar sai uma vez em parar', async () => {
    await db.mensagemDaIdeia.updateMany({
      where: { ideiaId: ideia },
      data: { entregueAoAtendenteEm: min(-1) },
    })
    await db.respostaAoVivo.create({
      data: { ideiaId: ideia, estado: 'Pensando…', pararPedido: true },
    })
    expect(await proximas([ideia])).toEqual({ mensagens: [], fechar: [], parar: [ideia] })
    expect(await proximas([ideia])).toEqual({ mensagens: [], fechar: [], parar: [] })
    const resposta = await db.respostaAoVivo.findUniqueOrThrow({ where: { ideiaId: ideia } })
    expect(resposta.pararPedido).toBe(false)
  })

  test('worker que não é oficina-estudio recebe 401', async () => {
    const r = await proximasDoAtendente(
      entrada({ abertas: [] }, a.token),
      null,
      AGORA_DO_CENARIO,
      50,
    )
    expect(r.status).toBe(401)
    expect(await autenticarAtendente(`Bearer ${a.token}`)).toBeNull()
    expect(await autenticarAtendente(null)).toBeNull()
  })

  test('autenticar grava o sinal do atendente', async () => {
    expect(await autenticarAtendente(`Bearer ${atendente.token}`, AGORA_DO_CENARIO)).toEqual({
      id: atendente.id,
    })
    const w = await db.workerDaFabrica.findUniqueOrThrow({ where: { id: atendente.id } })
    expect(w.ultimoSinalEm).toEqual(AGORA_DO_CENARIO)
  })

  test('corpo inválido responde 422', async () => {
    const r = await proximasDoAtendente(entrada({ abertas: 'x' }), null, AGORA_DO_CENARIO, 50)
    expect(r.status).toBe(422)
  })

  test('espera vazia responde com listas vazias', async () => {
    await db.mensagemDaIdeia.updateMany({
      where: { ideiaId: ideia },
      data: { entregueAoAtendenteEm: min(-1) },
    })
    const antes = Date.now()
    expect(await proximas([ideia], 50)).toEqual({ mensagens: [], fechar: [], parar: [] })
    expect(Date.now() - antes).toBeGreaterThanOrEqual(40)
  })

  test('ideia ao vivo com atendente no ar não vira turno da fila; com o atendente calado há 61 s vira', async () => {
    const pedir = async () => {
      const r = await pedirTarefa(
        `Bearer ${a.token}`,
        AGORA_DO_CENARIO,
        'planejamento,estudio',
        null,
        'fabrica',
      )
      expect(r.status).toBe(200)
      return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
    }
    const sinal = (ms: number) =>
      db.workerDaFabrica.update({
        where: { id: atendente.id },
        data: { ultimoSinalEm: new Date(AGORA_DO_CENARIO.getTime() - ms) },
      })
    await sinal(10_000)
    expect(await pedir()).toBeNull()
    await sinal(61_000)
    const t = await pedir()
    expect(t).toMatchObject({ finalidade: 'conversar' })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.ideiaId).toBe(ideia)
  })
})
