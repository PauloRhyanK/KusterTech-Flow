/**
 * Orçamento por etapa no ciclo do worker do Flow (F3 da esteira): a etapa que estourou fica bloqueada com o
 * motivo de prefixo conhecido. O planejamento refaz a parte no primeiro estouro; o segundo vai ao dono.
 */
import { db } from '@/lib/db'
import type { EstadoDaEtapa, TipoDaEtapa } from './etapas'
import { ORCAMENTO_PADRAO, decidirOrcamento, medirExecucoes } from './orcamento'

const EM_ANDAMENTO: EstadoDaEtapa[] = ['pendente', 'executando', 'aguardando_gates']

/** Bloqueia as etapas que estouraram o orçamento; devolve quantas. */
export async function aplicarOrcamentos(agora: Date): Promise<number> {
  const etapas = await db.etapaOperacional.findMany({
    // o PR de sessão (externa, F2b) não roda o agente: fica fora do orçamento
    where: { estado: { in: EM_ANDAMENTO }, tipo: 'implementacao', externa: false },
    select: {
      id: true,
      tipo: true,
      estado: true,
      motivo: true,
      replanejadaPorOrcamento: true,
      orcamentoDesde: true,
      execucoes: {
        where: { finalidade: { in: ['executar', 'verificar'] }, encerradaEm: { not: null } },
        select: { finalidade: true, iniciadaEm: true, encerradaEm: true, resultado: true },
      },
    },
  })
  let bloqueadas = 0
  for (const e of etapas) {
    // o orçamento por repositório (`.fabrica/config.json`) ainda não é lido pelo Flow: vale o padrão
    const decisao = decidirOrcamento(
      {
        tipo: e.tipo as TipoDaEtapa,
        estado: e.estado as EstadoDaEtapa,
        replanejadaPorOrcamento: e.replanejadaPorOrcamento,
        motivo: e.motivo,
      },
      medirExecucoes(e.execucoes.filter((x) => x.iniciadaEm >= e.orcamentoDesde)),
      ORCAMENTO_PADRAO,
    )
    if (decisao === null) continue
    const feito = await db.$transaction(async (tx) => {
      // só se o estado não mudou desde a leitura (o ciclo do avaliador roda no mesmo tique)
      const { count } = await tx.etapaOperacional.updateMany({
        where: { id: e.id, estado: e.estado },
        data: { estado: decisao.estado, motivo: decisao.motivo, proximaTentativaEm: null },
      })
      if (count === 0) return false
      await tx.itemDaFila.updateMany({
        where: { etapaId: e.id, estado: { in: ['aguardando', 'na_vez'] } },
        data: { estado: 'cancelado', motivo: 'orçamento estourado' },
      })
      await tx.eventoOperacional.createMany({
        data: [
          {
            idExterno: `orcamento:${e.id}:${e.replanejadaPorOrcamento ? 2 : 1}`,
            entidade: 'etapa',
            entidadeId: e.id,
            tipo: 'orcamento_estourado',
            origem: 'flow',
            dados: { motivo: decisao.motivo },
            em: agora,
          },
        ],
        skipDuplicates: true,
      })
      return true
    })
    if (feito) bloqueadas++
  }
  return bloqueadas
}
