/**
 * Liberação das filhas do plano mestre (E14b, Task 23): cada filha começa quando as anteriores estão no ar e
 * nenhuma pendência a segura; de mão única. E a `uma` demanda do consolidar abre uma vez. Dados fictícios.
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { TRAVA_DOS_EVENTOS_SQL } from '@/modules/demandas/service'
import { liberarDemandasDosPlanos, filhasSegurasEsperandoODono } from '@/modules/estudio/liberacao'
import { seguradaPor } from '@/modules/estudio/plano-mestre'
import { aprovarPlanoMestre, pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { resolverPendencia } from '@/modules/estudio/service'
import { planejamentosNaPilha } from '@/modules/decidir/queries'
import { pedir, planoPronto, responder } from './estudio-aprovacao-cenario'
import {
  ideiaEmConversa,
  min,
  prepararAmbiente,
  type Ambiente,
} from './estudio-plano-mestre-cenario'
import { cifraDeTeste } from './chave-de-teste'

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
  a = await prepararAmbiente('admin-liberacao@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

async function aprovado() {
  const p = await planoPronto(a)
  const { demandas } = await aprovarPlanoMestre(
    a.admin,
    p.ideiaId,
    { revisaoId: p.revisaoId, hash: p.hash },
    min(0),
  )
  const [d1, d2, d3, d4] = demandas.map((d) => d.id) as [string, string, string, string]
  return { p, d1, d2, d3, d4 }
}

const noAr = (id: string, em: Date) =>
  db.demanda.update({ where: { id }, data: { noArEm: em, encerrada: 'concluida' } })
const liberada = async (id: string) =>
  (await db.demanda.findUniqueOrThrow({ where: { id } })).liberadaEm !== null
const mensagensDoSistema = async (ideiaId: string) =>
  (
    await db.mensagemDaIdeia.findMany({
      where: { ideiaId, autor: 'sistema' },
      orderBy: { seq: 'asc' },
    })
  ).map((m) => m.texto)

describe('liberação das filhas (E14b)', () => {
  test('d1 no ar libera d2 e d3 no ciclo seguinte, com o registro das dependências', async () => {
    const { p, d1, d2, d3, d4 } = await aprovado()
    expect(await liberarDemandasDosPlanos(min(1))).toEqual({ planos: 1, liberadas: 0, umas: 0 })
    await noAr(d1, min(5))
    expect(await liberarDemandasDosPlanos(min(6))).toMatchObject({ liberadas: 2 })
    expect([await liberada(d2), await liberada(d3), await liberada(d4)]).toEqual([
      true,
      true,
      false,
    ])
    const f2 = await db.demanda.findUniqueOrThrow({ where: { id: d2 } })
    expect(f2.liberadaEm).toEqual(min(6))
    expect(f2.liberacao).toEqual({
      em: min(6).toISOString(),
      motivo: 'dependencias_no_ar',
      dependencias: [{ demandaId: d1, noArEm: min(5).toISOString() }],
      pendencias: [],
    })
    const msgs = await mensagensDoSistema(p.ideiaId)
    expect(msgs).toContain('A demanda 2 foi liberada: a 1 está no ar.')
    expect(msgs).toContain('A demanda 3 foi liberada: a 1 está no ar.')
  })

  test('d4 espera d2 e d3 no ar; depois espera a pendência; resolvida, libera', async () => {
    const { p, d1, d2, d3, d4 } = await aprovado()
    await noAr(d1, min(1))
    await liberarDemandasDosPlanos(min(2))
    await noAr(d2, min(3))
    await liberarDemandasDosPlanos(min(4))
    expect(await liberada(d4)).toBe(false) // a d3 ainda não está no ar
    await noAr(d3, min(5))
    await liberarDemandasDosPlanos(min(6))
    expect(await liberada(d4)).toBe(false) // a pendência "WhatsApp ou e-mail?" segue aberta
    const fotos = await db.demanda.findMany({ where: { planoMestreId: p.planoMestreId } })
    const filhas = fotos.map((d) => ({ ...d, ordem: d.ordemNoPlano! }))
    expect(
      seguradaPor(
        filhas.find((f) => f.id === d4)!,
        filhas,
        new Set([p.pendenciaId]),
      ),
    ).toEqual({
      tipo: 'pendencia',
      ids: [p.pendenciaId],
    })
    // a ideia já está consolidada: a pendência que segura uma filha ainda pode ser respondida
    await resolverPendencia(a.admin, p.pendenciaId, min(7), 'Pelo WhatsApp.')
    expect(
      (await db.registroDaIdeia.findUniqueOrThrow({ where: { id: p.pendenciaId } })).resposta,
    ).toBe('Pelo WhatsApp.')
    await liberarDemandasDosPlanos(min(8))
    const f4 = await db.demanda.findUniqueOrThrow({ where: { id: d4 } })
    expect(f4.liberacao).toMatchObject({
      motivo: 'dependencias_no_ar',
      dependencias: [
        { demandaId: d2, noArEm: min(3).toISOString() },
        { demandaId: d3, noArEm: min(5).toISOString() },
      ],
      pendencias: [p.pendenciaId],
    })
    expect(await mensagensDoSistema(p.ideiaId)).toContain(
      'A demanda 4 foi liberada: a 2 e a 3 estão no ar.',
    )
  })

  test('pendência que não segura filha nenhuma, com a ideia consolidada, não se resolve', async () => {
    const { p } = await aprovado()
    const outra = await db.registroDaIdeia.create({
      data: {
        ideiaId: p.ideiaId,
        tipo: 'pendencia',
        texto: 'Cor do botão?',
        estado: 'aberta',
        origem: { ref: 't' },
      },
    })
    await expect(resolverPendencia(a.admin, outra.id, min(1))).rejects.toThrow(
      'Esta ideia já virou demanda.',
    )
  })

  test('desfazer o no ar da d1 depois da liberação não revoga a d2', async () => {
    const { d1, d2 } = await aprovado()
    await noAr(d1, min(1))
    await liberarDemandasDosPlanos(min(2))
    await db.demanda.update({ where: { id: d1 }, data: { noArEm: null, encerrada: null } })
    await liberarDemandasDosPlanos(min(3))
    expect(await liberada(d2)).toBe(true)
    expect((await db.demanda.findUniqueOrThrow({ where: { id: d2 } })).liberacao).toMatchObject({
      dependencias: [{ demandaId: d1, noArEm: min(1).toISOString() }],
    })
  })

  test('filha encerrada não é liberada', async () => {
    const { d1, d2, d3 } = await aprovado()
    await db.demanda.update({ where: { id: d2 }, data: { encerrada: 'cancelada' } })
    await noAr(d1, min(1))
    await liberarDemandasDosPlanos(min(2))
    expect([await liberada(d2), await liberada(d3)]).toEqual([false, true])
  })

  test('d1 encerrada sem ir ao ar segura a d2 e manda um cartão ao Decidir', async () => {
    const { p, d1, d2 } = await aprovado()
    await db.demanda.update({ where: { id: d1 }, data: { encerrada: 'cancelada' } })
    await liberarDemandasDosPlanos(min(2))
    expect(await liberada(d2)).toBe(false)
    const fotos = await db.demanda.findMany({ where: { planoMestreId: p.planoMestreId } })
    const filhas = fotos.map((d) => ({ ...d, ordem: d.ordemNoPlano! }))
    expect(
      seguradaPor(
        filhas.find((f) => f.id === d2)!,
        filhas,
        new Set(),
      ),
    ).toEqual({
      tipo: 'encerrada_sem_ar',
      ordem: 1,
    })
    const cartoes = await filhasSegurasEsperandoODono()
    expect(cartoes).toEqual([
      expect.objectContaining({
        demandaId: d1,
        espera: expect.objectContaining({
          momento: 'pergunta',
          texto: 'A demanda 1 do plano foi encerrada sem ir ao ar. A 2 e a 3 esperam você.',
        }),
      }),
    ])
    const pilha = await planejamentosNaPilha(min(3))
    expect(pilha?.map((x) => x.demandaId)).toContain(d1)
  })

  test('ciclo repetido não grava de novo', async () => {
    const { p, d1, d2 } = await aprovado()
    await noAr(d1, min(1))
    await liberarDemandasDosPlanos(min(2))
    expect(await liberarDemandasDosPlanos(min(3))).toMatchObject({ liberadas: 0 })
    expect((await db.demanda.findUniqueOrThrow({ where: { id: d2 } })).liberadaEm).toEqual(min(2))
    const msgs = await mensagensDoSistema(p.ideiaId)
    expect(msgs.filter((m) => m.startsWith('A demanda 2 foi liberada'))).toHaveLength(1)
  })

  test('liberação concorrente com o evento de no ar não trava', async () => {
    const { d1, d2 } = await aprovado()
    // o caminho do evento: trava dos eventos → linha da demanda, segurando um pouco
    const evento = db.$transaction(async (tx) => {
      await tx.$executeRaw(TRAVA_DOS_EVENTOS_SQL)
      await tx.$queryRaw`SELECT id FROM "Demanda" WHERE id = ${d1} FOR UPDATE`
      await tx.demanda.update({ where: { id: d1 }, data: { noArEm: min(1) } })
      await tx.$executeRaw`SELECT pg_sleep(0.3)`
    })
    const r = await Promise.allSettled([evento, liberarDemandasDosPlanos(min(2))])
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled'])
    await liberarDemandasDosPlanos(min(3))
    expect(await liberada(d2)).toBe(true)
  })
})

describe('a uma demanda do consolidar (E14b)', () => {
  async function umaDemanda() {
    const ideiaId = await ideiaEmConversa(a)
    const { planoMestreId } = await pedirConsolidacao(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: a.repositorioId, temTela: false },
      min(-5),
    )
    const t = await pedir(a, min(-4))
    expect(t?.finalidade).toBe('consolidar')
    expect(
      await responder(
        a,
        t!,
        { tipo: 'uma', resumo: 'É pequeno.', criterios: ['O paciente vê os horários livres.'] },
        min(-4),
      ),
    ).toBe('aplicado')
    return { ideiaId, planoMestreId }
  }

  test('a tarefa abre a demanda uma vez e a ideia fica consolidada', async () => {
    const { ideiaId, planoMestreId } = await umaDemanda()
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'uma_demanda',
    )
    expect(await liberarDemandasDosPlanos(min(1))).toMatchObject({ umas: 1 })
    expect(await liberarDemandasDosPlanos(min(2))).toMatchObject({ umas: 0 })
    const demandas = await db.demanda.findMany({ where: { ideiaId } })
    expect(demandas).toHaveLength(1)
    expect(demandas[0]).toMatchObject({
      motor: 'v2',
      planoMestreId: null,
      titulo: 'Agenda online da Clínica Exemplo',
    })
    expect(demandas[0]!.descricao).toContain(
      'Critérios de aceite:\n- O paciente vê os horários livres.',
    )
    expect(demandas[0]!.descricao).toContain('Paciente marca pelo celular.')
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe(
      'consolidada',
    )
  })

  test('a demanda herda a fila de contas e os tetos da ideia', async () => {
    await db.contaDeExecucao.create({
      data: {
        chave: 'fabrica-api',
        tipo: 'api',
        chaveApiCifrada: cifraDeTeste(),
        executor: 'claude',
        rotulo: 'Chave de API',
        ordem: 9,
        ligada: true,
        modeloPadrao: 'sonnet',
        modelos: ['opus', 'sonnet', 'haiku'],
      },
    })
    const { ideiaId } = await umaDemanda()
    await db.ideia.update({
      where: { id: ideiaId },
      data: {
        filaDeContas: ['fabrica-reserva', 'fabrica-api'],
        tetosApiUsd: { 'fabrica-api': 12.5 },
      },
    })
    await liberarDemandasDosPlanos(min(1))
    const demanda = await db.demanda.findFirstOrThrow({ where: { ideiaId } })
    expect(demanda.filaDeContas).toEqual(['fabrica-reserva', 'fabrica-api'])
    expect(demanda.tetosApiUsd).toEqual({ 'fabrica-api': 12.5 })
  })

  test('conta da fila que não está mais ligada sai da herança', async () => {
    const { ideiaId } = await umaDemanda()
    await db.ideia.update({
      where: { id: ideiaId },
      data: { filaDeContas: ['fabrica-reserva', 'fabrica'], tetosApiUsd: { 'fabrica-api': 12.5 } },
    })
    await db.contaDeExecucao.update({ where: { chave: 'fabrica' }, data: { ligada: false } })
    await liberarDemandasDosPlanos(min(1))
    const demanda = await db.demanda.findFirstOrThrow({ where: { ideiaId } })
    expect(demanda.filaDeContas).toEqual(['fabrica-reserva'])
    expect(demanda.tetosApiUsd).toEqual({})
  })

  test('falha vira mensagem e o plano espera o dono, sem tentar de novo', async () => {
    const { ideiaId, planoMestreId } = await umaDemanda()
    await db.projeto.update({ where: { id: a.portal }, data: { arquivadoEm: min(0) } })
    expect(await liberarDemandasDosPlanos(min(1))).toMatchObject({ umas: 0 })
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'espera_o_dono',
    )
    expect(await mensagensDoSistema(ideiaId)).toContain(
      'A demanda não abriu: Projeto arquivado não recebe demandas. Consolide de novo quando quiser.',
    )
    await liberarDemandasDosPlanos(min(2))
    expect(await db.demanda.count()).toBe(0)
  })
})
