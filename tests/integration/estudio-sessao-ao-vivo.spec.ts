import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import {
  autenticarAtendente,
  eventosDoAtendente,
  fecharRespostaDoAtendente,
  ferramentaDaSessao,
  proximasDoAtendente,
  type MensagemParaSessao,
} from '@/modules/estudio/atendente-service'
import { NOME_DO_ATENDENTE } from '@/modules/estudio/model'
import { obterConversa, respostaAoVivoDaIdeia } from '@/modules/estudio/queries'
import {
  criarIdeia,
  definirSessaoAoVivo,
  pedirParada,
  retomarAoVivo,
} from '@/modules/estudio/service'
import { GET as aoVivoSse } from '@/app/api/estudio/ideias/[id]/ao-vivo/route'
import { POST as pararRota } from '@/app/api/estudio/ideias/[id]/parar/route'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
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

const sessao = vi.hoisted(() => ({ atual: null as { sujeito: Sujeito } | null }))
vi.mock('@/lib/auth/sessao', () => ({ obterSessao: async () => sessao.atual }))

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

describe('atendente: eventos, ferramentas e fechar', () => {
  let a: Ambiente
  let atendente: { id: string; token: string }
  let ideia: string
  const T0 = AGORA_DO_CENARIO
  const seg = (n: number) => new Date(T0.getTime() + n * 1_000)
  const TOKEN = 'ghp_' + 'ficticio0'.repeat(4)

  beforeEach(async () => {
    a = await prepararAmbiente('admin-atendente-ferramentas@local.test')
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
  const eventos = async (lista: object[], agora = T0) => {
    const r = await eventosDoAtendente(entrada({ ideiaId: ideia, eventos: lista }), agora)
    expect(r.status).toBe(200)
    return r.corpo as { parar: boolean }
  }
  const ferramenta = async (nome: string, dados: object, agora = T0) => {
    const r = await ferramentaDaSessao(entrada({ ideiaId: ideia, nome, entrada: dados }), agora)
    return r
  }
  const fechar = (corpo: object, agora = seg(30)) =>
    fecharRespostaDoAtendente(
      entrada({
        ideiaId: ideia,
        sessaoClaude: 'sessao-1',
        conta: 'fabrica',
        modelo: 'opus',
        ...corpo,
      }),
      agora,
    )
  const aoVivo = () => db.respostaAoVivo.findUnique({ where: { ideiaId: ideia } })

  test('eventos somam o texto e sobem a versão', async () => {
    expect(
      await eventos([
        { tipo: 'estado', rotulo: 'Pensando…' },
        { tipo: 'texto', trecho: 'Olá, ' },
      ]),
    ).toEqual({
      parar: false,
    })
    await eventos([
      { tipo: 'texto', trecho: 'mundo' },
      { tipo: 'passo', rotulo: 'Lendo o caderno', estado: 'em_curso' },
    ])
    await eventos([{ tipo: 'passo', rotulo: 'Lendo o caderno', estado: 'feito' }], seg(5))
    const r = await aoVivo()
    expect(r).toMatchObject({
      estado: 'Pensando…',
      texto: 'Olá, mundo',
      versao: 3,
      passos: [{ rotulo: 'Lendo o caderno', estado: 'feito' }],
      iniciadaEm: T0,
      ultimoEventoEm: seg(5),
    })
    // o pedido de parar volta uma vez na resposta dos eventos
    await db.respostaAoVivo.update({ where: { ideiaId: ideia }, data: { pararPedido: true } })
    expect(await eventos([{ tipo: 'estado', rotulo: 'Parando' }])).toEqual({ parar: true })
    expect(await eventos([{ tipo: 'estado', rotulo: 'Parando' }])).toEqual({ parar: false })
  })

  test('propor_decisao cria proposta no painel na hora', async () => {
    const r = await ferramenta('propor_decisao', { texto: 'Lembrete por WhatsApp um dia antes.' })
    expect(r.status).toBe(200)
    const { resultado } = r.corpo as { resultado: { decisaoId: string; estado: string } }
    expect(resultado.estado).toBe('proposta')
    const d = await db.registroDaIdeia.findUniqueOrThrow({ where: { id: resultado.decisaoId } })
    expect(d).toMatchObject({ tipo: 'decisao', estado: 'proposta', ideiaId: ideia })
    expect((await aoVivo())!.passos).toEqual([
      { rotulo: 'Propôs a decisão "Lembrete por WhatsApp um dia antes."', estado: 'feito' },
    ])
    // repetida: erro ao agente, nada novo no painel
    expect(
      (await ferramenta('propor_decisao', { texto: 'Lembrete por WhatsApp um dia antes.' })).corpo,
    ).toEqual({
      erro: 'Essa decisão já está no painel.',
    })
  })

  test('gravar_tela publica a v1 e a segunda chamada vira v2', async () => {
    const tela = {
      nome: 'Agenda do dia',
      trilha: 'Recepção',
      html: '<main>v1</main>',
      resumo: 'Lista do dia',
    }
    const v1 = await ferramenta('gravar_tela', tela)
    expect(v1.corpo).toMatchObject({ resultado: { versao: 1 } })
    const v2 = await ferramenta('gravar_tela', {
      ...tela,
      html: '<main>v2</main>',
      resumo: 'Com filtro',
    })
    expect(v2.corpo).toMatchObject({ resultado: { versao: 2 } })
    const telas = await db.telaDoCanvas.findMany({
      where: { canvas: { ideiaId: ideia } },
      include: { versoes: { orderBy: { numero: 'asc' } } },
    })
    expect(telas).toHaveLength(1)
    expect(telas[0]!.versoes.map((v) => [v.numero, v.html, v.autor])).toEqual([
      [1, '<main>v1</main>', 'conversa'],
      [2, '<main>v2</main>', 'conversa'],
    ])
    expect(((await aoVivo())!.passos as { rotulo: string }[]).map((p) => p.rotulo)).toEqual([
      'Publicou no Canvas: Agenda do dia',
      'Publicou no Canvas: Agenda do dia (v2)',
    ])
  })

  test('ler_material devolve o arquivo do pacote', async () => {
    const pacote = await db.pacoteDaIdeia.create({
      data: {
        ideiaId: ideia,
        titulo: 'cais.zip',
        criadoPorId: a.admin.usuarioId,
        naoEntraram: [],
        estado: 'ativo',
      },
    })
    const fonte = await db.fonteDeConhecimento.create({
      data: {
        titulo: 'cais/regras.md',
        tipo: 'documento',
        ideiaId: ideia,
        pacoteId: pacote.id,
        caminho: 'cais/regras.md',
        estado: 'disponivel',
        criadaPorId: a.admin.usuarioId,
        revisoes: {
          create: {
            numero: 1,
            hash: 'h-sessao-regras',
            tamanho: 10,
            mime: 'text/markdown',
            fragmentos: { create: [{ ordem: 0, texto: '# Regras\nRetorno em 30 dias.' }] },
          },
        },
      },
    })
    const r = await ferramenta('ler_material', {
      caminhos: [{ pacoteId: pacote.id, caminho: 'cais/regras.md' }],
    })
    expect(r.status).toBe(200)
    const ref = `fonte:${fonte.id}#cais/regras.md`
    expect(r.corpo).toEqual({
      resultado: {
        ferramenta: 'ler_material',
        arquivos: [
          {
            caminho: 'cais/regras.md',
            texto: '# Regras\nRetorno em 30 dias.',
            cortado: false,
            ref,
          },
        ],
      },
    })
    expect((await aoVivo())!.passos).toEqual([
      { rotulo: 'Leu cais/regras.md', estado: 'feito', refs: [ref] },
    ])
    // a decisão desta resposta pode citar o que foi lido
    const d = await ferramenta('propor_decisao', { texto: 'Retorno em 30 dias.', ref })
    const { decisaoId } = (d.corpo as { resultado: { decisaoId: string } }).resultado
    expect(
      (await db.registroDaIdeia.findUniqueOrThrow({ where: { id: decisaoId } })).origem,
    ).toMatchObject({
      ref,
    })
  })

  test('dado inválido volta erro e não grava', async () => {
    const antes = await db.registroDaIdeia.count({ where: { ideiaId: ideia } })
    const r = await ferramenta('perguntar', { texto: 'Qual?', opcoes: ['a', 'b', 'c', 'd', 'e'] })
    expect(r.status).toBe(200)
    expect(r.corpo).toHaveProperty('erro')
    expect((await ferramenta('apagar_tudo', {})).corpo).toEqual({
      erro: 'Ferramenta desconhecida: apagar_tudo.',
    })
    expect(
      (await ferramenta('gravar_tela', { nome: 'X', trilha: 'Y', resumo: 'Z' })).corpo,
    ).toHaveProperty('erro')
    expect(await aoVivo()).toBeNull()
    expect(await db.registroDaIdeia.count({ where: { ideiaId: ideia } })).toBe(antes)
    expect(await db.canvas.count({ where: { ideiaId: ideia } })).toBe(0)
  })

  test('fechar grava a mensagem com passos e pergunta, o turno de gasto e a sessão na ideia, e apaga a resposta ao vivo', async () => {
    const entregue = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId: ideia, autor: 'dono' },
      orderBy: { seq: 'desc' },
    })
    await db.mensagemDaIdeia.update({
      where: { id: entregue.id },
      data: { entregueAoAtendenteEm: T0 },
    })
    // escrita depois: ainda não entregue, a reserva lê depois do ateSeq
    await db.mensagemDaIdeia.create({
      data: { ideiaId: ideia, autor: 'dono', texto: 'E o sábado?' },
    })
    await eventos([
      { tipo: 'estado', rotulo: 'Pensando…' },
      { tipo: 'texto', trecho: 'rascunho' },
    ])
    await ferramenta('propor_decisao', { texto: 'Agenda abre às 7h.' })
    await ferramenta('perguntar', {
      texto: 'Atende sábado?',
      opcoes: ['Sim', 'Não'],
      bloqueia: true,
    })
    const r = await fechar({ texto: 'Proponho abrir às 7h.', custoUsd: 0.12, tokens: 3400 })
    expect(r.status).toBe(200)
    const { mensagemId, continuar } = r.corpo as { mensagemId: string; continuar: boolean }
    expect(continuar).toBe(false)
    const m = await db.mensagemDaIdeia.findUniqueOrThrow({ where: { id: mensagemId } })
    expect(m).toMatchObject({
      autor: 'parceiro',
      texto: 'Proponho abrir às 7h.',
      passos: [
        { rotulo: 'Propôs a decisão "Agenda abre às 7h."', estado: 'feito' },
        { rotulo: 'Perguntou: "Atende sábado?"', estado: 'feito' },
      ],
      pergunta: { texto: 'Atende sábado?', opcoes: ['Sim', 'Não'], bloqueia: true },
      criadaEm: seg(30),
    })
    const pendencia = await db.registroDaIdeia.findFirstOrThrow({
      where: { ideiaId: ideia, tipo: 'pendencia', texto: 'Atende sábado?' },
    })
    expect(pendencia).toMatchObject({
      estado: 'aberta',
      bloqueia: true,
      origem: { pergunta: mensagemId },
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: m.turnoId! } })
    expect(turno).toMatchObject({
      ideiaId: ideia,
      finalidade: 'conversar',
      motivo: 'mensagem',
      resultado: { tipo: 'turno', modelo: 'opus', via: 'sessao', continuar: false },
      iniciadoEm: T0,
      encerradoEm: seg(30),
      tokens: 3400,
      conta: 'fabrica',
      modelo: 'opus',
      workerId: atendente.id,
      ateSeq: entregue.seq,
    })
    expect(Number(turno.custoUsd)).toBeCloseTo(0.12)
    const i = await db.ideia.findUniqueOrThrow({ where: { id: ideia } })
    expect(i).toMatchObject({ sessaoClaude: 'sessao-1', sessaoConta: 'fabrica' })
    expect(await aoVivo()).toBeNull()
  })

  test('fechar em Autônomo sem pergunta que bloqueia manda continuar', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { autonomiaDoPlanejamento: 'autonomo' } })
    const r = await fechar({ texto: 'Sigo com a agenda.' })
    expect(r.corpo).toMatchObject({ continuar: true })
    const comErro = await fechar({ texto: 'Parcial', erro: 'caiu' })
    expect(comErro.corpo).toMatchObject({ continuar: false })
  })

  test('fechar com erro guarda o texto parcial com a nota', async () => {
    await eventos([{ tipo: 'texto', trecho: 'Comecei a' }])
    const r = await fechar({ texto: 'Comecei a ver', erro: 'o processo caiu' })
    const m = await db.mensagemDaIdeia.findUniqueOrThrow({
      where: { id: (r.corpo as { mensagemId: string }).mensagemId },
    })
    expect(m.texto).toBe('Comecei a ver\n\n_Parei aqui por um erro: o processo caiu._')
  })

  test('resposta órfã vira mensagem com a nota de erro', async () => {
    await eventos([
      { tipo: 'texto', trecho: 'Estava no meio' },
      { tipo: 'passo', rotulo: 'Lendo', estado: 'em_curso' },
    ])
    await eventos([{ tipo: 'texto', trecho: 'Nova resposta' }], seg(121))
    const m = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId: ideia, autor: 'parceiro' },
      orderBy: { seq: 'desc' },
    })
    expect(m.texto).toBe(
      'Estava no meio\n\n_Parei aqui por um erro: o parceiro parou de responder._',
    )
    expect(m.passos).toEqual([{ rotulo: 'Lendo', estado: 'erro' }])
    expect(m.turnoId).toBeNull()
    expect(await aoVivo()).toMatchObject({
      texto: 'Nova resposta',
      versao: 1,
      iniciadaEm: seg(121),
    })
  })

  test('ideia arquivada: ferramenta e fechar respondem 409 e não gravam', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { estado: 'arquivada' } })
    const antes = await db.registroDaIdeia.count({ where: { ideiaId: ideia } })
    const f = await ferramenta('propor_decisao', { texto: 'Nada' })
    expect(f).toEqual({ status: 409, corpo: { erro: 'ideia_fechada' } })
    const r = await fechar({ texto: 'Nada' })
    expect(r).toEqual({ status: 409, corpo: { erro: 'ideia_fechada' } })
    expect(await db.registroDaIdeia.count({ where: { ideiaId: ideia } })).toBe(antes)
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId: ideia, autor: 'parceiro' } })).toBe(0)
    expect(await db.turnoDePlanejamento.count({ where: { ideiaId: ideia } })).toBe(0)
    expect(await eventos([{ tipo: 'texto', trecho: 'x' }])).toEqual({ parar: true })
    expect(await aoVivo()).toBeNull()
  })

  test('texto da resposta é mascarado', async () => {
    await eventos([{ tipo: 'texto', trecho: `a chave ${TOKEN.slice(0, 10)}` }])
    await eventos([{ tipo: 'texto', trecho: `${TOKEN.slice(10)} vazou` }])
    expect((await aoVivo())!.texto).toBe('a chave [segredo omitido] vazou')
    const d = await ferramenta('propor_decisao', { texto: `Usar ${TOKEN}` })
    const { decisaoId } = (d.corpo as { resultado: { decisaoId: string } }).resultado
    expect((await db.registroDaIdeia.findUniqueOrThrow({ where: { id: decisaoId } })).texto).toBe(
      'Usar [segredo omitido]',
    )
    const r = await fechar({ texto: `Use ${TOKEN}`, erro: `token ${TOKEN}` })
    const m = await db.mensagemDaIdeia.findUniqueOrThrow({
      where: { id: (r.corpo as { mensagemId: string }).mensagemId },
    })
    expect(m.texto).toBe(
      'Use [segredo omitido]\n\n_Parei aqui por um erro: token [segredo omitido]._',
    )
    expect(JSON.stringify(m.passos)).not.toContain(TOKEN)
  })

  test('só o atendente usa as rotas', async () => {
    const outro = (corpo: object) => entrada(corpo, a.token)
    expect((await eventosDoAtendente(outro({ ideiaId: ideia, eventos: [] }), T0)).status).toBe(401)
    expect(
      (await ferramentaDaSessao(outro({ ideiaId: ideia, nome: 'perguntar', entrada: {} }), T0))
        .status,
    ).toBe(401)
    expect(
      (
        await fecharRespostaDoAtendente(
          outro({ ideiaId: ideia, texto: 'x', sessaoClaude: 's', conta: 'c', modelo: 'm' }),
          T0,
        )
      ).status,
    ).toBe(401)
  })
})

describe('sessão ao vivo: interruptor, parar, retomar e SSE', () => {
  let a: Ambiente
  let atendente: { id: string; token: string }
  let ideia: string
  const T0 = AGORA_DO_CENARIO
  const seg = (n: number) => new Date(T0.getTime() + n * 1_000)

  beforeEach(async () => {
    a = await prepararAmbiente('admin-ao-vivo-tela@local.test')
    atendente = await criarWorker(a.admin, NOME_DO_ATENDENTE)
    ideia = await ideiaEmConversa(a)
    sessao.atual = { sujeito: a.admin }
  })

  const sinal = (quando: Date) =>
    db.workerDaFabrica.update({ where: { id: atendente.id }, data: { ultimoSinalEm: quando } })
  const proximas = async (abertas: string[]) => {
    const r = await proximasDoAtendente(
      {
        authorization: `Bearer ${atendente.token}`,
        contentType: 'application/json',
        contentLength: null,
        corpo: async () => JSON.stringify({ abertas }),
      },
      'fabrica',
      T0,
      50,
    )
    return r.corpo as { mensagens: MensagemParaSessao[]; fechar: string[]; parar: string[] }
  }

  test('definirSessaoAoVivo exige permissão e liga o interruptor', async () => {
    const semPapel: Sujeito = { usuarioId: a.admin.usuarioId, papeis: [] }
    await expect(definirSessaoAoVivo(semPapel, ideia, true)).rejects.toBeInstanceOf(
      ErroDeAutorizacao,
    )
    // a primeira mensagem já foi respondida pela fila (turno bom até ela)
    const primeira = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId: ideia, autor: 'dono' },
    })
    await db.turnoDePlanejamento.create({
      data: {
        ideiaId: ideia,
        finalidade: 'conversar',
        ateSeq: primeira.seq,
        iniciadoEm: min(-30),
        encerradoEm: min(-29),
      },
    })
    await definirSessaoAoVivo(a.admin, ideia, true, T0)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideia } })).sessaoAoVivo).toBe(true)
    // o histórico do dono já respondido não é reenviado ao atendente
    const dono = await db.mensagemDaIdeia.findMany({ where: { ideiaId: ideia, autor: 'dono' } })
    expect(dono.length).toBeGreaterThan(0)
    expect(dono.every((m) => m.entregueAoAtendenteEm?.getTime() === T0.getTime())).toBe(true)
    expect((await proximas([])).mensagens).toEqual([])
    // desligar apaga a resposta em curso
    await db.respostaAoVivo.create({ data: { ideiaId: ideia, estado: 'Pensando…' } })
    await definirSessaoAoVivo(a.admin, ideia, false)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideia } })).sessaoAoVivo).toBe(false)
    expect(await db.respostaAoVivo.count({ where: { ideiaId: ideia } })).toBe(0)
  })

  test('ligar deixa a mensagem do dono ainda sem resposta para o atendente', async () => {
    const primeira = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId: ideia, autor: 'dono' },
    })
    // um turno bom até a primeira e um que falhou depois: só o bom conta
    await db.turnoDePlanejamento.create({
      data: {
        ideiaId: ideia,
        finalidade: 'conversar',
        ateSeq: primeira.seq,
        iniciadoEm: min(-30),
        encerradoEm: min(-29),
      },
    })
    const pendente = await db.mensagemDaIdeia.create({
      data: { ideiaId: ideia, autor: 'dono', texto: 'E o horário?', criadaEm: min(-5) },
    })
    await db.turnoDePlanejamento.create({
      data: {
        ideiaId: ideia,
        finalidade: 'conversar',
        ateSeq: pendente.seq,
        iniciadoEm: min(-4),
        encerradoEm: min(-3),
        falhou: true,
      },
    })
    await definirSessaoAoVivo(a.admin, ideia, true, T0)
    const lidas = await db.mensagemDaIdeia.findMany({
      where: { ideiaId: ideia, autor: 'dono' },
      orderBy: { seq: 'asc' },
    })
    expect(lidas.map((m) => [m.texto, m.entregueAoAtendenteEm?.getTime() ?? null])).toEqual([
      [primeira.texto, T0.getTime()],
      ['E o horário?', null],
    ])
    await sinal(T0)
    expect((await proximas([])).mensagens.map((m) => m.texto)).toEqual(['E o horário?'])
  })

  test('ligar sem turno bom deixa toda a conversa do dono para o atendente', async () => {
    await definirSessaoAoVivo(a.admin, ideia, true, T0)
    const dono = await db.mensagemDaIdeia.findMany({ where: { ideiaId: ideia, autor: 'dono' } })
    expect(dono.every((m) => m.entregueAoAtendenteEm === null)).toBe(true)
  })

  test('parar liga o pedido e proximas o entrega uma vez', async () => {
    await definirSessaoAoVivo(a.admin, ideia, true, T0)
    await db.respostaAoVivo.create({ data: { ideiaId: ideia, estado: 'Pensando…' } })
    await pedirParada(a.admin, ideia)
    expect(
      (await db.respostaAoVivo.findUniqueOrThrow({ where: { ideiaId: ideia } })).pararPedido,
    ).toBe(true)
    expect((await proximas([ideia])).parar).toEqual([ideia])
    expect((await proximas([ideia])).parar).toEqual([])
    // pela rota: mesma origem e sessão; sem sessão, 401
    const pedir = (origem: string) =>
      pararRota(
        new Request(`http://flow.test/api/estudio/ideias/${ideia}/parar`, {
          method: 'POST',
          headers: { origin: origem, host: 'flow.test' },
        }),
        { params: Promise.resolve({ id: ideia }) },
      )
    expect((await pedir('http://flow.test')).status).toBe(204)
    expect((await proximas([ideia])).parar).toEqual([ideia])
    expect((await pedir('http://outro.test')).status).toBe(403)
    sessao.atual = null
    expect((await pedir('http://flow.test')).status).toBe(401)
  })

  test('respostaAoVivoDaIdeia marca semSinal depois de 2 min', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: true } })
    await sinal(T0)
    await db.respostaAoVivo.create({
      data: {
        ideiaId: ideia,
        estado: 'Lendo X',
        texto: 'Oi',
        passos: [{ rotulo: 'Leu X', estado: 'feito', refs: ['item:x'] }],
        versao: 4,
        iniciadaEm: T0,
        ultimoEventoEm: T0,
      },
    })
    expect(await respostaAoVivoDaIdeia(a.admin, ideia, seg(120))).toEqual({
      ligada: true,
      atendenteNoAr: false,
      resposta: {
        estado: 'Lendo X',
        texto: 'Oi',
        passos: [{ rotulo: 'Leu X', estado: 'feito' }],
        iniciadaEm: T0.toISOString(),
        ultimoEventoEm: T0.toISOString(),
        semSinal: false,
      },
      versao: 4,
    })
    expect((await respostaAoVivoDaIdeia(a.admin, ideia, seg(121)))!.resposta!.semSinal).toBe(true)
    expect((await respostaAoVivoDaIdeia(a.admin, ideia, seg(30)))!.atendenteNoAr).toBe(true)
  })

  test('com a sessão ligada e o atendente no ar, a tela não mostra a espera da fila', async () => {
    const antes = await obterConversa(a.admin, ideia, T0)
    expect(antes!.espera).not.toBeNull()
    expect(antes!.aoVivo).toEqual({
      ligada: false,
      atendenteNoAr: false,
      resposta: null,
      versao: 0,
    })
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: true } })
    await sinal(seg(-5))
    const depois = await obterConversa(a.admin, ideia, T0)
    expect(depois!.espera).toBeNull()
    expect(depois!.aoVivo).toMatchObject({ ligada: true, atendenteNoAr: true })
  })

  test('a mensagem gravada da sessão leva os passos e o custo do turno', async () => {
    const turno = await db.turnoDePlanejamento.create({
      data: {
        ideiaId: ideia,
        finalidade: 'conversar',
        custoUsd: 0.41,
        resultado: { via: 'sessao' },
        iniciadoEm: min(-2),
        encerradoEm: min(-1),
      },
    })
    await db.mensagemDaIdeia.create({
      data: {
        ideiaId: ideia,
        autor: 'parceiro',
        texto: 'Desenhei.',
        turnoId: turno.id,
        passos: [{ rotulo: 'Leu X', estado: 'feito' }],
      },
    })
    const tela = await obterConversa(a.admin, ideia, T0)
    expect(tela!.mensagens.find((m) => m.texto === 'Desenhei.')).toMatchObject({
      passos: [{ rotulo: 'Leu X', estado: 'feito' }],
      custoUsd: 0.41,
    })
    // a mensagem da fila não leva passos
    expect(tela!.mensagens.find((m) => m.autor === 'dono')!.passos).toBeUndefined()
  })

  test('retomar devolve a última mensagem para entrega', async () => {
    await definirSessaoAoVivo(a.admin, ideia, true, T0)
    await db.respostaAoVivo.create({
      data: { ideiaId: ideia, estado: 'Pensando…', texto: 'Ia dizer', ultimoEventoEm: T0 },
    })
    // com sinal recente, nada muda
    await retomarAoVivo(a.admin, ideia, seg(60))
    expect(await db.respostaAoVivo.count({ where: { ideiaId: ideia } })).toBe(1)
    await retomarAoVivo(a.admin, ideia, seg(180))
    expect(await db.respostaAoVivo.count({ where: { ideiaId: ideia } })).toBe(0)
    const parceiro = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId: ideia, autor: 'parceiro' },
    })
    expect(parceiro.texto).toBe(
      'Ia dizer\n\n_Parei aqui por um erro: o parceiro parou de responder._',
    )
    const r = await proximas([ideia])
    expect(r.mensagens.map((m) => m.texto)).toEqual(['Agenda online da Clínica Exemplo'])
  })

  test('SSE manda o estado inicial e a mudança de versão', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: true } })
    const abortar = new AbortController()
    const r = await aoVivoSse(
      new Request(`http://flow.test/api/estudio/ideias/${ideia}/ao-vivo`, {
        signal: abortar.signal,
      }),
      { params: Promise.resolve({ id: ideia }) },
    )
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('text/event-stream')
    expect(r.headers.get('cache-control')).toBe('no-store')
    const leitor = r.body!.getReader()
    const decodificar = new TextDecoder()
    const ler = async () => decodificar.decode((await leitor.read()).value)
    const primeiro = await ler()
    expect(primeiro.startsWith('event: ao-vivo\ndata: ')).toBe(true)
    expect(JSON.parse(primeiro.split('data: ')[1]!)).toMatchObject({ ligada: true, versao: 0 })
    await db.respostaAoVivo.create({
      data: { ideiaId: ideia, estado: 'Pensando…', texto: 'Oi', versao: 1 },
    })
    const segundo = await ler()
    expect(JSON.parse(segundo.split('data: ')[1]!)).toMatchObject({
      versao: 1,
      resposta: { texto: 'Oi' },
    })
    abortar.abort()
    expect((await leitor.read()).done).toBe(true)
    sessao.atual = null
    const semSessao = await aoVivoSse(
      new Request(`http://flow.test/api/estudio/ideias/${ideia}/ao-vivo`),
      { params: Promise.resolve({ id: ideia }) },
    )
    expect(semSessao.status).toBe(401)
  })
})

describe('sessão ao vivo: revisão final (entrega, reserva e retomada)', () => {
  let a: Ambiente
  let atendente: { id: string; token: string }
  let ideia: string
  const T0 = AGORA_DO_CENARIO
  const seg = (n: number) => new Date(T0.getTime() + n * 1_000)

  beforeEach(async () => {
    a = await prepararAmbiente('admin-revisao-final@local.test')
    atendente = await criarWorker(a.admin, NOME_DO_ATENDENTE)
    ideia = await ideiaEmConversa(a)
    sessao.atual = { sujeito: a.admin }
  })

  const entrada = (corpo: object) => ({
    authorization: `Bearer ${atendente.token}`,
    contentType: 'application/json',
    contentLength: null,
    corpo: async () => JSON.stringify(corpo),
  })
  type Resposta = { mensagens: MensagemParaSessao[]; fechar: string[]; parar: string[] }
  const proximas = async (corpo: object) => {
    const r = await proximasDoAtendente(entrada(corpo), 'fabrica', T0, 50)
    expect(r.status).toBe(200)
    return r.corpo as Resposta
  }
  const fechar = (corpo: object, agora = seg(30)) =>
    fecharRespostaDoAtendente(
      entrada({ ideiaId: ideia, conta: 'fabrica', modelo: 'opus', ...corpo }),
      agora,
    )
  const dono = () =>
    db.mensagemDaIdeia.findMany({
      where: { ideiaId: ideia, autor: 'dono' },
      orderBy: { seq: 'asc' },
    })
  const turnoBom = (ateSeq: bigint, encerrado = true) =>
    db.turnoDePlanejamento.create({
      data: {
        ideiaId: ideia,
        finalidade: 'conversar',
        ateSeq,
        iniciadoEm: min(-30),
        encerradoEm: encerrado ? min(-29) : null,
      },
    })

  test('C2: o que a fila respondeu na reserva não volta ao atendente', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: true } })
    const [primeira] = await dono()
    // a fila respondeu a primeira (turno bom até ela) enquanto o atendente estava fora
    await turnoBom(primeira!.seq)
    const nova = await db.mensagemDaIdeia.create({
      data: { ideiaId: ideia, autor: 'dono', texto: 'E o sábado?', criadaEm: min(-1) },
    })
    const r = await proximas({ abertas: [] })
    expect(r.mensagens.map((m) => m.mensagemId)).toEqual([nova.id])
    expect((await dono()).every((m) => m.entregueAoAtendenteEm !== null)).toBe(true)
  })

  test('I1a: fechar usa no ateSeq só as mensagens que a resposta recebeu', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: true } })
    const [primeira] = await dono()
    const segunda = await db.mensagemDaIdeia.create({
      data: { ideiaId: ideia, autor: 'dono', texto: 'E o sábado?', criadaEm: min(-1) },
    })
    // as duas entregues; a segunda ainda está na entrada do processo
    await db.mensagemDaIdeia.updateMany({
      where: { ideiaId: ideia },
      data: { entregueAoAtendenteEm: T0 },
    })
    const r = await fechar({ texto: 'Sobre a agenda.', mensagemIds: [primeira!.id] })
    expect(r.status).toBe(200)
    const turno = await db.turnoDePlanejamento.findFirstOrThrow({
      where: { ideiaId: ideia, finalidade: 'conversar' },
      orderBy: { iniciadoEm: 'desc' },
    })
    expect(turno.ateSeq).toBe(primeira!.seq)
    expect(segunda.seq).toBeGreaterThan(primeira!.seq)
    // a resposta seguinte (continue) sem mensagens novas não volta o ateSeq para trás
    const r2 = await fechar({ texto: 'Sigo.', mensagemIds: [] }, seg(60))
    expect(r2.status).toBe(200)
    const turnos = await db.turnoDePlanejamento.findMany({
      where: { ideiaId: ideia, finalidade: 'conversar' },
      orderBy: { encerradoEm: 'asc' },
    })
    expect(turnos.map((t) => t.ateSeq)).toEqual([primeira!.seq, primeira!.seq])
  })

  test('I1b: no início, o atendente recebe de novo o que foi entregue e não respondido', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: true } })
    const [primeira] = await dono()
    await turnoBom(primeira!.seq)
    const perdida = await db.mensagemDaIdeia.create({
      data: {
        ideiaId: ideia,
        autor: 'dono',
        texto: 'E o sábado?',
        criadaEm: min(-1),
        entregueAoAtendenteEm: min(-1),
      },
    })
    await db.mensagemDaIdeia.update({
      where: { id: primeira!.id },
      data: { entregueAoAtendenteEm: min(-20) },
    })
    expect((await proximas({ abertas: [] })).mensagens).toEqual([])
    const r = await proximas({ abertas: [], inicio: true })
    expect(r.mensagens.map((m) => m.mensagemId)).toEqual([perdida.id])
    expect(r.mensagens[0]!.abrir).not.toBeNull()
  })

  test('I2: fechar sem sessão não apaga a sessão guardada', async () => {
    await db.ideia.update({
      where: { id: ideia },
      data: { sessaoAoVivo: true, sessaoClaude: 'sessao-boa', sessaoConta: 'fabrica' },
    })
    const r = await fechar({ texto: '', erro: 'a conta fabrica não está no atendente' })
    expect(r.status).toBe(200)
    expect(await db.ideia.findUniqueOrThrow({ where: { id: ideia } })).toMatchObject({
      sessaoClaude: 'sessao-boa',
      sessaoConta: 'fabrica',
    })
  })

  test('I3: retomar sem resposta órfã não devolve a mensagem para entrega', async () => {
    await definirSessaoAoVivo(a.admin, ideia, true, T0)
    await db.mensagemDaIdeia.updateMany({
      where: { ideiaId: ideia },
      data: { entregueAoAtendenteEm: T0 },
    })
    await retomarAoVivo(a.admin, ideia, seg(180))
    expect((await dono()).every((m) => m.entregueAoAtendenteEm !== null)).toBe(true)
  })

  test('I4: ligar com um turno da fila em curso deixa a mensagem com a fila', async () => {
    const [primeira] = await dono()
    await turnoBom(primeira!.seq, false)
    await definirSessaoAoVivo(a.admin, ideia, true, T0)
    expect((await dono()).every((m) => m.entregueAoAtendenteEm !== null)).toBe(true)
  })

  test('ideia esperando vaga mostra "Na fila do parceiro" sem apagar uma resposta de verdade', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: true } })
    await db.mensagemDaIdeia.updateMany({
      where: { ideiaId: ideia },
      data: { entregueAoAtendenteEm: T0 },
    })
    await proximas({ abertas: [ideia], esperando: [ideia] })
    const r = await db.respostaAoVivo.findUniqueOrThrow({ where: { ideiaId: ideia } })
    expect(r.estado).toBe('Na fila do parceiro')
    const tela = await respostaAoVivoDaIdeia(a.admin, ideia, T0)
    expect(tela!.resposta).toMatchObject({ estado: 'Na fila do parceiro' })
    // com a resposta já em curso, nada muda
    await db.respostaAoVivo.update({ where: { ideiaId: ideia }, data: { estado: 'Lendo X' } })
    await proximas({ abertas: [ideia], esperando: [ideia] })
    expect((await db.respostaAoVivo.findUniqueOrThrow({ where: { ideiaId: ideia } })).estado).toBe(
      'Lendo X',
    )
  })

  test('a mensagem da sessão mostra o parceiro da ideia, não o id cru do modelo', async () => {
    await db.ideia.update({ where: { id: ideia }, data: { sessaoAoVivo: true } })
    const r = await fecharRespostaDoAtendente(
      entrada({ ideiaId: ideia, conta: 'fabrica', modelo: 'claude-opus-5-5', texto: 'Oi.' }),
      seg(30),
    )
    expect(r.status).toBe(200)
    const tela = await obterConversa(a.admin, ideia, seg(31))
    expect(tela!.mensagens.find((m) => m.texto === 'Oi.')!.quem).toBe('Claude · Opus')
  })
})
