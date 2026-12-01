import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { planoDoPrototipo } from '@/modules/estudio/__fixtures__/plano-mestre'
import { cancelarConsolidacao, pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import {
  AVISO_DAS_FALHAS_DO_PLANO,
  AVISO_DAS_INVALIDAS,
  baseDoPainel,
  hashDoPlanoMestre,
  lerBaseDoPainel,
  mesmaBase,
} from '@/modules/estudio/plano-mestre'
import type { PlanoMestreProposto } from '@/modules/estudio/contrato'
import type { PacoteDaConsolidacao } from '@/modules/estudio/turno-plano-mestre'
import { usarFerramenta } from '@/modules/estudio/recepcao-do-worker'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import {
  LIMITE_DO_CORPO_DO_CONSOLIDAR,
  LIMITE_DO_CORPO_DO_TURNO,
  pedirTarefa,
  receberResultadoDoWorker,
} from '@/modules/fabrica-operacao/recepcao'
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
  a = await prepararAmbiente('admin-consolidar-turno@local.test')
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

/** Ideia com 4 telas aprovadas e a pendência "WhatsApp ou e-mail?" que bloqueia; o dono pediu a consolidação. */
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
  return { ideiaId, planoMestreId, plano, pendenciaId, telas: ids }
}

const consolidacao = (t: TarefaParaWorker | null): PacoteDaConsolidacao => {
  expect(t?.finalidade).toBe('consolidar')
  return t!.consolidacao!
}

const revisoes = (planoMestreId: string) =>
  db.revisaoDoPlanoMestre.findMany({ where: { planoMestreId }, orderBy: { numero: 'asc' } })

describe('turno consolidar', () => {
  test('sai antes do conversar da mesma ideia e leva o pacote da consolidação', async () => {
    const { ideiaId, telas } = await ideiaConsolidando()
    // mensagem do dono não lida: a vez do conversar existe, mas o plano mestre vem antes
    const t = await pedir()
    expect(t).toMatchObject({
      finalidade: 'consolidar',
      papel: 'parceiro',
      etapaChave: 'estudio',
      tipoDaEtapa: 'leitura',
      modelo: 'opus',
      executor: 'claude',
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ ideiaId, finalidade: 'consolidar', motivo: 'inicio' })
    const p = consolidacao(t)
    expect(p.motivo).toBe('inicio')
    expect(p.projeto).toMatchObject({
      id: a.portal,
      nome: 'Portal Exemplo',
      repositorios: [{ id: a.repositorioId, nome: 'exemplo/portal-1' }],
      repositorioPadrao: a.repositorioId,
    })
    expect(p.telas.map((x) => x.id)).toEqual(telas)
    expect(p.telas[0]).toMatchObject({ versaoAprovada: 1 })
    expect(p.painel.pendenciasAbertas).toEqual([
      expect.objectContaining({ texto: 'WhatsApp ou e-mail?', bloqueia: true }),
    ])
    expect(p.revisao).toBeNull()
    expect(p.ferramentas.liberadas).not.toContain('diagramas_e_telas')
    expect(p.mensagens.at(-1)).toMatchObject({ autor: 'dono' })

    // um turno do Estúdio por ideia por vez: o conversar espera o consolidar
    expect((await pedir())?.finalidade ?? null).not.toBe('conversar')
  })

  test('plano do protótipo vira revisão 1 validada e o plano fica em crítica', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    const t = await pedir()
    // os pedidos de ferramenta que sobram na resposta final não invalidam o plano
    expect(await responder(t!, { ...plano, pedidosDeFerramenta: [] })).toBe('aplicado')
    const [r] = await revisoes(planoMestreId)
    expect(r).toMatchObject({
      numero: 1,
      estado: 'validada',
      motivo: 'inicio',
      modeloPlanejador: 'opus',
      turnoId: t!.execucaoId,
      rodada: 1,
    })
    expect(r!.hash).toBe(hashDoPlanoMestre(plano, lerBaseDoPainel(r!.baseDoPainel)))
    const base = lerBaseDoPainel(r!.baseDoPainel)
    expect(base.decisoes).toHaveLength(2)
    expect(base.telas).toHaveLength(4)
    expect(base.pendencias).toHaveLength(1)
    const pm = await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })
    expect(pm.estado).toBe('em_critica')
    const sistema = await db.mensagemDaIdeia.findFirst({
      where: { ideiaId, autor: 'sistema' },
      orderBy: { seq: 'desc' },
    })
    expect(sistema?.texto).toBe(
      'Montei o plano mestre (versão 1): 4 demandas. O crítico vai conferir.',
    )
    // válida: a vez é do crítico (E15a); nenhum consolidar sai sozinho
    const depois = await pedir(min(1))
    expect(depois?.finalidade ?? null).not.toBe('consolidar')
  })

  test('plano com ciclo vira inválida com o problema em português e o parceiro refaz', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    const comCiclo: PlanoMestreProposto = {
      ...plano,
      demandas: plano.demandas.map((d) => (d.chave === 'd1' ? { ...d, dependeDe: ['d2'] } : d)),
    }
    await responder((await pedir())!, comCiclo)
    const [r] = await revisoes(planoMestreId)
    expect(r!.estado).toBe('invalida')
    expect((r!.problemas as string[]).join(' ')).toMatch(/ciclo/)

    // segunda versão substitui a primeira
    const t2 = await pedir(min(1))
    expect(consolidacao(t2).motivo).toBe('plano_invalido')
    expect(consolidacao(t2).revisao).toMatchObject({ numero: 1 })
    expect(consolidacao(t2).revisao!.problemas.join(' ')).toMatch(/ciclo/)
    expect(consolidacao(t2).historico).toEqual([expect.objectContaining({ numero: 1 })])
    await responder(t2!, plano, min(1))
    const [r1, r2] = await revisoes(planoMestreId)
    expect(r1!.estado).toBe('substituida')
    expect(r2).toMatchObject({ numero: 2, estado: 'validada', motivo: 'plano_invalido' })
  })

  test('três inválidas seguidas avisam o dono uma vez e o plano espera', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    const ruim: PlanoMestreProposto = {
      ...plano,
      demandas: plano.demandas.map((d) => ({
        ...d,
        dependeDe: d.chave === 'd1' ? ['d4'] : d.dependeDe,
      })),
    }
    for (let i = 0; i < 3; i++) {
      const t = await pedir(min(i))
      expect(t?.finalidade).toBe('consolidar')
      await responder(t!, ruim, min(i))
    }
    const depois = await pedir(min(5))
    expect(depois?.finalidade ?? null).not.toBe('consolidar')
    expect((await pedir(min(6)))?.finalidade ?? null).not.toBe('consolidar')
    const avisos = await db.mensagemDaIdeia.count({
      where: { ideiaId, autor: 'sistema', texto: AVISO_DAS_INVALIDAS },
    })
    expect(avisos).toBe(1)
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'espera_o_dono',
    )
  })

  test('uma demanda: plano uma_demanda sem abrir demanda dentro do turno', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const { planoMestreId } = await pedirConsolidacao(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: null, temTela: false },
      min(-1),
    )
    const uma = { tipo: 'uma', resumo: 'É pequeno.', criterios: ['O lembrete sai um dia antes.'] }
    await responder((await pedir())!, uma)
    expect(await db.demanda.count()).toBe(0)
    const [r] = await revisoes(planoMestreId)
    expect(r).toMatchObject({ numero: 1, estado: 'validada', conteudo: uma })
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'uma_demanda',
    )
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe('explorando')
    expect(
      await db.mensagemDaIdeia.count({
        where: { ideiaId, autor: 'sistema', texto: 'É pequeno: vai como uma demanda só.' },
      }),
    ).toBe(1)
  })

  test('uma com pendência que bloqueia espera o dono com a mensagem', async () => {
    const { ideiaId, planoMestreId } = await ideiaConsolidando()
    await responder((await pedir())!, { tipo: 'uma', resumo: 'x', criterios: ['y'] })
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'espera_o_dono',
    )
    expect(
      await db.mensagemDaIdeia.count({
        where: {
          ideiaId,
          autor: 'sistema',
          texto: 'Responda o que está esperando você antes de consolidar.',
        },
      }),
    ).toBe(1)
  })

  test('resultado depois de cancelar é obsoleto', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    const t = await pedir()
    await cancelarConsolidacao(a.admin, ideiaId, AGORA)
    expect(await responder(t!, plano)).toBe('obsoleto')
    expect(await revisoes(planoMestreId)).toHaveLength(0)
  })

  test('resultado de plano que saiu da consolidação no meio não grava', async () => {
    const { planoMestreId, plano } = await ideiaConsolidando()
    const t = await pedir()
    await db.planoMestre.update({ where: { id: planoMestreId }, data: { estado: 'cancelado' } })
    expect(await responder(t!, plano)).toBe('aplicado')
    expect(await revisoes(planoMestreId)).toHaveLength(0)
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.resultado).toMatchObject({ tipo: 'obsoleto' })
  })

  test('saída fora do contrato conta falha e o turno tenta de novo depois do recuo', async () => {
    const { planoMestreId } = await ideiaConsolidando()
    const t = await pedir()
    expect(await responder(t!, { tipo: 'plano_mestre', demandas: [] })).toBe('aplicado')
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.falhou).toBe(true)
    expect(await revisoes(planoMestreId)).toHaveLength(0)
    // a conversa da ideia segue; o consolidar espera o recuo
    const outra = await pedir(AGORA)
    expect(outra?.finalidade).toBe('conversar')
    await responder(outra!, { mensagem: 'Entendi.' })
    expect(await pedir(AGORA)).toBeNull()
    expect((await pedir(min(30)))?.finalidade).toBe('consolidar')
  })

  test('o consolidar pede ferramenta ao Flow como a conversa', async () => {
    await ideiaConsolidando()
    const t = await pedir()
    expect(consolidacao(t).ferramentas.liberadas).toContain('conhecimento')
    const auth = `Bearer ${a.token}`
    const r = await usarFerramenta(
      auth,
      t!.execucaoId,
      {
        authorization: auth,
        contentType: 'application/json',
        contentLength: null,
        corpo: async () => JSON.stringify({ ferramenta: 'conhecimento', consulta: 'retorno' }),
      },
      AGORA,
    )
    expect(r.status).toBe(200)
  })

  test('decisão aprovada durante o turno: a revisão nasce com a base de quando o turno começou (desatualizada)', async () => {
    const { ideiaId, planoMestreId, plano } = await ideiaConsolidando()
    const t = await pedir()
    // o dono aprova uma decisão enquanto o parceiro monta o plano
    const nova = await registro(ideiaId, 'Confirmação por WhatsApp.', 'decisao', 'aprovada')
    await responder(t!, plano, min(1))
    const [r] = await revisoes(planoMestreId)
    const base = lerBaseDoPainel(r!.baseDoPainel)
    expect(base.decisoes).not.toContain(nova)
    expect(base.decisoes).toHaveLength(2)
    expect(r!.hash).toBe(hashDoPlanoMestre(plano, base))
    const decisoesAgora = await db.registroDaIdeia.findMany({
      where: { ideiaId, tipo: 'decisao', estado: 'aprovada' },
      select: { id: true },
    })
    const agora = baseDoPainel({
      decisoesAprovadas: decisoesAgora.map((d) => d.id),
      versoesAprovadas: base.telas,
      pendenciasAbertas: base.pendencias,
    })
    expect(mesmaBase(base, agora)).toBe(false)
  })

  test('o pior caso válido do plano mestre, com acentos escapados como o worker manda, cabe no corpo do consolidar', async () => {
    await ideiaConsolidando()
    const t = await pedir()
    const u = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    const longo = (n: number) => 'ã'.repeat(n)
    const pior = {
      tipo: 'plano_mestre',
      resumo: longo(600),
      demandas: Array.from({ length: 8 }, (_, i) => ({
        chave: `d${i + 1}`,
        titulo: longo(119) + i,
        objetivo: longo(500),
        criterios: Array.from({ length: 10 }, () => longo(300)),
        dependeDe: Array.from({ length: 7 }, (_, j) => `d${((i + j + 1) % 8) + 1}`),
        telas: Array.from({ length: 12 }, (_, j) => u(i * 12 + j)),
        repositorioId: u(900),
        aguarda: Array.from({ length: 5 }, (_, j) => u(800 + j)),
        toca: { dados: 'migracao', autorizacao: true, dependencias: true, infra: true },
        foraDoEscopo: Array.from({ length: 10 }, () => longo(300)),
      })),
      pedidosDeFerramenta: [],
    }
    // json.dumps do worker escapa o que não é ASCII (\u00e3: 6 bytes por letra)
    const bruto = JSON.stringify({
      idExterno: randomUUID(),
      geracao: 1,
      resultado: { tipo: 'turno', modelo: 'opus', saida: pior },
    }).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
    const tamanho = Buffer.byteLength(bruto)
    expect(tamanho).toBeGreaterThan(LIMITE_DO_CORPO_DO_TURNO)
    expect(tamanho).toBeLessThan(LIMITE_DO_CORPO_DO_CONSOLIDAR)
    const r = await receberResultadoDoWorker(
      t!.execucaoId,
      {
        authorization: `Bearer ${a.token}`,
        contentType: 'application/json',
        contentLength: String(tamanho),
        corpo: async () => bruto,
      },
      AGORA,
    )
    expect(r.status).toBe(200)
    // chegou e foi conferido (os ids inventados deixam a revisão inválida, mas ela existe)
    expect(await db.revisaoDoPlanoMestre.count()).toBe(1)
  })

  test('fim da cota não conta como falha do consolidar (sem aviso de três falhas)', async () => {
    const { ideiaId } = await ideiaConsolidando()
    for (let i = 0; i < 3; i++) {
      const t = await pedir(min(i * 60))
      expect(t?.finalidade).toBe('consolidar')
      await receberResultadoDoTurno(
        a.workerId,
        {
          idExterno: randomUUID(),
          turnoId: t!.execucaoId,
          geracao: 1,
          resultado: {
            tipo: 'limite_de_uso',
            retornoEm: min(i * 60 + 1).toISOString(),
          },
        },
        min(i * 60),
      )
    }
    expect((await pedir(min(240)))?.finalidade).toBe('consolidar')
    expect(
      await db.mensagemDaIdeia.count({ where: { ideiaId, texto: AVISO_DAS_FALHAS_DO_PLANO } }),
    ).toBe(0)
  })
})
