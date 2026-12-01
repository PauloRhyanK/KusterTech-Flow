import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { criticaDoPrototipo, planoDoPrototipo } from '@/modules/estudio/__fixtures__/plano-mestre'
import {
  decidirAchado,
  pedirConsolidacao,
  pedirCorrecao,
  pedirRevisaoDoCritico,
} from '@/modules/estudio/plano-mestre-service'
import {
  achadosDaRevisao,
  AVISO_DAS_FALHAS_DO_CRITICO,
  AVISO_DO_BLOQUEADOR_NA_TERCEIRA,
  lerBaseDoPainel,
  podeAprovarPlanoMestre,
  type AcaoNoAchado,
} from '@/modules/estudio/plano-mestre'
import { anexarReuniaoNaIdeia } from '@/modules/estudio/reunioes-da-ideia'
import { lerFerramentasDoTurno } from '@/modules/estudio/turno'
import type { PacoteDaConsolidacao, PacoteDaCritica } from '@/modules/estudio/turno-plano-mestre'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import {
  AGORA,
  canvasCom,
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
  a = await prepararAmbiente('admin-critica-plano@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

async function pedir(agora: Date = AGORA): Promise<TarefaParaWorker | null> {
  const r = await pedirTarefa(`Bearer ${a.token}`, agora, 'planejamento,estudio')
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

const responder = (t: TarefaParaWorker, saida: unknown, agora: Date = AGORA) =>
  receberResultadoDoTurno(
    a.workerId,
    {
      idExterno: randomUUID(),
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: t.modelo ?? 'opus', saida },
    },
    agora,
  )

async function ideiaConsolidando() {
  const ideiaId = await ideiaEmConversa(a)
  const telas = await canvasCom(ideiaId, [['aprovada'], ['aprovada'], ['aprovada'], ['aprovada']])
  const pendenciaId = await registro(ideiaId, 'WhatsApp ou e-mail?', 'pendencia', 'aberta', true)
  const ids = telas.map((t) => t.telaId) as [string, string, string, string]
  const { planoMestreId } = await pedirConsolidacao(
    a.admin,
    ideiaId,
    { projetoId: null, repositorioId: a.repositorioId, temTela: true, telas: ids },
    min(-1),
  )
  const plano = planoDoPrototipo({ repositorioId: a.repositorioId, telas: ids, pendenciaId })
  return { ideiaId, planoMestreId, plano }
}

/** O consolidar responde com o plano do protótipo (revisão válida). */
async function consolidar(plano: unknown, agora: Date): Promise<PacoteDaConsolidacao> {
  const t = await pedir(agora)
  expect(t?.finalidade).toBe('consolidar')
  expect(await responder(t!, plano, agora)).toBe('aplicado')
  return t!.consolidacao!
}

/** O crítico do plano mestre responde com a crítica dada. */
async function criticar(critica: unknown, agora: Date): Promise<PacoteDaCritica> {
  const t = await pedir(agora)
  expect(t?.finalidade).toBe('criticar_plano')
  expect(await responder(t!, critica, agora)).toBe('aplicado')
  return t!.criticaDoPlano!
}

const ultimaRevisao = (planoMestreId: string) =>
  db.revisaoDoPlanoMestre.findFirstOrThrow({
    where: { planoMestreId },
    orderBy: { numero: 'desc' },
  })
const planoMestre = (id: string) => db.planoMestre.findUniqueOrThrow({ where: { id } })

const SO_IMPORTANTES = {
  veredito: 'aprovado',
  resumo: '',
  achados: [
    { gravidade: 'media', texto: 'Sem limite de pedidos por celular. Pode encher a agenda.' },
    { gravidade: 'media', texto: 'Fuso não citado. Clínica e servidor em fusos diferentes.' },
    { gravidade: 'baixa', texto: 'Ordenar o painel por horário.' },
  ],
}
const SO_BLOQUEADOR = {
  veredito: 'ajustar',
  resumo: '',
  achados: [{ gravidade: 'alta', texto: 'Qualquer usuário vê os pacientes. É dado de saúde.' }],
}

const decidir = (revisaoId: string, indice: number, acao: AcaoNoAchado, nota?: string) =>
  decidirAchado(a.admin, revisaoId, { indice, acao, ...(nota ? { nota } : {}) }, min(30))

describe('crítico do plano mestre (E15a)', () => {
  test('a reunião anexada vai ao consolidar e ao crítico do plano, como dado (E16)', async () => {
    const { ideiaId, plano } = await ideiaConsolidando()
    const fonte = await db.fonteDeConhecimento.create({
      data: {
        titulo: 'Reunião com a clínica',
        tipo: 'audio',
        projetoId: a.portal,
        clienteId: a.clinica,
        estado: 'disponivel',
        dataDoDocumento: new Date('2026-11-12T13:00:00Z'),
        duracaoSeg: 1200,
        consentimento: 'teste',
        criadaPorId: a.admin.usuarioId,
        revisoes: {
          create: {
            numero: 1,
            hash: `h-${randomUUID()}`,
            tamanho: 10,
            mime: 'audio/ogg',
            caminho: null,
            fragmentos: {
              create: [{ ordem: 0, inicioSeg: 780, fimSeg: 900, texto: 'Retorno até 30 dias.' }],
            },
          },
        },
      },
    })
    await anexarReuniaoNaIdeia(a.admin, ideiaId, fonte.id, AGORA)
    const p1 = await consolidar(plano, min(1))
    expect(p1.reunioes.map((r) => r.fonteId)).toEqual([fonte.id])
    const t = await pedir(min(2))
    expect(t?.finalidade).toBe('criticar_plano')
    expect(t!.criticaDoPlano!.reunioes.map((r) => r.trechos)).toEqual([
      [{ inicioSeg: 780, fimSeg: 900, texto: 'Retorno até 30 dias.' }],
    ])
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(lerFerramentasDoTurno(turno.ferramentas)).toMatchObject({
      liberadas: [],
      web: false,
      fontes: [{ fonteId: fonte.id, duracaoSeg: 900, trechos: [[780, 900]] }],
    })
  })

  test('revisão validada chama o crítico com o outro modelo e o pacote da crítica', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    const r = await ultimaRevisao(planoMestreId)
    const t = await pedir(min(1))
    expect(t).toMatchObject({
      finalidade: 'criticar_plano',
      papel: 'critico',
      etapaChave: 'estudio',
      tipoDaEtapa: 'leitura',
      modelo: 'sonnet',
      executor: 'claude',
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ finalidade: 'criticar_plano', revisaoId: r.id, modelo: 'sonnet' })
    const p = t!.criticaDoPlano!
    expect(p.plano).toEqual({ numero: 1, conteudo: plano })
    expect(p).toMatchObject({ rodada: 1, maxRodadas: 3, historico: [], decisoesSobreAchados: [] })
    expect(p.projeto.repositorios).toEqual([{ id: a.repositorioId, nome: 'exemplo/portal-1' }])
    expect(p.telas).toHaveLength(4)
    expect(p.painel.pendenciasAbertas).toHaveLength(1)
    // a revisão continua com o turno do consolidar; o do crítico fica no turno
    expect(r.turnoId).not.toBe(t!.execucaoId)
    // um turno por ideia por vez
    expect((await pedir(min(1)))?.finalidade ?? null).toBeNull()
  })

  test('parceiro Sonnet: o crítico roda no Opus', async () => {
    const { ideiaId, plano } = await ideiaConsolidando()
    await db.ideia.update({ where: { id: ideiaId }, data: { parceiro: 'claude:sonnet' } })
    const t = await pedir()
    expect(t?.modelo).toBe('sonnet')
    await responder(t!, plano)
    expect(await pedir(min(1))).toMatchObject({ finalidade: 'criticar_plano', modelo: 'opus' })
  })

  test('crítico sem conta para o outro modelo espera e avisa; nunca roda no modelo do parceiro', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await db.contaDeExecucao.updateMany({
      where: { executor: 'claude' },
      data: { modelos: ['opus'] },
    })
    expect(await pedir(min(1))).toBeNull()
    expect(await pedir(min(2))).toBeNull()
    const avisos = await db.mensagemDaIdeia.findMany({
      where: { ideiaId, autor: 'sistema', texto: { startsWith: 'O crítico roda' } },
    })
    expect(avisos.map((m) => m.texto)).toEqual([
      'O crítico roda no Claude Sonnet, que não está em nenhuma máquina agora; a revisão espera.',
    ])
    expect(await db.turnoDePlanejamento.count({ where: { finalidade: 'criticar_plano' } })).toBe(0)
    expect((await planoMestre(planoMestreId)).estado).toBe('em_critica')
    await db.contaDeExecucao.updateMany({
      where: { executor: 'claude' },
      data: { modelos: ['opus', 'sonnet', 'haiku'] },
    })
    expect(await pedir(min(3))).toMatchObject({ finalidade: 'criticar_plano', modelo: 'sonnet' })
  })

  test('achado alta na rodada 1 faz o consolidar refazer sozinho com o histórico', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await criticar(criticaDoPrototipo(), min(1))
    const r1 = await ultimaRevisao(planoMestreId)
    expect(r1).toMatchObject({ numero: 1, estado: 'validada', modeloCritico: 'sonnet' })
    expect(r1.critica).toMatchObject({ veredito: 'ajustar', vereditoDoCritico: 'ajustar' })
    const pm = await planoMestre(planoMestreId)
    expect(pm).toMatchObject({ estado: 'em_critica', rodadasSemODono: 1 })
    expect(
      await db.mensagemDaIdeia.count({
        where: {
          ideiaId,
          autor: 'sistema',
          texto: 'O crítico revisou o plano: 1 bloqueador, 2 importantes, 3 sugestões.',
        },
      }),
    ).toBe(1)

    const p = await consolidar(plano, min(2))
    expect(p.motivo).toBe('ajuste_do_critico')
    expect(p.revisao).toMatchObject({ numero: 1 })
    expect(p.revisao!.critica).toMatchObject({ veredito: 'ajustar' })
    const r2 = await ultimaRevisao(planoMestreId)
    expect(r2).toMatchObject({
      numero: 2,
      rodada: 2,
      motivo: 'ajuste_do_critico',
      estado: 'validada',
    })
    expect((await db.revisaoDoPlanoMestre.findUniqueOrThrow({ where: { id: r1.id } })).estado).toBe(
      'substituida',
    )

    // o crítico da versão 2 recebe a 1 no histórico (#340)
    const c2 = await criticar({ veredito: 'aprovado', achados: [], resumo: '' }, min(3))
    expect(c2.rodada).toBe(2)
    expect(c2.historico).toEqual([
      expect.objectContaining({
        numero: 1,
        critica: expect.objectContaining({ achados: expect.any(Array) }),
      }),
    ])
    expect(await ultimaRevisao(planoMestreId)).toMatchObject({ estado: 'criticada' })
    expect((await planoMestre(planoMestreId)).estado).toBe('pronto')
    // pronto: nada sai sozinho
    expect((await pedir(min(4)))?.finalidade ?? '').not.toMatch(/consolidar|criticar_plano/)
  })

  test('a versão 2 leva o achado da 1 no histórico e as decisões do dono', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await criticar(SO_IMPORTANTES, min(1))
    expect(await planoMestre(planoMestreId)).toMatchObject({
      estado: 'espera_o_dono',
      rodadasSemODono: 1,
    })
    const r1 = await ultimaRevisao(planoMestreId)
    expect(r1.estado).toBe('criticada')
    await decidir(r1.id, 0, 'aceitar_risco', 'Vale o risco no começo.')
    await decidir(r1.id, 1, 'corrigir')
    const pm = await planoMestre(planoMestreId)
    expect(pm).toMatchObject({ estado: 'em_critica', rodadasSemODono: 0 })
    expect(pm.pedidoDoDono).toContain('Fuso não citado.')

    const p = await consolidar(plano, min(31))
    expect(p.motivo).toBe('pedido_do_dono')
    expect(p.pedidoDoDono).toContain('Fuso não citado.')
    expect(p.historico).toEqual([expect.objectContaining({ numero: 1 })])
    expect(p.decisoesSobreAchados).toEqual([
      {
        revisao: 1,
        texto: 'Sem limite de pedidos por celular. Pode encher a agenda.',
        gravidade: 'media',
        chave: 'sem limite de pedidos por celular',
        acao: 'aceitar_risco',
        nota: 'Vale o risco no começo.',
      },
      {
        revisao: 1,
        texto: 'Fuso não citado. Clínica e servidor em fusos diferentes.',
        gravidade: 'media',
        chave: 'fuso nao citado',
        acao: 'corrigir',
        nota: null,
      },
    ])
    const r2 = await ultimaRevisao(planoMestreId)
    expect(r2).toMatchObject({ numero: 2, rodada: 1, motivo: 'pedido_do_dono' })
    expect((await planoMestre(planoMestreId)).pedidoDoDono).toBeNull()

    const c = await criticar({ veredito: 'aprovado', achados: [], resumo: '' }, min(32))
    expect(c.historico.map((h) => h.numero)).toEqual([1])
    expect(c.decisoesSobreAchados.map((d) => d.acao)).toEqual(['aceitar_risco', 'corrigir'])
  })

  test('alta na rodada 3 para e avisa uma vez; pedir correção abre rodada nova', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    for (let i = 0; i < 3; i++) {
      await consolidar(plano, min(i * 10))
      await criticar(SO_BLOQUEADOR, min(i * 10 + 1))
    }
    const pm = await planoMestre(planoMestreId)
    expect(pm).toMatchObject({ estado: 'espera_o_dono', rodadasSemODono: 3 })
    expect(await ultimaRevisao(planoMestreId)).toMatchObject({ numero: 3, rodada: 3 })
    for (const m of [40, 41, 42]) {
      expect((await pedir(min(m)))?.finalidade ?? '').not.toMatch(/consolidar|criticar_plano/)
    }
    expect(
      await db.mensagemDaIdeia.count({
        where: { ideiaId, texto: AVISO_DO_BLOQUEADOR_NA_TERCEIRA },
      }),
    ).toBe(1)

    await pedirCorrecao(a.admin, ideiaId, 'Use o papel recepção para o painel.', min(50))
    expect(await planoMestre(planoMestreId)).toMatchObject({
      estado: 'em_critica',
      rodadasSemODono: 0,
      pedidoDoDono: 'Use o papel recepção para o painel.',
    })
    const p = await consolidar(plano, min(51))
    expect(p.motivo).toBe('pedido_do_dono')
    expect(await ultimaRevisao(planoMestreId)).toMatchObject({ numero: 4, rodada: 1 })
  })

  test('aceitar como risco registra autor, data, texto e gravidade', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await criticar(SO_IMPORTANTES, min(1))
    const r = await ultimaRevisao(planoMestreId)
    await decidir(r.id, 0, 'aceitar_risco', 'Vale o risco no começo.')
    const d = await db.decisaoSobreAchado.findFirstOrThrow({ where: { revisaoId: r.id } })
    expect(d).toMatchObject({
      indice: 0,
      gravidade: 'media',
      texto: 'Sem limite de pedidos por celular. Pode encher a agenda.',
      acao: 'aceitar_risco',
      nota: 'Vale o risco no começo.',
      decididoPorId: a.admin.usuarioId,
      decididoEm: min(30),
    })
    // um importante ainda sem decisão: o plano espera o dono
    expect((await planoMestre(planoMestreId)).estado).toBe('espera_o_dono')
    await decidir(r.id, 1, 'aceitar_risco')
    expect((await planoMestre(planoMestreId)).estado).toBe('pronto')
  })

  test('corrigir um importante abre rodada nova com o pedido e zera as rodadas', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await criticar(SO_BLOQUEADOR, min(1))
    await consolidar(plano, min(2))
    await criticar(SO_IMPORTANTES, min(3))
    expect(await planoMestre(planoMestreId)).toMatchObject({
      estado: 'espera_o_dono',
      rodadasSemODono: 2,
    })
    const r2 = await ultimaRevisao(planoMestreId)
    await decidir(r2.id, 1, 'corrigir')
    expect(await planoMestre(planoMestreId)).toMatchObject({
      estado: 'em_critica',
      rodadasSemODono: 0,
    })
    const p = await consolidar(plano, min(31))
    expect(p.motivo).toBe('pedido_do_dono')
    expect(await ultimaRevisao(planoMestreId)).toMatchObject({ numero: 3, rodada: 1 })
  })

  test('discordar do bloqueador libera a aprovação', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await criticar(criticaDoPrototipo(), min(1))
    const r = await ultimaRevisao(planoMestreId)
    await decidir(r.id, 0, 'discordar', 'Só a recepção usa o Flow da clínica.')
    // bloqueador decidido: a revisão vale como criticada e o parceiro não refaz sozinho
    expect(await ultimaRevisao(planoMestreId)).toMatchObject({ estado: 'criticada' })
    expect((await planoMestre(planoMestreId)).estado).toBe('espera_o_dono')
    await decidir(r.id, 1, 'aceitar_risco')
    await decidir(r.id, 2, 'aceitar_risco')
    expect((await planoMestre(planoMestreId)).estado).toBe('pronto')
    expect((await pedir(min(40)))?.finalidade ?? '').not.toMatch(/consolidar|criticar_plano/)

    const lida = await ultimaRevisao(planoMestreId)
    const decisoes = await db.decisaoSobreAchado.findMany({ where: { revisaoId: r.id } })
    const achados = achadosDaRevisao(
      lida.critica,
      decisoes.map((d) => ({
        indice: d.indice,
        acao: d.acao as AcaoNoAchado,
        nota: d.nota,
        por: d.decididoPorId ?? '',
        em: d.decididoEm,
      })),
    )
    const base = lerBaseDoPainel(lida.baseDoPainel)
    expect(
      podeAprovarPlanoMestre({
        plano: { estado: (await planoMestre(planoMestreId)).estado as 'pronto' },
        revisao: { estado: lida.estado, hash: lida.hash, base },
        ultima: true,
        baseAgora: base,
        achados,
        turnoEmCurso: false,
        moduloFabrica: true,
        motorV2: true,
      }),
    ).toEqual({ ok: true })
  })

  test('a mesma decisão repetida não muda nada; outra ação no achado decidido recusa', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await criticar(criticaDoPrototipo(), min(1))
    const r = await ultimaRevisao(planoMestreId)
    await decidir(r.id, 1, 'aceitar_risco', 'Vale o risco.')
    const antes = await db.decisaoSobreAchado.findFirstOrThrow({ where: { revisaoId: r.id } })
    const planoAntes = await planoMestre(planoMestreId)
    // clique duplo: sem efeito (também com o parceiro refazendo o plano, no fim)
    await decidirAchado(a.admin, r.id, { indice: 1, acao: 'aceitar_risco' }, min(40))
    expect(await db.decisaoSobreAchado.findFirstOrThrow({ where: { revisaoId: r.id } })).toEqual(
      antes,
    )
    expect(await planoMestre(planoMestreId)).toEqual(planoAntes)
    await expect(decidir(r.id, 1, 'corrigir')).rejects.toThrow('Este achado já foi decidido.')
    await expect(decidir(r.id, 0, 'aceitar_risco')).rejects.toThrow(
      'Esta ação não vale para este achado.',
    )
    await expect(decidir(r.id, 3, 'corrigir')).rejects.toThrow(
      'Esta ação não vale para este achado.',
    )
    await expect(decidir(r.id, 9, 'corrigir')).rejects.toThrow('Achado não encontrado.')
    expect(await db.decisaoSobreAchado.count()).toBe(1)
    expect((await pedir(min(41)))?.finalidade).toBe('consolidar')
    await expect(
      decidirAchado(a.admin, r.id, { indice: 1, acao: 'aceitar_risco' }, min(41)),
    ).resolves.toBeUndefined()
  })

  test('decidir achado de revisão substituída recusa (invariante 8)', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await criticar(SO_BLOQUEADOR, min(1))
    const r1 = await ultimaRevisao(planoMestreId)
    await consolidar(plano, min(2))
    await expect(decidir(r1.id, 0, 'discordar')).rejects.toThrow(
      'Esta versão do plano já foi substituída.',
    )
    expect(await db.decisaoSobreAchado.count()).toBe(0)
  })

  test('com o parceiro refazendo o plano, o dono espera para decidir', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await criticar(criticaDoPrototipo(), min(1))
    const r1 = await ultimaRevisao(planoMestreId)
    const t = await pedir(min(2))
    expect(t?.finalidade).toBe('consolidar')
    await expect(
      decidirAchado(a.admin, r1.id, { indice: 1, acao: 'aceitar_risco' }, min(2)),
    ).rejects.toThrow('Espere o parceiro terminar.')
  })

  test('resultado do crítico de revisão substituída não muda o plano', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    const t = await pedir(min(1))
    expect(t?.finalidade).toBe('criticar_plano')
    const r1 = await ultimaRevisao(planoMestreId)
    await db.revisaoDoPlanoMestre.update({ where: { id: r1.id }, data: { estado: 'substituida' } })
    expect(await responder(t!, criticaDoPrototipo(), min(1))).toBe('aplicado')
    const depois = await db.revisaoDoPlanoMestre.findUniqueOrThrow({ where: { id: r1.id } })
    expect(depois.critica).toBeNull()
    expect(await planoMestre(planoMestreId)).toMatchObject({
      estado: 'em_critica',
      rodadasSemODono: 0,
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ falhou: false })
    expect(turno.resultado).toMatchObject({ tipo: 'obsoleto' })
    expect(
      await db.mensagemDaIdeia.count({
        where: { ideiaId, texto: { startsWith: 'O crítico revisou' } },
      }),
    ).toBe(0)
  })

  test('crítica fora do contrato conta falha; três falhas avisam uma vez e o dono pede de novo', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    for (let i = 0; i < 3; i++) {
      const t = await pedir(min(1 + i * 60))
      expect(t?.finalidade).toBe('criticar_plano')
      await responder(t!, { veredito: 'talvez' }, min(1 + i * 60))
    }
    expect((await pedir(min(300)))?.finalidade ?? null).not.toBe('criticar_plano')
    expect(
      await db.mensagemDaIdeia.count({ where: { ideiaId, texto: AVISO_DAS_FALHAS_DO_CRITICO } }),
    ).toBe(1)
    expect((await planoMestre(planoMestreId)).estado).toBe('espera_o_dono')
    await pedirRevisaoDoCritico(a.admin, ideiaId, min(301))
    expect((await planoMestre(planoMestreId)).estado).toBe('em_critica')
    expect((await pedir(min(400)))?.finalidade).toBe('criticar_plano')
  })

  test('fim da cota não conta como falha do crítico', async () => {
    const { ideiaId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    for (let i = 0; i < 3; i++) {
      const t = await pedir(min(1 + i * 60))
      expect(t?.finalidade).toBe('criticar_plano')
      await receberResultadoDoTurno(
        a.workerId,
        {
          idExterno: randomUUID(),
          turnoId: t!.execucaoId,
          geracao: 1,
          resultado: { tipo: 'limite_de_uso', retornoEm: min(2 + i * 60).toISOString() },
        },
        min(1 + i * 60),
      )
    }
    expect((await pedir(min(300)))?.finalidade).toBe('criticar_plano')
    expect(
      await db.mensagemDaIdeia.count({ where: { ideiaId, texto: AVISO_DAS_FALHAS_DO_CRITICO } }),
    ).toBe(0)
  })

  test('pedir revisão do crítico: já revisada recusa; sem versão válida recusa', async () => {
    const { ideiaId, plano } = await ideiaConsolidando()
    await expect(pedirRevisaoDoCritico(a.admin, ideiaId, AGORA)).rejects.toThrow(
      'Ainda não há uma versão válida do plano para o crítico revisar.',
    )
    await consolidar(plano, AGORA)
    // ainda sem crítica: já está na vez (idempotente)
    await pedirRevisaoDoCritico(a.admin, ideiaId, AGORA)
    await criticar(SO_IMPORTANTES, min(1))
    await expect(pedirRevisaoDoCritico(a.admin, ideiaId, min(2))).rejects.toThrow(
      'O crítico já revisou esta versão.',
    )
  })

  test('leitor sem permissão ou sem podeVerIdeia não decide', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    await consolidar(plano, AGORA)
    await criticar(SO_IMPORTANTES, min(1))
    const r = await ultimaRevisao(planoMestreId)
    const leitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: null }] }
    await expect(
      decidirAchado(leitor, r.id, { indice: 0, acao: 'aceitar_risco' }, min(2)),
    ).rejects.toBeInstanceOf(ErroDeAutorizacao)
    await expect(pedirCorrecao(leitor, ideiaId, 'x', min(2))).rejects.toBeInstanceOf(
      ErroDeAutorizacao,
    )
    await expect(pedirRevisaoDoCritico(leitor, ideiaId, min(2))).rejects.toBeInstanceOf(
      ErroDeAutorizacao,
    )
    await expect(
      decidirAchado(
        a.admin,
        '00000000-0000-4000-8000-000000000000',
        { indice: 0, acao: 'aceitar_risco' },
        min(2),
      ),
    ).rejects.toThrow('Ideia não encontrada.')
    expect(await db.decisaoSobreAchado.count()).toBe(0)
  })
})

describe('decisão do dono herdada pela versão nova (D8)', () => {
  /** v1 com a crítica do protótipo: o dono discorda do bloqueador, aceita um importante e pede correção do outro. */
  async function discordarECorrigirOutro() {
    const c = await ideiaConsolidando()
    await consolidar(c.plano, AGORA)
    await criticar(criticaDoPrototipo(), min(1))
    const r1 = await ultimaRevisao(c.planoMestreId)
    await decidir(r1.id, 0, 'discordar', 'Só a recepção usa o Flow.')
    await decidir(r1.id, 2, 'aceitar_risco')
    await decidir(r1.id, 1, 'corrigir')
    return c
  }
  const repetida = {
    veredito: 'ajustar',
    resumo: '',
    achados: [
      {
        gravidade: 'alta',
        texto:
          'Persiste: Qualquer usuário do Flow vê os pacientes. A demanda 3 ainda não diz quem abre o painel.',
      },
      {
        gravidade: 'media',
        texto: 'Persiste: Horário de verão e fuso não citados. Continua sem fuso.',
      },
    ],
  }

  test('discordar → pedir correção de outro → crítico repete: não refaz sozinho nem volta a esperar o dono por ele', async () => {
    const { ideiaId, planoMestreId, plano } = await discordarECorrigirOutro()
    const p = await consolidar(plano, min(31))
    expect(p.decisoesSobreAchados[0]).toMatchObject({
      acao: 'discordar',
      gravidade: 'alta',
      chave: 'qualquer usuario do flow ve os pacientes',
    })
    await criticar(repetida, min(32))
    const r2 = await ultimaRevisao(planoMestreId)
    expect(r2).toMatchObject({ numero: 2, estado: 'criticada' })
    const herdadas = await db.decisaoSobreAchado.findMany({
      where: { revisaoId: r2.id },
      orderBy: { indice: 'asc' },
    })
    expect(herdadas).toEqual([
      expect.objectContaining({
        indice: 0,
        acao: 'discordar',
        gravidade: 'alta',
        decididoPorId: null,
        nota: 'Decisão mantida da versão 1.',
      }),
      expect.objectContaining({ indice: 1, acao: 'aceitar_risco', decididoPorId: null }),
    ])
    expect(await planoMestre(planoMestreId)).toMatchObject({ estado: 'pronto', rodadasSemODono: 1 })
    expect((await pedir(min(33)))?.finalidade ?? '').not.toMatch(/consolidar|criticar_plano/)
    expect(
      await db.mensagemDaIdeia.count({
        where: { ideiaId, texto: AVISO_DO_BLOQUEADOR_NA_TERCEIRA },
      }),
    ).toBe(0)
  })

  test('a demanda citada mudou na versão nova: o bloqueador não é herdado', async () => {
    const { planoMestreId, plano } = await discordarECorrigirOutro()
    const mudado = {
      ...plano,
      demandas: plano.demandas.map((d) =>
        d.chave === 'd3' ? { ...d, criterios: [...d.criterios, 'O painel mostra o fuso.'] } : d,
      ),
    }
    await consolidar(mudado, min(31))
    await criticar(repetida, min(32))
    const r2 = await ultimaRevisao(planoMestreId)
    expect(r2.estado).toBe('validada')
    expect(
      await db.decisaoSobreAchado.count({ where: { revisaoId: r2.id, acao: 'discordar' } }),
    ).toBe(0)
    expect((await planoMestre(planoMestreId)).estado).toBe('em_critica')
    expect((await pedir(min(33)))?.consolidacao?.motivo).toBe('ajuste_do_critico')
  })
})
