/**
 * Orçamento por etapa no ciclo do worker do Flow (F3 da esteira): a etapa que estourou fica bloqueada com o
 * motivo de prefixo conhecido. O planejamento refaz a parte no primeiro estouro; o segundo vai ao dono.
 */
import { db } from '@/lib/db'
import type { EstadoDaEtapa, TipoDaEtapa } from './etapas'
import {
  MOTIVO_ORCAMENTO,
  MOTIVO_PARTE_QUE_NAO_SAI,
  ORCAMENTO_PADRAO,
  decidirOrcamento,
  medirExecucoes,
} from './orcamento'
import { MOTIVO_AUSENTE, categoriaDaTrava, cortarTexto } from './trava'

const EM_ANDAMENTO: EstadoDaEtapa[] = ['pendente', 'executando', 'aguardando_gates']

/** Limite do motivo original dentro do motivo novo (o planejador recebe as tentativas à parte). */
const CORTE_DO_MOTIVO = 600

/**
 * Trava de código (correção que não muda nada, gate que falha 3 vezes, revisão que não fecha) segue o caminho do
 * orçamento: na primeira vez a Fábrica refaz o plano da parte sozinha, e só a parte já refeita chega ao dono.
 * Decisão, máquina e configuração ficam como estão. Devolve quantas mudaram.
 */
async function refazerTravasDeCodigo(agora: Date): Promise<number> {
  const travadas = await db.etapaOperacional.findMany({
    where: {
      estado: 'bloqueada',
      tipo: 'implementacao',
      externa: false,
      replanejadaPorOrcamento: false,
      revisao: { estado: 'aprovada', plano: { demanda: { encerrada: null } } },
    },
    orderBy: { atualizadaEm: 'asc' },
    select: {
      id: true,
      revisaoId: true,
      motivo: true,
      execucoes: { orderBy: { tentativa: 'desc' }, take: 1, select: { resultado: true } },
    },
  })
  // uma parte por vez em cada plano: o planejador recebe uma etapa estourada por turno, e a aprovação da versão
  // nova cancela todas as que têm o motivo do orçamento. Com duas marcadas, a segunda seria refeita sem as
  // tentativas dela. A próxima entra no ciclo seguinte à aprovação.
  const emRefacao = new Set(
    (
      await db.etapaOperacional.findMany({
        where: {
          estado: 'bloqueada',
          revisaoId: { in: travadas.map((e) => e.revisaoId) },
          OR: [
            { motivo: { startsWith: MOTIVO_ORCAMENTO } },
            { motivo: { startsWith: MOTIVO_PARTE_QUE_NAO_SAI } },
          ],
        },
        select: { revisaoId: true },
      })
    ).map((e) => e.revisaoId),
  )
  let mudaram = 0
  for (const e of travadas) {
    if (emRefacao.has(e.revisaoId)) continue
    if (categoriaDaTrava(e.motivo, e.execucoes[0]?.resultado ?? null) !== 'codigo') continue
    // sem partir um emoji ao meio: o jsonb do evento recusa a meia letra e a transação falharia a cada ciclo
    const original = cortarTexto(e.motivo || MOTIVO_AUSENTE, CORTE_DO_MOTIVO)
    const motivo = `${MOTIVO_ORCAMENTO} a etapa travou (${original}); a Fábrica vai refazer o plano desta parte`
    const feito = await db.$transaction(async (tx) => {
      const { count } = await tx.etapaOperacional.updateMany({
        where: { id: e.id, estado: 'bloqueada', motivo: e.motivo },
        data: { motivo },
      })
      if (count === 0) return false
      await tx.eventoOperacional.createMany({
        data: [
          {
            idExterno: `orcamento:${e.id}:codigo`,
            entidade: 'etapa',
            entidadeId: e.id,
            tipo: 'orcamento_estourado',
            origem: 'flow',
            dados: { motivo },
            em: agora,
          },
        ],
        skipDuplicates: true,
      })
      return true
    })
    if (feito) {
      mudaram++
      emRefacao.add(e.revisaoId)
    }
  }
  return mudaram
}

/** Bloqueia as etapas que estouraram o orçamento e manda refazer as travas de código; devolve quantas. */
export async function aplicarOrcamentos(agora: Date): Promise<number> {
  const etapas = await db.etapaOperacional.findMany({
    // o PR de sessão (externa, F2b) fica fora do orçamento: a correção dele tem teto próprio (devolverASessao)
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
  return bloqueadas + (await refazerTravasDeCodigo(agora))
}
