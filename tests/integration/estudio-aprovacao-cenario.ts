/**
 * Cenário da aprovação do plano mestre e da liberação (E14): a ideia do protótipo vai até o plano `pronto` pelos
 * turnos reais (consolidar → crítico com dois importantes → o dono aceita os dois como risco). Dados fictícios.
 */
import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { db } from '@/lib/db'
import { planoDoPrototipo } from '@/modules/estudio/__fixtures__/plano-mestre'
import type { PlanoMestreProposto } from '@/modules/estudio/contrato'
import { decidirAchado, pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import {
  AGORA,
  canvasCom,
  ideiaEmConversa,
  min,
  registro,
  type Ambiente,
} from './estudio-plano-mestre-cenario'

export const SO_IMPORTANTES = {
  veredito: 'aprovado',
  resumo: '',
  achados: [
    { gravidade: 'media', texto: 'Sem limite de pedidos por celular. Pode encher a agenda.' },
    { gravidade: 'media', texto: 'Fuso não citado. Clínica e servidor em fusos diferentes.' },
    { gravidade: 'baixa', texto: 'Ordenar o painel por horário.' },
  ],
}

export async function pedir(
  a: Ambiente,
  agora: Date,
  perfis = 'planejamento,estudio',
): Promise<TarefaParaWorker | null> {
  const r = await pedirTarefa(`Bearer ${a.token}`, agora, perfis)
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

export const responder = (a: Ambiente, t: TarefaParaWorker, saida: unknown, agora: Date) =>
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

async function turno(a: Ambiente, finalidade: string, saida: unknown, agora: Date) {
  const t = await pedir(a, agora)
  expect(t?.finalidade).toBe(finalidade)
  expect(await responder(a, t!, saida, agora)).toBe('aplicado')
}

export interface PlanoPronto {
  ideiaId: string
  planoMestreId: string
  revisaoId: string
  hash: string
  telas: [string, string, string, string]
  pendenciaId: string
  plano: PlanoMestreProposto
}

/**
 * Ideia do protótipo com o plano mestre `pronto` para aprovar. `ajustar` muda o plano antes do consolidar
 * responder (por exemplo, a d3 noutro repositório).
 */
export async function planoPronto(
  a: Ambiente,
  o: { ajustar?: (p: PlanoMestreProposto) => void; critica?: unknown } = {},
): Promise<PlanoPronto> {
  const ideiaId = await ideiaEmConversa(a)
  const lidas = await canvasCom(ideiaId, [['aprovada'], ['aprovada'], ['aprovada'], ['aprovada']])
  const pendenciaId = await registro(ideiaId, 'WhatsApp ou e-mail?', 'pendencia', 'aberta', true)
  const telas = lidas.map((t) => t.telaId) as [string, string, string, string]
  const { planoMestreId } = await pedirConsolidacao(
    a.admin,
    ideiaId,
    { projetoId: null, repositorioId: a.repositorioId, temTela: true, telas },
    min(-5),
  )
  const plano = planoDoPrototipo({ repositorioId: a.repositorioId, telas, pendenciaId })
  o.ajustar?.(plano)
  await turno(a, 'consolidar', plano, min(-4))
  await turno(a, 'criticar_plano', o.critica ?? SO_IMPORTANTES, min(-3))
  const r = await db.revisaoDoPlanoMestre.findFirstOrThrow({
    where: { planoMestreId },
    orderBy: { numero: 'desc' },
  })
  if (o.critica === undefined) {
    await decidirAchado(a.admin, r.id, { indice: 0, acao: 'aceitar_risco' }, min(-2))
    await decidirAchado(a.admin, r.id, { indice: 1, acao: 'aceitar_risco' }, min(-2))
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'pronto',
    )
  }
  return { ideiaId, planoMestreId, revisaoId: r.id, hash: r.hash, telas, pendenciaId, plano }
}

export { AGORA, min }
