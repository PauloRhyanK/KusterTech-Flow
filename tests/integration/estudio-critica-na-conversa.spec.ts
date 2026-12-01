import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { planoDoPrototipo } from '@/modules/estudio/__fixtures__/plano-mestre'
import { pedirCritica } from '@/modules/estudio/especialista-service'
import { pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import {
  AGORA,
  canvasCom,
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

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-critica-conversa@local.test')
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
      resultado: { tipo: 'turno', modelo: t.modelo ?? 'sonnet', saida },
    },
    agora,
  )

const CRITICA = {
  mensagem: 'Revisei a conversa e o painel.',
  achados: [
    { gravidade: 'alta', texto: 'Qualquer usuário vê os pacientes. É dado de saúde.' },
    { gravidade: 'media', texto: 'Sem limite de pedidos por celular. Pode encher a agenda.' },
    { gravidade: 'baixa', texto: 'Ordenar o painel por horário.' },
  ],
}

describe('crítico sob pedido na conversa (E15b)', () => {
  test('pedir crítica sem plano mestre cria pedido do crítico com o outro modelo', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const r = await pedirCritica(a.admin, ideiaId, AGORA)
    expect(r.destino).toBe('conversa')
    const pedido = await db.pedidoDeEspecialista.findFirstOrThrow({ where: { ideiaId } })
    // parceiro Opus → crítico Sonnet
    expect(pedido).toMatchObject({
      id: r.destino === 'conversa' ? r.pedidoId : '',
      papel: 'critico',
      modelo: 'claude:sonnet',
      pedidoPor: 'dono',
      estado: 'aberto',
    })
    const t = await pedir()
    expect(t).toMatchObject({ finalidade: 'especialista', modelo: 'sonnet' })
    expect(t?.especialista).toMatchObject({ papel: 'critico' })
  })

  test('clique duplo não cria dois pedidos do crítico', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const r1 = await pedirCritica(a.admin, ideiaId, AGORA)
    const r2 = await pedirCritica(a.admin, ideiaId, min(0.1))
    expect(r2).toEqual(r1)
    expect(await db.pedidoDeEspecialista.count({ where: { ideiaId } })).toBe(1)
  })

  test('com revisão aberta leva à tela do crítico, sem pedido na conversa', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const telas = await canvasCom(ideiaId, [['aprovada'], ['aprovada'], ['aprovada'], ['aprovada']])
    const ids = telas.map((t) => t.telaId) as [string, string, string, string]
    const pendenciaId = (
      await db.registroDaIdeia.create({
        data: {
          ideiaId,
          tipo: 'pendencia',
          texto: 'WhatsApp ou e-mail?',
          estado: 'aberta',
          bloqueia: true,
          origem: {},
        },
      })
    ).id
    await pedirConsolidacao(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: a.repositorioId, temTela: true, telas: ids },
      min(-1),
    )
    const t = await pedir()
    expect(t?.finalidade).toBe('consolidar')
    const plano = planoDoPrototipo({ repositorioId: a.repositorioId, telas: ids, pendenciaId })
    expect(await responder(t!, plano)).toBe('aplicado')
    expect(await pedirCritica(a.admin, ideiaId, min(1))).toEqual({ destino: 'critica' })
    expect(await db.pedidoDeEspecialista.count({ where: { ideiaId } })).toBe(0)
    // a revisão sem crítica continua na vez do crítico do plano
    expect((await pedir(min(2)))?.finalidade).toBe('criticar_plano')
  })

  test('bloqueador da conversa vira pendência que bloqueia; a mensagem é do crítico', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await pedirCritica(a.admin, ideiaId, AGORA)
    const t = await pedir()
    expect(await responder(t!, CRITICA, min(1))).toBe('aplicado')
    const m = await db.mensagemDaIdeia.findUniqueOrThrow({ where: { turnoId: t!.execucaoId } })
    expect(m).toMatchObject({ autor: 'critico', papel: 'critico', texto: CRITICA.mensagem })
    const pendencias = await db.registroDaIdeia.findMany({
      where: { ideiaId, tipo: 'pendencia' },
    })
    expect(pendencias).toHaveLength(1)
    expect(pendencias[0]).toMatchObject({
      texto: 'Qualquer usuário vê os pacientes. É dado de saúde.',
      estado: 'aberta',
      bloqueia: true,
      origem: { critico: m.id },
    })
  })

  test('importante e sugestão não viram registro', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await pedirCritica(a.admin, ideiaId, AGORA)
    const t = await pedir()
    const antes = await db.registroDaIdeia.count({ where: { ideiaId } })
    await responder(t!, { ...CRITICA, achados: CRITICA.achados.slice(1) }, min(1))
    expect(await db.registroDaIdeia.count({ where: { ideiaId } })).toBe(antes)
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.resultado).toMatchObject({ achados: CRITICA.achados.slice(1) })
  })

  test('leitor sem permissão ou sem podeVerIdeia não pede', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const leitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: null }] }
    await expect(pedirCritica(leitor, ideiaId, AGORA)).rejects.toBeInstanceOf(ErroDeAutorizacao)
    await expect(
      pedirCritica(a.admin, '00000000-0000-4000-8000-000000000000', AGORA),
    ).rejects.toThrow('Ideia não encontrada.')
  })
})
