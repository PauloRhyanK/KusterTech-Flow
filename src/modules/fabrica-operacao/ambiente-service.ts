/**
 * A trava da máquina volta sozinha: a etapa bloqueada por falhas de ambiente não aparece no Decidir (é da
 * manutenção) e nenhum ciclo a retomava. Aqui ela volta a tentar depois de um tempo e, se a máquina não se
 * recupera, vai ao dono. A regra é `voltaDaTravaDeAmbiente` (pura).
 */
import { db } from '@/lib/db'
import { MAX_FALHAS_DE_AMBIENTE, voltaDaTravaDeAmbiente } from './falhas'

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
      prUrl: true,
      headSha: true,
      atualizadaEm: true,
    },
  })
  let voltaram = 0
  let aoDono = 0
  for (const e of travadas) {
    const voltas = await db.eventoOperacional.count({
      where: { entidade: 'etapa', entidadeId: e.id, tipo: TIPO_DA_VOLTA },
    })
    const decisao = voltaDaTravaDeAmbiente(
      {
        motivo: e.motivo,
        temPr: e.prUrl !== null && e.headSha !== null,
        bloqueadaEm: e.atualizadaEm,
      },
      voltas,
      agora,
    )
    if (decisao === null) continue
    // o PR de sessão nunca volta ao agente: sem como voltar ao gate, fica para o dono
    if (decisao.tipo === 'voltar' && e.externa && decisao.estado === 'pendente') continue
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
            : { motivo: decisao.motivo },
      })
      if (count === 0) return false
      await tx.eventoOperacional.createMany({
        data: [
          {
            idExterno:
              decisao.tipo === 'voltar'
                ? `ambiente:${e.id}:volta:${voltas + 1}`
                : `ambiente:${e.id}:dono`,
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
