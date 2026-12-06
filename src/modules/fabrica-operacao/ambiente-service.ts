/**
 * A trava da máquina volta sozinha: a etapa bloqueada por falhas de ambiente não aparece no Decidir (é da
 * manutenção) e nenhum ciclo a retomava. Aqui ela volta a tentar depois de um tempo e, se a máquina não se
 * recupera, vai ao dono. A regra é `voltaDaTravaDeAmbiente` (pura).
 */
import { db } from '@/lib/db'
import { MAX_FALHAS_DE_AMBIENTE, ehFalhaDeAmbiente, voltaDaTravaDeAmbiente } from './falhas'
import { PEDIDO_DO_CONFLITO } from './etapas'

const TIPO_DA_VOLTA = 'trava_de_ambiente_voltou'

/** Devolve quantas etapas voltaram a tentar e quantas foram ao dono. */
export async function voltarTravasDeAmbiente(
  agora: Date,
): Promise<{ voltaram: number; aoDono: number }> {
  const travadas = await db.etapaOperacional.findMany({
    where: {
      estado: 'bloqueada',
      motivo: { startsWith: 'a máquina falhou' },
      revisao: { estado: 'aprovada', plano: { demanda: { encerrada: null } } },
    },
    select: {
      id: true,
      motivo: true,
      externa: true,
      pedidoDeCorrecao: true,
      prUrl: true,
      headSha: true,
      atualizadaEm: true,
      revisao: { select: { plano: { select: { demandaId: true } } } },
    },
  })
  let voltaram = 0
  let aoDono = 0
  for (const e of travadas) {
    // "Tentar de novo" do dono recomeça a conta: só valem as voltas depois da última retomada
    const retomada = await db.eventoDaDemanda.findFirst({
      where: { demandaId: e.revisao.plano.demandaId, tipo: 'retomada' },
      orderBy: { seq: 'desc' },
      select: { em: true },
    })
    // e o progresso também: a etapa que saiu do lugar depois de uma volta (uma execução que não foi falha da
    // máquina) não está "sem sair do lugar"; a queda seguinte tem as três voltas inteiras de novo
    const ultimas = await db.execucaoOperacional.findMany({
      where: { etapaId: e.id, encerradaEm: { not: null } },
      orderBy: { encerradaEm: 'desc' },
      take: 30,
      select: { encerradaEm: true, resultado: true },
    })
    const progresso = ultimas.find((x) => {
      const r = x.resultado as { tipo?: unknown; motivo?: unknown } | null
      return (
        r !== null &&
        r.tipo !== 'cancelada' &&
        r.tipo !== 'limite_de_uso' &&
        r.tipo !== 'incerto' &&
        !ehFalhaDeAmbiente(r)
      )
    })
    const desde = new Date(
      Math.max(retomada?.em.getTime() ?? 0, progresso?.encerradaEm?.getTime() ?? 0),
    )
    const voltas = await db.eventoOperacional.count({
      where: { entidade: 'etapa', entidadeId: e.id, tipo: TIPO_DA_VOLTA, em: { gt: desde } },
    })
    const decisao = voltaDaTravaDeAmbiente(
      {
        motivo: e.motivo,
        temPr: e.prUrl !== null && e.headSha !== null,
        bloqueadaEm: e.atualizadaEm,
        externa: e.externa,
        resolvendoConflito: e.pedidoDeCorrecao === PEDIDO_DO_CONFLITO,
      },
      voltas,
      agora,
    )
    if (decisao === null) continue
    const feito = await db.$transaction(async (tx) => {
      // só se nada mudou desde a leitura (a retomada do dono roda em outro ciclo)
      const { count } = await tx.etapaOperacional.updateMany({
        where: { id: e.id, estado: 'bloqueada', motivo: e.motivo },
        data:
          decisao.tipo === 'voltar'
            ? {
                estado: decisao.estado,
                motivo: null,
                proximaTentativaEm: null,
                // uma tentativa por volta: a próxima falha da máquina bloqueia de novo, sem dez rodadas seguidas
                falhasDeAmbiente: MAX_FALHAS_DE_AMBIENTE - 1,
              }
            : // sem mexer em `atualizadaEm`: a retomada do dono vale para o que bloqueou antes dela
              { motivo: decisao.motivo, atualizadaEm: e.atualizadaEm },
      })
      if (count === 0) return false
      await tx.eventoOperacional.createMany({
        data: [
          {
            idExterno:
              decisao.tipo === 'voltar'
                ? `ambiente:${e.id}:volta:${desde.getTime()}:${voltas + 1}`
                : `ambiente:${e.id}:dono:${desde.getTime()}`,
            entidade: 'etapa',
            entidadeId: e.id,
            tipo: decisao.tipo === 'voltar' ? TIPO_DA_VOLTA : 'trava_de_ambiente_ao_dono',
            origem: 'flow',
            dados: { motivo: e.motivo },
            em: agora,
          },
        ],
        skipDuplicates: true,
      })
      return true
    })
    if (!feito) continue
    if (decisao.tipo === 'voltar') voltaram++
    else aoDono++
  }
  return { voltaram, aoDono }
}
