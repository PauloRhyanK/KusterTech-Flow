import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { abrirDemanda, conferirTelasPeloPaulo, retomarDemanda } from '@/modules/demandas/service'
import { MOTIVO_CONFERIR_TELAS } from '@/modules/demandas/model'
import { descartarEtapa, registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import {
  gravarModeloForcado,
  planejarModeloMaisForte,
} from '@/modules/fabrica-operacao/modelo-forte-service'
import { processarFilaDePublicacao } from '@/modules/fila-de-publicacao/worker'
import type { FonteGitHub } from '@/modules/github/fonte'
import {
  conferirVersoesAutomaticas,
  sincronizarDemandasV2,
} from '@/modules/fabrica-operacao/sincronizacao'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-28T15:00:00.000Z')
const SHA = 'c'.repeat(40)
const PR = 'https://github.com/PauloRhyanK/KusterTech-Flow/pull/301'

let admin: Sujeito
let projetoId: string
let repositorioId: string

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-v2@local.test',
    nome: 'Admin V2',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetoId = (
    await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow', motorPadrao: 'v2' } })
  ).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9301),
        instalacaoId: BigInt(1),
        nomeCompleto: 'PauloRhyanK/KusterTech-Flow',
        urlHtml: 'https://github.com/PauloRhyanK/KusterTech-Flow',
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  await db.configuracaoDePublicacao.create({
    data: {
      repositorioId,
      workflow: '',
      deployAutomatico: true,
      urlDaVersao: 'http://web:3000/api/versao',
    },
  })
})

afterAll(async () => {
  await db.$disconnect()
})

async function demandaComPlano(nivel: 'vai_sozinho' | 'planejar_comigo' = 'vai_sozinho') {
  const { id } = await db.$transaction((tx) =>
    abrirDemanda(
      tx,
      {
        projetoId,
        repositorioId,
        titulo: 'Ajuste pequeno',
        descricao: null,
        tipo: 'ajuste',
        nivel,
        temTela: false,
        origem: 'flow',
        usuarioId: admin.usuarioId,
      },
      AGORA,
    ),
  )
  await registrarPlanoAprovado(admin, {
    demandaId: id,
    conteudo: { objetivo: 'x', triagem: { risco: 'baixo', mexeEm: 'rodapé' } },
    etapas: [
      {
        chave: 'rodape',
        tipo: 'implementacao',
        papel: 'engenheiro',
        instrucoes: 'Mostre a versão no rodapé.',
        verificacao: 'pnpm test',
        repositorioId,
        arquivos: ['src/rodape/**'],
        dependeDe: [],
        prioridade: 0,
      },
    ],
  })
  return id
}

const demanda = (id: string) =>
  db.demanda.findUniqueOrThrow({
    where: { id },
    select: { etapaAtual: true, espera: true, motor: true, partes: true },
  })

const eventos = async (id: string) =>
  (await db.eventoDaDemanda.findMany({ where: { demandaId: id }, orderBy: { seq: 'asc' } })).map(
    (e) => e.tipo,
  )

describe('sincronizarDemandasV2', () => {
  test('a demanda do projeto v2 nasce no motor novo e, com plano, vai até desenvolvida e espera as etapas', async () => {
    const id = await demandaComPlano()
    expect((await demanda(id)).motor).toBe('v2')
    await sincronizarDemandasV2(AGORA)
    expect(await eventos(id)).toEqual(expect.arrayContaining(['triagem', 'plano_criado']))
    const d = await demanda(id)
    expect(d.etapaAtual).toBe('desenvolvida')
    expect(d.partes[0]!.chegaAoAr).toBe('VERSAO')
  })

  test('etapa mergeada e sincronizada: parte feita, entregue e no ar quando a versão confere', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    await db.etapaOperacional.updateMany({ data: { estado: 'mergeada', prUrl: PR } })
    // o merge ainda não foi sincronizado do GitHub: nada acontece
    await sincronizarDemandasV2(AGORA)
    expect((await demanda(id)).etapaAtual).toBe('desenvolvida')

    await db.pullRequestGitHub.create({
      data: {
        repositorioId,
        githubId: BigInt(77),
        numero: 301,
        titulo: 'fabrica: rodape',
        estado: 'MERGEADO',
        rascunho: false,
        urlHtml: PR,
        branch: 'fabrica/x',
        shaHead: 'd'.repeat(40),
        shaMerge: SHA,
        issuesReferenciadas: [],
        mergeadoNoGitHub: AGORA,
        atualizadoNoGitHub: AGORA,
        sincronizadoEm: AGORA,
      } as never,
    })
    await sincronizarDemandasV2(AGORA)
    const d = await demanda(id)
    expect(await eventos(id)).toEqual(expect.arrayContaining(['parte_feita', 'etapa_concluida']))
    expect(d.etapaAtual).toBe('no_ar')
    // o que foi entregue vira proposta de conhecimento do projeto, uma vez
    await sincronizarDemandasV2(AGORA)
    expect(
      await db.itemDeConhecimento.count({ where: { demandaId: id, situacao: 'proposta' } }),
    ).toBe(1)
    expect(d.partes[0]).toMatchObject({ estado: 'PUBLICANDO', commitAlvo: SHA })

    const buscar = (async () =>
      new Response(JSON.stringify({ commit: SHA }), { status: 200 })) as unknown as typeof fetch
    expect(await conferirVersoesAutomaticas(AGORA, buscar)).toBe(1)
    expect(
      (await db.configuracaoDePublicacao.findUniqueOrThrow({ where: { repositorioId } }))
        .versaoNoAr,
    ).toBe(SHA)
  })

  test('demanda sem responsável (PR de sessão, plano pela política): o Flow pede a publicação sozinho, sem travar', async () => {
    // repositório com fila de publicação (como CAIS e Flow.ia), não o que se publica sozinho
    await db.configuracaoDePublicacao.update({
      where: { repositorioId },
      data: { workflow: 'deploy.yml', deployAutomatico: false, urlDaVersao: null },
    })
    const id = await demandaComPlano()
    await db.revisaoDoPlano.updateMany({
      data: { aprovadaPorId: null, aprovadaPelaPolitica: true },
    })
    await db.demanda.update({ where: { id }, data: { criadaPorId: null } })
    await sincronizarDemandasV2(AGORA)
    await db.etapaOperacional.updateMany({ data: { estado: 'mergeada', prUrl: PR } })
    await db.pullRequestGitHub.create({
      data: {
        repositorioId,
        githubId: BigInt(79),
        numero: 301,
        titulo: 'fabrica: rodape',
        estado: 'MERGEADO',
        rascunho: false,
        urlHtml: PR,
        branch: 'fabrica/x',
        shaHead: 'd'.repeat(40),
        shaMerge: SHA,
        issuesReferenciadas: [],
        mergeadoNoGitHub: AGORA,
        atualizadoNoGitHub: AGORA,
        sincronizadoEm: AGORA,
      } as never,
    })
    await sincronizarDemandasV2(AGORA)
    const d = await demanda(id)
    expect(d.espera).toBeNull()
    expect(await eventos(id)).not.toContain('travada')
    expect(d.partes[0]).toMatchObject({ estado: 'PUBLICANDO', commitAlvo: SHA })
    const pedido = await db.pedidoDePublicacao.findFirstOrThrow({ where: { demandaId: id } })
    expect(pedido).toMatchObject({ commit: SHA, usuarioId: null, fonteId: null, estado: 'NA_FILA' })
  })

  describe('parte que virou "não chegou" só por esperar o pedido de publicação', () => {
    async function entregueSemPedido(comFila: boolean) {
      if (comFila) {
        await db.configuracaoDePublicacao.update({
          where: { repositorioId },
          data: { workflow: 'deploy.yml', deployAutomatico: false, urlDaVersao: null },
        })
      } else {
        await db.configuracaoDePublicacao.deleteMany({ where: { repositorioId } })
      }
      const id = await demandaComPlano()
      await sincronizarDemandasV2(AGORA)
      // a demanda já está em "entregue", com a parte que passou do prazo sem pedido
      await db.demanda.update({
        where: { id },
        data: {
          etapaAtual: 'entregue',
          concluidas: ['recebida', 'planejada', 'desenvolvida'],
          naoChegouDesde: AGORA,
        },
      })
      await db.etapaOperacional.updateMany({ data: { estado: 'mergeada', prUrl: PR } })
      await db.parteDaDemanda.updateMany({
        where: { demandaId: id },
        data: {
          estado: 'NAO_CHEGOU',
          chegaAoAr: 'PUBLICACAO',
          commitAlvo: SHA,
          pedidoId: null,
          feitaEm: AGORA,
          naoChegouEm: AGORA,
        },
      })
      return id
    }

    test('com fila de publicação: o pedido sai, a parte vai a publicando e a demanda sai do "Não chegou"', async () => {
      const id = await entregueSemPedido(true)
      await sincronizarDemandasV2(AGORA)
      const d = await db.demanda.findUniqueOrThrow({
        where: { id },
        select: { espera: true, naoChegouDesde: true, partes: true },
      })
      expect(d.espera).toBeNull()
      expect(d.naoChegouDesde).toBeNull()
      expect(d.partes[0]).toMatchObject({ estado: 'PUBLICANDO' })
      expect(await db.pedidoDePublicacao.count({ where: { demandaId: id } })).toBe(1)
      // o ciclo seguinte não pede de novo
      await sincronizarDemandasV2(AGORA)
      expect(await db.pedidoDePublicacao.count({ where: { demandaId: id } })).toBe(1)
    })

    test('sem publicação configurada: fica no ar ao mergear, sem parar em silêncio', async () => {
      const id = await entregueSemPedido(false)
      await sincronizarDemandasV2(AGORA)
      const d = await demanda(id)
      expect(d.partes[0]).toMatchObject({ estado: 'NO_AR', commitNoAr: SHA })
      expect(d.espera).toBeNull()
    })
  })

  test('repositório sem publicação configurada: no ar ao mergear (decisão do dono, M6)', async () => {
    await db.configuracaoDePublicacao.deleteMany({ where: { repositorioId } })
    const id = await demandaComPlano()
    // plano aprovado pela política e demanda sem autor: no ar ao mergear não precisa de responsável
    await db.revisaoDoPlano.updateMany({
      data: { aprovadaPorId: null, aprovadaPelaPolitica: true },
    })
    await db.demanda.update({ where: { id }, data: { criadaPorId: null } })
    await sincronizarDemandasV2(AGORA)
    await db.etapaOperacional.updateMany({ data: { estado: 'mergeada', prUrl: PR } })
    await db.pullRequestGitHub.create({
      data: {
        repositorioId,
        githubId: BigInt(78),
        numero: 301,
        titulo: 'fabrica: rodape',
        estado: 'MERGEADO',
        rascunho: false,
        urlHtml: PR,
        branch: 'fabrica/x',
        shaHead: 'd'.repeat(40),
        shaMerge: SHA,
        issuesReferenciadas: [],
        mergeadoNoGitHub: AGORA,
        atualizadoNoGitHub: AGORA,
        sincronizadoEm: AGORA,
      } as never,
    })
    await sincronizarDemandasV2(AGORA)
    await sincronizarDemandasV2(AGORA)
    const d = await db.demanda.findUniqueOrThrow({
      where: { id },
      select: { encerrada: true, noArEm: true, partes: true },
    })
    expect(d.partes[0]).toMatchObject({ estado: 'NO_AR', commitNoAr: SHA })
    expect(d.noArEm).not.toBeNull()
    expect(d.encerrada).toBe('no_ar')
    expect(await db.pedidoDePublicacao.count()).toBe(0)
  })

  test('demanda com tela sem teste no navegador: trava para o dono conferir; "conferi as telas" libera', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    await db.demanda.update({
      where: { id },
      data: {
        temTela: true,
        etapaAtual: 'testada',
        concluidas: ['recebida', 'planejada', 'desenho', 'desenvolvida'],
      },
    })
    await sincronizarDemandasV2(AGORA)
    expect(
      await db.demanda.findUniqueOrThrow({
        where: { id },
        select: { espera: true, esperaMotivo: true },
      }),
    ).toEqual({
      espera: 'travada',
      esperaMotivo: MOTIVO_CONFERIR_TELAS,
    })
    await conferirTelasPeloPaulo(admin, id)
    const d = await db.demanda.findUniqueOrThrow({
      where: { id },
      select: { espera: true, etapaAtual: true },
    })
    expect(d).toEqual({ espera: null, etapaAtual: 'entregue' })
    await expect(conferirTelasPeloPaulo(admin, id)).rejects.toThrow(/conferência das telas/)
  })

  test('demanda com tela em projeto com `qa` na config: não trava para o dono, espera o teste', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    // projeto de cliente: não se publica sozinho
    await db.configuracaoDePublicacao.updateMany({ data: { deployAutomatico: false } })
    await db.parteDaDemanda.updateMany({ data: { chegaAoAr: 'PUBLICACAO' } })
    await db.repositorioGitHub.update({ where: { id: repositorioId }, data: { qaNaConfig: true } })
    await db.revisaoDoPlano.updateMany({
      data: { conteudo: { objetivo: 'x', qa: [{ rota: '/painel', conferir: 'abre' }] } },
    })
    await db.demanda.update({
      where: { id },
      data: {
        temTela: true,
        etapaAtual: 'testada',
        concluidas: ['recebida', 'planejada', 'desenho', 'desenvolvida'],
      },
    })
    await sincronizarDemandasV2(AGORA)
    expect(
      await db.demanda.findUniqueOrThrow({
        where: { id },
        select: { espera: true, etapaAtual: true },
      }),
    ).toEqual({ espera: null, etapaAtual: 'testada' })
  })

  test('planejar comigo: o plano aprovado pelo dono conclui a etapa planejada em nome dele', async () => {
    const id = await demandaComPlano('planejar_comigo')
    await sincronizarDemandasV2(AGORA)
    const d = await demanda(id)
    expect(d).toMatchObject({ etapaAtual: 'desenvolvida', espera: null })
    const plano = await db.eventoDaDemanda.findFirstOrThrow({
      where: { demandaId: id, tipo: 'plano_entregue' },
    })
    expect(plano).toMatchObject({ origem: 'paulo', usuarioId: admin.usuarioId })
  })

  test('plano só de desenho: travada antes da aprovação; com o desenho aprovado, fecha como entregue', async () => {
    const id = await demandaComPlano()
    // a revisão aprovada passa a ter só a etapa de desenho
    await db.etapaOperacional.updateMany({ data: { tipo: 'desenho', estado: 'concluida' } })
    await sincronizarDemandasV2(AGORA)
    expect(await demanda(id)).toMatchObject({ etapaAtual: 'desenvolvida', espera: 'travada' })

    await db.demanda.update({ where: { id }, data: { versaoDoDesenho: 1, desenhoAprovado: 1 } })
    await sincronizarDemandasV2(AGORA)
    const d = await db.demanda.findUniqueOrThrow({
      where: { id },
      select: {
        encerrada: true,
        espera: true,
        entregueEm: true,
        partes: { select: { estado: true } },
      },
    })
    expect(d).toMatchObject({ encerrada: 'entregue', espera: null })
    expect(d.entregueEm).not.toBeNull()
    expect(d.partes.every((p) => p.estado === 'DESCARTADA')).toBe(true)
    expect(await eventos(id)).toEqual(
      expect.arrayContaining(['travada', 'destravada', 'concluida_so_com_desenho']),
    )
  })

  test('etapa bloqueada trava a demanda para o dono e destrava quando volta', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    await db.etapaOperacional.updateMany({
      data: { estado: 'bloqueada', motivo: 'escalar: CI vermelho' },
    })
    await sincronizarDemandasV2(AGORA)
    expect(await demanda(id)).toMatchObject({ espera: 'travada' })
    await db.etapaOperacional.updateMany({ data: { estado: 'pendente', motivo: null } })
    await sincronizarDemandasV2(AGORA)
    expect((await demanda(id)).espera).toBeNull()
  })

  test('a trava da etapa leva o detalhe estruturado com as tentativas (D3)', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    const etapa = await db.etapaOperacional.findFirstOrThrow()
    for (const [i, codigo] of [1, 1, 1].entries()) {
      await db.execucaoOperacional.create({
        data: {
          etapaId: etapa.id,
          tentativa: i + 1,
          papel: 'engenheiro',
          finalidade: 'verificar',
          resultado: { tipo: 'verificacao', sha: 'a'.repeat(40), codigo },
          encerradaEm: new Date(AGORA.getTime() - (3 - i) * 60_000),
        },
      })
    }
    const longo = `verificação falhou 3 vezes: ${'x'.repeat(5000)} Unable to find a label`
    await db.etapaOperacional.updateMany({
      data: { estado: 'bloqueada', motivo: longo, correcoes: 2 },
    })
    await sincronizarDemandasV2(AGORA)
    expect(await demanda(id)).toMatchObject({ espera: 'travada' })
    const ev = await db.eventoDaDemanda.findFirstOrThrow({
      where: { demandaId: id, tipo: 'travada' },
      orderBy: { seq: 'desc' },
    })
    const dados = ev.dados as { motivo: string; detalhe: Record<string, unknown> }
    // o contrato da trava passou a aceitar 4000 (commit 70707779)
    expect(dados.motivo.length).toBeLessThanOrEqual(4000)
    expect(dados.detalhe).toMatchObject({
      etapa: etapa.chave,
      categoria: 'codigo',
      correcoes: 2,
      tentativas: [
        { acao: 'verificar', resultado: 'A verificação falhou (código 1)' },
        { acao: 'verificar' },
        { acao: 'verificar' },
      ],
    })
    expect(String(dados.detalhe.motivo)).toHaveLength(4000)
    expect(String(dados.detalhe.motivo).endsWith('Unable to find a label')).toBe(true)
  })

  test('retomar com um texto: vira a instrução da próxima tentativa da etapa (D6)', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    await db.etapaOperacional.updateMany({
      data: {
        estado: 'bloqueada',
        motivo: 'escalar: CI vermelho',
        pedidoDeCorrecao: 'CI vermelho',
        correcoes: 2,
        atualizadaEm: new Date(Date.now() - 60_000),
      },
    })
    await sincronizarDemandasV2(AGORA)
    await retomarDemanda(admin, id, 'use o campo de busca novo')
    await sincronizarDemandasV2(AGORA)
    expect(await db.etapaOperacional.findFirstOrThrow()).toMatchObject({
      estado: 'pendente',
      correcoes: 0,
      pedidoDeCorrecao:
        'Instrução do dono ao retomar: use o campo de busca novo\n\nPor que a etapa travou: escalar: CI vermelho',
    })
  })

  test('retomar sem texto depois de uma instrução: a instrução velha não vai de novo', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    await db.etapaOperacional.updateMany({
      data: {
        estado: 'bloqueada',
        motivo: 'x',
        pedidoDeCorrecao: 'Instrução do dono ao retomar: velha',
        atualizadaEm: new Date(Date.now() - 60_000),
      },
    })
    await sincronizarDemandasV2(AGORA)
    await retomarDemanda(admin, id)
    await sincronizarDemandasV2(AGORA)
    expect((await db.etapaOperacional.findFirstOrThrow()).pedidoDeCorrecao).toBeNull()
  })

  test('"tentar com o modelo mais forte": gravado depois da retomada, a etapa ainda destrava (D7)', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    await db.etapaOperacional.updateMany({
      data: { estado: 'bloqueada', motivo: 'x', atualizadaEm: new Date(Date.now() - 60_000) },
    })
    await sincronizarDemandasV2(AGORA)
    const forte = await planejarModeloMaisForte(admin, id)
    await retomarDemanda(admin, id)
    await gravarModeloForcado(forte)
    await sincronizarDemandasV2(AGORA)
    expect(await db.etapaOperacional.findFirstOrThrow()).toMatchObject({
      estado: 'pendente',
      modeloForcado: 'claude:opus',
    })
  })

  test('retomar sem texto mantém o pedido que a etapa tinha', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    await db.etapaOperacional.updateMany({
      data: {
        estado: 'bloqueada',
        motivo: 'escalar: CI vermelho',
        pedidoDeCorrecao: 'CI vermelho',
        atualizadaEm: new Date(Date.now() - 60_000),
      },
    })
    await sincronizarDemandasV2(AGORA)
    await retomarDemanda(admin, id)
    await sincronizarDemandasV2(AGORA)
    expect(await db.etapaOperacional.findFirstOrThrow()).toMatchObject({
      estado: 'pendente',
      pedidoDeCorrecao: 'CI vermelho',
    })
  })

  test('"tentar de novo" do dono destrava a etapa bloqueada antes dele e zera falhas e correções', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    await db.etapaOperacional.updateMany({
      data: {
        estado: 'bloqueada',
        motivo: 'a correção não mudou nada no PR',
        falhasTecnicas: 3,
        correcoes: 2,
        atualizadaEm: new Date(Date.now() - 60_000),
      },
    })
    await sincronizarDemandasV2(AGORA)
    expect(await demanda(id)).toMatchObject({ espera: 'travada' })
    await retomarDemanda(admin, id)
    await sincronizarDemandasV2(AGORA)
    expect(await db.etapaOperacional.findFirstOrThrow()).toMatchObject({
      estado: 'pendente',
      falhasTecnicas: 0,
      correcoes: 0,
      motivo: null,
    })
    expect((await demanda(id)).espera).toBeNull()
    // bloqueio depois da retomada continua travando
    await db.etapaOperacional.updateMany({ data: { estado: 'bloqueada', motivo: 'de novo' } })
    await sincronizarDemandasV2(AGORA)
    expect(await demanda(id)).toMatchObject({ espera: 'travada' })
  })

  test('"tentar de novo" recomeça o orçamento da etapa: as execuções de antes não contam mais', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    const antes = new Date(Date.now() - 3_600_000)
    await db.etapaOperacional.updateMany({
      data: {
        estado: 'bloqueada',
        motivo: 'verificação falhou 3 vezes: a verificação estourou o tempo (código 124)',
        orcamentoDesde: antes,
        atualizadaEm: new Date(Date.now() - 60_000),
      },
    })
    await sincronizarDemandasV2(AGORA)
    await retomarDemanda(admin, id)
    await sincronizarDemandasV2(AGORA)
    const etapa = await db.etapaOperacional.findFirstOrThrow()
    expect(etapa.estado).toBe('pendente')
    expect(etapa.orcamentoDesde.getTime()).toBeGreaterThan(antes.getTime())
  })

  test('descartar uma parte com outra já mergeada: quem dependia dela sai junto e a demanda entrega o que entrou', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    const rodape = await db.etapaOperacional.findFirstOrThrow()
    const nova = (chave: string, dependeDe: string[], estado = 'pendente') =>
      db.etapaOperacional.create({
        data: {
          revisaoId: rodape.revisaoId,
          chave,
          tipo: 'implementacao',
          papel: 'engenheiro',
          instrucoes: `Faça ${chave}.`,
          verificacao: 'pnpm test',
          repositorioId,
          arquivos: [`src/${chave}/**`],
          dependeDe,
          estado,
        },
      })
    const quebrada = await nova('quebrada', [], 'bloqueada')
    await nova('filha', ['quebrada'])
    await nova('neta', ['filha'])
    await db.etapaOperacional.update({
      where: { id: rodape.id },
      data: { estado: 'mergeada', prUrl: PR },
    })
    await db.pullRequestGitHub.create({
      data: {
        repositorioId,
        githubId: BigInt(78),
        numero: 301,
        titulo: 'fabrica: rodape',
        estado: 'MERGEADO',
        rascunho: false,
        urlHtml: PR,
        branch: 'fabrica/x',
        shaHead: 'd'.repeat(40),
        shaMerge: SHA,
        issuesReferenciadas: [],
        mergeadoNoGitHub: AGORA,
        atualizadoNoGitHub: AGORA,
        sincronizadoEm: AGORA,
      } as never,
    })

    await db.$transaction((tx) => descartarEtapa(tx, quebrada.id, AGORA, admin.usuarioId))
    const estados = Object.fromEntries(
      (await db.etapaOperacional.findMany()).map((e) => [e.chave, [e.estado, e.motivo]]),
    )
    expect(estados.quebrada).toEqual(['cancelada', 'descartada pelo dono'])
    expect(estados.filha).toEqual(['cancelada', 'dependia de parte descartada pelo dono'])
    expect(estados.neta).toEqual(['cancelada', 'dependia de parte descartada pelo dono'])
    // outra parte entrou: a demanda não é encerrada, segue com o que foi mergeado
    await sincronizarDemandasV2(AGORA)
    const d = await demanda(id)
    expect(await eventos(id)).toEqual(expect.arrayContaining(['parte_feita', 'etapa_concluida']))
    expect(d.espera).toBeNull()
    expect(d.etapaAtual).toBe('no_ar')
  })

  test('descartar a parte de que as outras dependiam, sem nada mergeado: todas saem e a demanda é encerrada', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    const rodape = await db.etapaOperacional.findFirstOrThrow()
    await db.etapaOperacional.update({ where: { id: rodape.id }, data: { estado: 'bloqueada' } })
    await db.etapaOperacional.create({
      data: {
        revisaoId: rodape.revisaoId,
        chave: 'filha',
        tipo: 'implementacao',
        papel: 'engenheiro',
        instrucoes: 'Faça a filha.',
        verificacao: 'pnpm test',
        repositorioId,
        arquivos: ['src/filha/**'],
        dependeDe: [rodape.chave],
      },
    })
    await db.$transaction((tx) => descartarEtapa(tx, rodape.id, AGORA, admin.usuarioId))
    expect((await db.etapaOperacional.findMany()).map((e) => e.estado)).toEqual([
      'cancelada',
      'cancelada',
    ])
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).encerrada).toBe('descartada')
  })

  test('descartar o código quando só sobrou leitura concluída: a demanda é encerrada, não fica travada', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    const rodape = await db.etapaOperacional.findFirstOrThrow()
    await db.etapaOperacional.update({ where: { id: rodape.id }, data: { estado: 'bloqueada' } })
    await db.etapaOperacional.create({
      data: {
        revisaoId: rodape.revisaoId,
        chave: 'ler',
        tipo: 'leitura',
        papel: 'engenheiro',
        instrucoes: 'Leia.',
        verificacao: '',
        repositorioId,
        arquivos: [],
        dependeDe: [],
        estado: 'concluida',
      },
    })
    await db.$transaction((tx) => descartarEtapa(tx, rodape.id, AGORA, admin.usuarioId))
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).encerrada).toBe('descartada')
  })

  test('versão nova do plano que repete a chave descartada não ressuscita a parte', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    const rodape = await db.etapaOperacional.findFirstOrThrow()
    const definicao = (chave: string, arquivos: string[]) => ({
      chave,
      tipo: 'implementacao' as const,
      papel: 'engenheiro',
      instrucoes: `Faça ${chave}.`,
      verificacao: 'pnpm test',
      repositorioId,
      arquivos,
      dependeDe: [],
      prioridade: 0,
    })
    const quebrada = await db.etapaOperacional.create({
      data: {
        ...definicao('quebrada', ['src/quebrada/**']),
        revisaoId: rodape.revisaoId,
        estado: 'bloqueada',
      },
    })
    await db.etapaOperacional.update({
      where: { id: rodape.id },
      data: { estado: 'mergeada', prUrl: PR },
    })
    const filhaVelha = await db.etapaOperacional.create({
      data: {
        ...definicao('filha', ['src/filha/**']),
        dependeDe: ['quebrada'],
        revisaoId: rodape.revisaoId,
      },
    })
    await db.$transaction((tx) => descartarEtapa(tx, quebrada.id, AGORA, admin.usuarioId))
    expect(
      (await db.etapaOperacional.findUniqueOrThrow({ where: { id: filhaVelha.id } })).motivo,
    ).toBe('dependia de parte descartada pelo dono')

    // um ajuste do plano que ainda lista a parte descartada e acrescenta outras
    await registrarPlanoAprovado(admin, {
      demandaId: id,
      conteudo: { objetivo: 'y', triagem: { risco: 'baixo', mexeEm: 'rodapé' } },
      etapas: [
        {
          chave: rodape.chave,
          tipo: 'implementacao',
          papel: rodape.papel,
          instrucoes: rodape.instrucoes,
          verificacao: rodape.verificacao,
          repositorioId,
          arquivos: rodape.arquivos,
          dependeDe: [],
          prioridade: 0,
        },
        definicao('quebrada', ['src/quebrada/**']),
        definicao('extra', ['src/extra/**']),
        // depende da descartada: sairia pendente para sempre
        { ...definicao('presa', ['src/presa/**']), dependeDe: ['quebrada'] },
        // dependia da descartada na versão anterior e saiu junto; agora não depende mais: nasce de novo
        definicao('filha', ['src/filha/**']),
      ],
    })
    const etapas = await db.etapaOperacional.findMany({
      where: { revisao: { estado: 'aprovada' } },
      orderBy: { chave: 'asc' },
      select: { chave: true, estado: true, motivo: true, id: true },
    })
    expect(etapas.map((e) => [e.chave, e.estado, e.motivo])).toEqual([
      ['extra', 'pendente', null],
      ['filha', 'pendente', null],
      ['presa', 'cancelada', 'dependia de parte descartada pelo dono'],
      ['quebrada', 'cancelada', 'descartada pelo dono'],
      [rodape.chave, 'mergeada', null],
    ])
    expect(etapas.find((e) => e.chave === 'filha')!.id).not.toBe(filhaVelha.id)
    expect(etapas.find((e) => e.chave === 'quebrada')).toMatchObject({
      id: quebrada.id,
      motivo: 'descartada pelo dono',
    })
  })

  test('a trava da máquina que vai ao dono: a demanda trava de novo com o motivo novo (vira item do Decidir)', async () => {
    const id = await demandaComPlano()
    await sincronizarDemandasV2(AGORA)
    const daMaquina = 'a máquina falhou 10 vezes seguidas na verificação: estourou o tempo'
    await db.etapaOperacional.updateMany({ data: { estado: 'bloqueada', motivo: daMaquina } })
    const motivo = async () =>
      (await db.demanda.findUniqueOrThrow({ where: { id } })).esperaMotivo ?? ''
    await sincronizarDemandasV2(AGORA)
    expect(await motivo()).toContain(daMaquina)
    const travas = () => db.eventoDaDemanda.count({ where: { demandaId: id, tipo: 'travada' } })
    expect(await travas()).toBe(1)

    const aoDono =
      'precisa do dono: a máquina continua falhando depois de 3 voltas automáticas (estourou o tempo)'
    await db.etapaOperacional.updateMany({ data: { motivo: aoDono } })
    await sincronizarDemandasV2(AGORA)
    expect(await demanda(id)).toMatchObject({ espera: 'travada' })
    expect(await motivo()).toContain(aoDono)
    expect(await travas()).toBe(2)
    // e não repete
    await sincronizarDemandasV2(AGORA)
    expect(await travas()).toBe(2)
  })

  test('versão ilegível não é gravada', async () => {
    const lixo = (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch
    expect(await conferirVersoesAutomaticas(AGORA, lixo)).toBe(0)
  })

  test('demanda do motor legado não é tocada', async () => {
    await db.projeto.update({ where: { id: projetoId }, data: { motorPadrao: 'legado' } })
    const { id } = await db.$transaction((tx) =>
      abrirDemanda(
        tx,
        {
          projetoId,
          repositorioId,
          titulo: 'Do legado',
          descricao: null,
          tipo: null,
          nivel: 'vai_sozinho',
          temTela: false,
          origem: 'flow',
          usuarioId: admin.usuarioId,
        },
        AGORA,
      ),
    )
    await sincronizarDemandasV2(AGORA)
    expect(await eventos(id)).not.toContain('triagem')
  })

  test('plano novo depois da entrega é recusado', async () => {
    const id = await demandaComPlano()
    await db.demanda.update({ where: { id }, data: { entregueEm: AGORA } })
    await expect(
      registrarPlanoAprovado(admin, {
        demandaId: id,
        conteudo: { o: 2 },
        etapas: [
          {
            chave: 'outra',
            tipo: 'implementacao',
            papel: 'engenheiro',
            instrucoes: 'x',
            verificacao: 'true',
            repositorioId,
            arquivos: ['x'],
            dependeDe: [],
            prioridade: 0,
          },
        ],
      }),
    ).rejects.toThrow(/entregue/)
  })
})

describe('fila de publicação com deploy automático', () => {
  test('pedido pendente no repositório que se publica sozinho é dispensado, sem disparar nada', async () => {
    await db.pedidoDePublicacao.create({
      data: {
        repositorioId,
        commit: SHA,
        estado: 'NA_FILA',
        modo: 'IMEDIATO',
        descricao: 'pedido legado',
      } as never,
    })
    const chamadas: string[] = []
    const fonte = new Proxy(
      {},
      {
        get: (_alvo, nome) => async () => {
          chamadas.push(String(nome))
          return null
        },
      },
    )
    await processarFilaDePublicacao(fonte as unknown as FonteGitHub, AGORA)
    const pedido = await db.pedidoDePublicacao.findFirstOrThrow({ where: { repositorioId } })
    expect(pedido.estado).toBe('DISPENSADO')
    expect(chamadas).not.toContain('dispararWorkflow')
  })
})

describe('mais de um repositório (M5c)', () => {
  test('etapas em dois repositórios do projeto: uma parte por repositório, cada uma feita e publicada', async () => {
    const api = await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9302),
        instalacaoId: BigInt(1),
        nomeCompleto: 'PauloRhyanK/flow-api',
        urlHtml: 'https://github.com/PauloRhyanK/flow-api',
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
    await db.configuracaoDePublicacao.create({
      data: { repositorioId: api.id, workflow: 'deploy.yml' },
    })
    const { id } = await db.$transaction((tx) =>
      abrirDemanda(
        tx,
        {
          projetoId,
          repositorioId,
          titulo: 'Em dois repositórios',
          descricao: null,
          tipo: 'ajuste',
          nivel: 'vai_sozinho',
          temTela: false,
          origem: 'flow',
          usuarioId: admin.usuarioId,
        },
        AGORA,
      ),
    )
    const etapa = (chave: string, repo: string) => ({
      chave,
      tipo: 'implementacao' as const,
      papel: 'engenheiro',
      instrucoes: 'x',
      verificacao: 'pnpm test',
      repositorioId: repo,
      arquivos: [`src/${chave}/**`],
      dependeDe: [],
      prioridade: 0,
    })
    await registrarPlanoAprovado(admin, {
      demandaId: id,
      conteudo: { objetivo: 'x', triagem: { risco: 'baixo' } },
      etapas: [etapa('web', repositorioId), etapa('api', api.id)],
    })
    await sincronizarDemandasV2(AGORA)
    const partes = await db.parteDaDemanda.findMany({
      where: { demandaId: id },
      orderBy: { ordem: 'asc' },
      select: { chave: true, estado: true, chegaAoAr: true },
    })
    expect(partes).toEqual([
      expect.objectContaining({ chegaAoAr: 'VERSAO' }),
      { chave: 'flow-api', estado: 'EM_CURSO', chegaAoAr: 'PUBLICACAO' },
    ])

    const PR_API = 'https://github.com/PauloRhyanK/flow-api/pull/5'
    await db.etapaOperacional.updateMany({
      where: { chave: 'web' },
      data: { estado: 'mergeada', prUrl: PR },
    })
    await db.etapaOperacional.updateMany({
      where: { chave: 'api' },
      data: { estado: 'mergeada', prUrl: PR_API },
    })
    for (const [repo, numero, url, sha] of [
      [repositorioId, 301, PR, SHA],
      [api.id, 5, PR_API, 'f'.repeat(40)],
    ] as const) {
      await db.pullRequestGitHub.create({
        data: {
          repositorioId: repo,
          githubId: BigInt(numero + 1000),
          numero,
          titulo: 'x',
          estado: 'MERGEADO',
          rascunho: false,
          urlHtml: url,
          branch: 'fabrica/x',
          shaHead: 'd'.repeat(40),
          shaMerge: sha,
          issuesReferenciadas: [],
          mergeadoNoGitHub: AGORA,
          atualizadoNoGitHub: AGORA,
          sincronizadoEm: AGORA,
        } as never,
      })
    }
    await sincronizarDemandasV2(AGORA)
    const depois = await db.parteDaDemanda.findMany({
      where: { demandaId: id },
      orderBy: { ordem: 'asc' },
      select: { chave: true, estado: true, commitAlvo: true, pedidoId: true },
    })
    expect(depois[1]).toMatchObject({ chave: 'flow-api', commitAlvo: 'f'.repeat(40) })
    expect(depois[1]!.pedidoId).not.toBeNull() // a parte por publicação pediu a sua
    expect(depois[0]).toMatchObject({ commitAlvo: SHA, pedidoId: null }) // a de versão espera a versão
  })

  test('repositório de outro projeto continua recusado no plano', async () => {
    const outro = await db.projeto.create({ data: { nome: 'Outro', nomeNormalizado: 'outro' } })
    const alheio = await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9303),
        instalacaoId: BigInt(1),
        nomeCompleto: 'PauloRhyanK/alheio',
        urlHtml: 'https://github.com/PauloRhyanK/alheio',
        privado: false,
        projetoId: outro.id,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
    const { id } = await db.$transaction((tx) =>
      abrirDemanda(
        tx,
        {
          projetoId,
          repositorioId,
          titulo: 'x',
          descricao: null,
          tipo: 'ajuste',
          nivel: 'vai_sozinho',
          temTela: false,
          origem: 'flow',
          usuarioId: admin.usuarioId,
        },
        AGORA,
      ),
    )
    await expect(
      registrarPlanoAprovado(admin, {
        demandaId: id,
        conteudo: { objetivo: 'x' },
        etapas: [
          {
            chave: 'a',
            tipo: 'implementacao',
            papel: 'engenheiro',
            instrucoes: 'x',
            verificacao: 'pnpm test',
            repositorioId: alheio.id,
            arquivos: ['src/**'],
            dependeDe: [],
            prioridade: 0,
          },
        ],
      }),
    ).rejects.toThrow(/projeto da demanda/)
  })
})
