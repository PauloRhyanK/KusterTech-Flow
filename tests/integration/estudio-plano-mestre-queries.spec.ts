/** Leituras das telas 6 (Plano mestre) e 8 (Aprovação) do Estúdio (E13b, E14). Dados fictícios. */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import {
  obterAprovacao,
  obterPlanoMestre,
  temPlanoMestre,
} from '@/modules/estudio/plano-mestre-queries'
import { aprovarPlanoMestre, pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { obterConversa } from '@/modules/estudio/queries'
import { pedir, planoPronto, responder } from './estudio-aprovacao-cenario'
import {
  ideiaEmConversa,
  min,
  prepararAmbiente,
  registro,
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

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-plano-queries@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

async function leitorDeOutroCliente(): Promise<Sujeito> {
  const outro = (
    await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
  ).id
  return { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: outro }] }
}

describe('obterPlanoMestre (tela 6)', () => {
  test('ideia sem plano → null', async () => {
    const ideiaId = await ideiaEmConversa(a)
    expect(await obterPlanoMestre(a.admin, ideiaId, min(0))).toBeNull()
  })

  test('montando: sem versão ainda, avisa que o parceiro está montando', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await pedirConsolidacao(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: a.repositorioId, temTela: false },
      min(-1),
    )
    const t = await obterPlanoMestre(a.admin, ideiaId, min(0))
    expect(t?.estado).toBe('consolidando')
    expect(t?.esperando).toBe('O parceiro está montando o plano…')
    expect(t?.demandas).toEqual([])
    expect(t?.rotulo).toBe('Plano mestre')
  })

  test('o plano do protótipo: rótulo, cartões, chips e "O que vai para a Fábrica"', async () => {
    const p = await planoPronto(a)
    const t = await obterPlanoMestre(a.admin, p.ideiaId, min(0))
    expect(t?.rotulo).toBe('Plano mestre · v1 do planejador')
    expect(t?.resumo).toMatch(/^Grande demais para uma demanda só/)
    expect(t?.demandas.map((d) => [d.numero, d.liberacao, d.chip, d.espera])).toEqual([
      [1, 'Começa quando você aprovar', 'portal-1 · sem tela', null],
      [2, 'Depois da 1 no ar', 'Telas 1, 2 e 3 · desenhos aprovados', null],
      [3, 'Depois da 1 no ar', 'Tela 4 · desenho aprovado', null],
      [4, 'Depois da 2 e da 3 no ar', 'portal-1 · sem tela', 'Espera: WhatsApp ou e-mail?'],
    ])
    expect(t?.leva).toEqual({ decisoes: 2, desenhos: 4, criterios: 13, materiais: 1 })
    expect(t?.desatualizado).toBe(false)
    expect(t?.problemas).toEqual([])
    expect(t?.aprovado).toBeNull()
  })

  test('desatualizado depois de aprovar uma decisão nova, com o que refazer', async () => {
    const p = await planoPronto(a)
    await registro(p.ideiaId, 'Confirmação por WhatsApp.', 'decisao', 'aprovada')
    const t = await obterPlanoMestre(a.admin, p.ideiaId, min(0))
    expect(t?.desatualizado).toBe(true)
    expect(t?.refazer).toEqual({
      projetoId: a.portal,
      repositorioId: a.repositorioId,
      temTela: true,
      titulo: 'Agenda online da Clínica Exemplo',
      telas: [...p.telas].sort(),
    })
    // pediu de novo: a versão nova vem, a linha some
    await pedirConsolidacao(a.admin, p.ideiaId, { ...t!.refazer, temTela: true }, min(1))
    expect((await obterPlanoMestre(a.admin, p.ideiaId, min(2)))?.desatualizado).toBe(false)
  })

  test('inválida lista os problemas', async () => {
    const p = await planoPronto(a)
    await db.revisaoDoPlanoMestre.update({
      where: { id: p.revisaoId },
      data: { estado: 'invalida', problemas: ['A demanda 3 não diz o repositório.'] },
    })
    const t = await obterPlanoMestre(a.admin, p.ideiaId, min(0))
    expect(t?.problemas).toEqual(['A demanda 3 não diz o repositório.'])
    expect(t?.desatualizado).toBe(false)
  })

  test('depois de aprovado, cada cartão mostra o andamento da filha', async () => {
    const p = await planoPronto(a)
    const { demandas } = await aprovarPlanoMestre(
      a.admin,
      p.ideiaId,
      { revisaoId: p.revisaoId, hash: p.hash },
      new Date('2026-12-01T15:10:00.000Z'),
    )
    const t = await obterPlanoMestre(a.admin, p.ideiaId, min(20))
    expect(t?.rotulo).toBe('Plano mestre · aprovado em 01/12')
    expect(t?.aprovado).toEqual({
      pendencias: [
        {
          id: p.pendenciaId,
          texto: 'WhatsApp ou e-mail?',
          rotulo: 'bloqueia a demanda 4 do plano',
        },
      ],
    })
    expect(t?.demandas.map((d) => d.andamento?.rotulo)).toEqual([
      'Na Fábrica',
      'Depois da 1 no ar',
      'Depois da 1 no ar',
      'Depois da 2 e da 3 no ar',
    ])
    expect(t?.demandas[0]?.andamento?.href).toBe(`/demandas/${demandas[0]!.id}`)
    expect(t?.desatualizado).toBe(false)
    // o painel da conversa diz qual filha a pendência segura
    const conversa = await obterConversa(a.admin, p.ideiaId, min(20))
    expect(conversa?.painel.pendencias.find((x) => x.id === p.pendenciaId)?.detalhe).toBe(
      'bloqueia a demanda 4 do plano',
    )
  })

  test('uma demanda: mostra a demanda criada', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const { planoMestreId } = await pedirConsolidacao(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: a.repositorioId, temTela: false },
      min(-1),
    )
    await db.planoMestre.update({ where: { id: planoMestreId }, data: { estado: 'uma_demanda' } })
    let t = await obterPlanoMestre(a.admin, ideiaId, min(0))
    expect(t?.umaDemanda).toEqual({ demandaId: null })
    const d = await db.demanda.create({
      data: {
        projetoId: a.portal,
        titulo: 'Agenda online',
        descricao: '',
        nivel: 'VAI_SOZINHO',
        temTela: false,
        origem: 'FLOW',
        repositorioId: a.repositorioId,
        etapas: [],
        etapaAtual: 'planejamento',
        ideiaId,
      } as never,
    })
    t = await obterPlanoMestre(a.admin, ideiaId, min(0))
    expect(t?.umaDemanda).toEqual({ demandaId: d.id })
  })

  test('uma com pendência que bloqueia: espera você, sem "refazendo", e a conversa volta a consolidar', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await registro(ideiaId, 'WhatsApp ou e-mail?', 'pendencia', 'aberta', true)
    await pedirConsolidacao(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: a.repositorioId, temTela: false },
      min(-5),
    )
    expect(await temPlanoMestre(a.admin, ideiaId)).toBe(true)
    const t = await pedir(a, min(-4))
    expect(t?.finalidade).toBe('consolidar')
    const uma = { tipo: 'uma', resumo: 'Pequeno.', criterios: ['Funciona no celular.'] }
    expect(await responder(a, t!, uma, min(-4))).toBe('aplicado')
    const tela = await obterPlanoMestre(a.admin, ideiaId, min(0))
    expect(tela?.estado).toBe('espera_o_dono')
    expect(tela?.esperaVoce).toEqual(['Responda o que está esperando você antes de consolidar.'])
    expect(tela?.problemas).toEqual([])
    expect(tela?.esperando).toBeNull()
    // sem saída na tela 6, não: a conversa volta a "Consolidar plano"
    expect(await temPlanoMestre(a.admin, ideiaId)).toBe(false)
  })

  test('leitor sem acesso recebe null', async () => {
    const p = await planoPronto(a)
    expect(await obterPlanoMestre(await leitorDeOutroCliente(), p.ideiaId, min(0))).toBeNull()
  })
})

describe('obterAprovacao (tela 8)', () => {
  test('o plano pronto do protótipo: conferências, botão e frase', async () => {
    const p = await planoPronto(a)
    const t = await obterAprovacao(a.admin, p.ideiaId, min(0))
    expect(t?.conferencias.map((c) => [c.texto, c.detalhe, c.tom])).toEqual([
      ['2 decisões aprovadas', '1 pendência fecha antes da demanda 4', 'ok'],
      ['4 de 4 desenhos aprovados', 'É protótipo, não código pronto', 'ok'],
      ['Plano mestre com 4 demandas', '13 critérios de aceite', 'ok'],
      ['Crítico: nenhum bloqueador', '2 riscos aceitos por você', 'warn'],
    ])
    expect(t?.botao).toBe('Aprovar e liberar a demanda 1')
    expect(t?.depois).toBe('As demandas 2 e 3 começam sozinhas quando a 1 estiver no ar.')
    expect(t?.quemFaz).toEqual({
      implementacao: 'A Fábrica escolhe pela regra (P3)',
      revisao: 'Independente, pela regra de sempre',
      cota: 'Espera e avisa. Nada troca sozinho.',
    })
    expect(t?.revisao).toEqual({ id: p.revisaoId, hash: p.hash })
    expect(t?.pode).toEqual({ ok: true })
    expect(t?.pedidoDoCliente).toBe(false)
    expect(t?.aprovado).toBeNull()
  })

  test('pedido de cliente aparece; modelo escolhido vai em "Quem faz"', async () => {
    const p = await planoPronto(a)
    await db.ideia.update({
      where: { id: p.ideiaId },
      data: { pedidoDoCliente: true, modeloEscolhido: 'claude:sonnet' },
    })
    const t = await obterAprovacao(a.admin, p.ideiaId, min(0))
    expect(t?.pedidoDoCliente).toBe(true)
    expect(t?.quemFaz.implementacao).toMatch(/^Claude · Sonnet/)
  })

  test('ideia vinda de relato é pedido de cliente (mesma regra do service)', async () => {
    const p = await planoPronto(a)
    await db.ideia.update({
      where: { id: p.ideiaId },
      data: { pedidoDoCliente: false, origemExterna: 'relato' },
    })
    expect((await obterAprovacao(a.admin, p.ideiaId, min(0)))?.pedidoDoCliente).toBe(true)
  })

  test('painel mudou: não pode, com o motivo', async () => {
    const p = await planoPronto(a)
    await registro(p.ideiaId, 'Confirmação por WhatsApp.', 'decisao', 'aprovada')
    const t = await obterAprovacao(a.admin, p.ideiaId, min(0))
    expect(t?.pode).toEqual({
      ok: false,
      motivo: 'O painel mudou depois desta versão; consolide de novo.',
    })
  })

  test('depois de aprovar mostra o bloco de sucesso', async () => {
    const p = await planoPronto(a)
    await aprovarPlanoMestre(a.admin, p.ideiaId, { revisaoId: p.revisaoId, hash: p.hash }, min(0))
    const t = await obterAprovacao(a.admin, p.ideiaId, min(1))
    expect(t?.aprovado).toEqual({ demandas: 4 })
    expect(t?.pode.ok).toBe(false)
  })

  test('sem plano → null', async () => {
    const ideiaId = await ideiaEmConversa(a)
    expect(await obterAprovacao(a.admin, ideiaId, min(0))).toBeNull()
  })

  test('leitor sem acesso → null', async () => {
    const p = await planoPronto(a)
    expect(await obterAprovacao(await leitorDeOutroCliente(), p.ideiaId, min(0))).toBeNull()
  })
})
