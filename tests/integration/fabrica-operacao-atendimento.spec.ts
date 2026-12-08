import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { obterPilha } from '@/modules/decidir/queries'
import { abrirItem, enviarMensagem } from '@/modules/decidir/service'
import { abrirDemanda } from '@/modules/demandas/service'
import { pegarTurno, receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { criarWorker, registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import { sincronizarDemandasV2 } from '@/modules/fabrica-operacao/sincronizacao'
import type { FonteGitHub } from '@/modules/github/fonte'
import { criarFonteFixtures } from '@/modules/github/fonte-fixtures'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date()
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)
const comFixtures = { fonte: () => criarFonteFixtures() as FonteGitHub }

let admin: Sujeito
let w1: string
let demandaId: string
let conversaId: string

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-atendimento@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projetoId = (
    await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow', motorPadrao: 'v2' } })
  ).id
  const repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9501),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/flow',
        urlHtml: 'https://github.com/exemplo/flow',
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  demandaId = (
    await db.$transaction((tx) =>
      abrirDemanda(
        tx,
        {
          projetoId,
          repositorioId,
          titulo: 'Exportar pessoas',
          descricao: 'Quero baixar a lista.',
          tipo: 'ajuste',
          nivel: 'vai_sozinho',
          temTela: false,
          origem: 'flow',
          usuarioId: admin.usuarioId,
        },
        AGORA,
      ),
    )
  ).id
  await registrarPlanoAprovado(admin, {
    demandaId,
    conteudo: { objetivo: 'x' },
    etapas: [
      {
        chave: 'exportar',
        tipo: 'implementacao',
        papel: 'engenheiro',
        instrucoes: 'Botão de exportar.',
        verificacao: 'pnpm test',
        repositorioId,
        arquivos: ['src/**'],
        dependeDe: [],
        prioridade: 0,
      },
    ],
  })
  await sincronizarDemandasV2(AGORA)
  await db.etapaOperacional.updateMany({
    data: { estado: 'bloqueada', motivo: 'escalar: CI vermelho' },
  })
  await sincronizarDemandasV2(AGORA)
  w1 = (await criarWorker(admin, 'oficina-1')).id
  // a trava de código é do plantão (D93), mas o item e a conversa são os mesmos
  const chave = (await obterPilha(admin, AGORA)).doPlantao[0]!.chave
  conversaId = (await abrirItem(admin, chave, AGORA, comFixtures)).conversaId
})

afterAll(async () => {
  await db.$disconnect()
})

const escrever = (texto: string, agora = AGORA) =>
  enviarMensagem(admin, { conversaId, id: randomUUID(), texto, imagens: [] }, agora)

let envios = 0
const responder = (turnoId: string, resultado: object, agora = AGORA) =>
  receberResultadoDoTurno(
    w1,
    { idExterno: `a-${++envios}`, turnoId, geracao: 1, resultado: resultado as never },
    agora,
  )

const conversa = () => db.conversa.findUniqueOrThrow({ where: { id: conversaId } })
const doAtendente = () =>
  db.mensagem.findMany({
    where: { conversaId, autor: { in: ['AGENTE', 'FLOW'] } },
    orderBy: { seq: 'asc' },
  })

describe('atendente v2 (D8)', () => {
  test('o dono escreve: o turno leva a conversa e a trava; a resposta vira a mensagem com o botão', async () => {
    expect(await pegarTurno(w1, AGORA)).toBeNull() // ninguém escreveu ainda
    await escrever('isso quebra algo pro usuário?')
    const t = await pegarTurno(w1, AGORA)
    expect(t).toMatchObject({ finalidade: 'atender', papel: 'atendente', repo: 'exemplo/flow' })
    expect(t!.atendimento!.mensagens.at(-1)).toEqual({
      autor: 'dono',
      texto: 'isso quebra algo pro usuário?',
    })
    expect(t!.atendimento!.trava?.oQueAconteceu).toBe('CI vermelho')
    expect(t!.atendimento!.acoes.map((a) => a.chave)).toContain('encerrar')
    // um turno por mensagem
    expect(await pegarTurno(w1, AGORA)).toBeNull()

    expect(
      await responder(t!.execucaoId, {
        tipo: 'turno',
        modelo: 'sonnet',
        saida: { mensagem: 'Não. Nada foi para o ar.', acaoSugerida: 'encerrar' },
      }),
    ).toBe('aplicado')
    const [m] = (await doAtendente()).slice(-1)
    expect(m).toMatchObject({
      autor: 'AGENTE',
      texto: 'Não. Nada foi para o ar.',
      respostasRapidas: ['Encerrar a demanda'],
    })
    expect(await conversa()).toMatchObject({ aguardaAgenteDesde: null, responderA: null })
    expect(await pegarTurno(w1, AGORA)).toBeNull()
  })

  test('sugestão fora das ações do cartão é descartada; a mensagem fica', async () => {
    await escrever('pode mergear?')
    const t = await pegarTurno(w1, AGORA)
    await responder(t!.execucaoId, {
      tipo: 'turno',
      modelo: 'sonnet',
      saida: { mensagem: 'Ainda não dá.', acaoSugerida: 'aprovar_e_mergear' },
    })
    expect((await doAtendente()).at(-1)).toMatchObject({ autor: 'AGENTE', respostasRapidas: [] })
  })

  test('o dono escreveu de novo durante o turno: a resposta grava e a espera continua', async () => {
    await escrever('primeira')
    const t = await pegarTurno(w1, AGORA)
    await escrever('segunda')
    await responder(t!.execucaoId, { tipo: 'turno', modelo: 'sonnet', saida: { mensagem: 'ok' } })
    expect((await conversa()).aguardaAgenteDesde).not.toBeNull()
    const t2 = await pegarTurno(w1, AGORA)
    expect(t2!.atendimento!.mensagens.filter((m) => m.autor === 'dono').at(-1)?.texto).toBe(
      'segunda',
    )
  })

  test('três falhas na mesma mensagem: o Flow avisa e encerra a espera', async () => {
    await escrever('oi?')
    let quando = AGORA
    for (let i = 0; i < 3; i++) {
      const t = await pegarTurno(w1, quando)
      expect(t, `tentativa ${i + 1}`).toMatchObject({ finalidade: 'atender' })
      await responder(t!.execucaoId, { tipo: 'saida_invalida', motivo: 'sem marcadores' }, quando)
      quando = depois((i + 1) * 2)
    }
    expect((await doAtendente()).at(-1)).toMatchObject({
      autor: 'FLOW',
      texto: expect.stringMatching(/não conseguiu responder/),
    })
    expect((await conversa()).aguardaAgenteDesde).toBeNull()
    expect(await pegarTurno(w1, quando)).toBeNull()
  })

  test('a falha tenta de novo em um minuto; sem cota, o Flow avisa já', async () => {
    await escrever('oi?')
    const t = await pegarTurno(w1, AGORA)
    await responder(t!.execucaoId, { tipo: 'falha_tecnica', motivo: 'x' })
    expect(await pegarTurno(w1, depois(0.5))).toBeNull()
    const t2 = await pegarTurno(w1, depois(1))
    expect(t2).toMatchObject({ finalidade: 'atender' })
    await responder(t2!.execucaoId, { tipo: 'limite_de_uso', retornoEm: null }, depois(1))
    expect((await doAtendente()).at(-1)).toMatchObject({ autor: 'FLOW' })
    expect((await conversa()).aguardaAgenteDesde).toBeNull()
  })

  test('o item saiu da pilha: a espera da conversa termina sem turno', async () => {
    await escrever('oi?')
    await db.demanda.update({ where: { id: demandaId }, data: { espera: null } })
    expect(await pegarTurno(w1, AGORA)).toBeNull()
    expect((await conversa()).aguardaAgenteDesde).toBeNull()
  })

  test('um turno por vez na conversa: a mensagem nova espera o anterior', async () => {
    await escrever('primeira')
    const t = await pegarTurno(w1, AGORA)
    await escrever('segunda')
    expect(await pegarTurno(w1, AGORA)).toBeNull()
    await responder(t!.execucaoId, { tipo: 'turno', modelo: 'sonnet', saida: { mensagem: 'ok' } })
    expect(await pegarTurno(w1, AGORA)).toMatchObject({ finalidade: 'atender' })
  })

  test('a conversa de demanda do motor legado não vai ao atendente v2', async () => {
    await db.demanda.update({ where: { id: demandaId }, data: { motor: 'legado' } })
    await escrever('oi')
    expect(await pegarTurno(w1, AGORA)).toBeNull()
  })
})
