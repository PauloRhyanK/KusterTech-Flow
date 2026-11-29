/** Uma conversa "Planejar comigo" (motor v2) levada até a vez do dono pelos services reais. */
import { randomUUID } from 'node:crypto'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { pegarTurno, receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { criarWorker } from '@/modules/fabrica-operacao/service'

export const PERGUNTA_DO_PLANEJAMENTO = {
  tipo: 'pergunta',
  texto: 'Custo real ou estimado?',
  contexto: 'A assinatura é fixa.',
  opcoes: [
    { rotulo: 'Só o real', consequencia: 'Simples.', recomendada: false },
    { rotulo: 'Os dois', consequencia: 'Completo.', recomendada: true },
  ],
}

const plano = (repositorioId: string) => ({
  tipo: 'plano',
  resumo: 'Montei o plano.',
  conteudo: {
    objetivo: 'Ver o custo de cada cliente.',
    entregas: ['Página Custos'],
    foraDoEscopo: [],
    riscos: [],
    criterios: ['Um número por cliente'],
    suposicoes: [],
    estimativa: { etapas: 1, horas: 1, cota: 'baixa' },
    triagem: { risco: 'medio' },
    reutilizacao: [],
    decisoes: [],
  },
  etapas: [
    {
      chave: 'custos',
      tipo: 'implementacao',
      papel: 'engenheiro',
      instrucoes: 'Faça custos.',
      verificacao: 'pnpm test',
      repositorioId,
      arquivos: ['src/custos/**'],
      dependeDe: [],
      prioridade: 0,
    },
  ],
})

export async function criarDemandaV2(
  projetoId: string,
  repositorioId: string,
  titulo = 'Relatório de custos',
): Promise<string> {
  const { id } = await db.demanda.create({
    data: {
      projetoId,
      repositorioId,
      titulo,
      nivel: 'PLANEJAR_COMIGO',
      motor: 'v2',
      temTela: false,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as never,
      etapaAtual: 'recebida',
    },
    select: { id: true },
  })
  return id
}

/** O turno que o worker pegaria agora, respondido com `saida`. */
async function turno(workerId: string, saida: unknown): Promise<void> {
  const t = await pegarTurno(workerId, new Date())
  if (!t) throw new Error('Não há turno de planejamento a pegar.')
  await receberResultadoDoTurno(
    workerId,
    {
      idExterno: randomUUID(),
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: 'opus', saida },
    },
    new Date(),
  )
}

/** Deixa a única demanda em planejamento com uma pergunta pendente ou com o plano criticado. */
export async function levarAteODono(
  admin: Sujeito,
  repositorioId: string,
  momento: 'pergunta' | 'aprovar',
): Promise<void> {
  const { id: workerId } = await criarWorker(admin, `oficina-${randomUUID()}`)
  if (momento === 'pergunta') {
    await turno(workerId, PERGUNTA_DO_PLANEJAMENTO)
    return
  }
  await turno(workerId, plano(repositorioId))
  await turno(workerId, { veredito: 'aprovado', achados: [] })
}
