/**
 * Limpeza única da F4 da esteira (4.14): as demandas de teste paradas em `recebida` (relato de teste e o smoke
 * test do GlitchTip) são encerradas como descartadas. Sem `confirmar`, só lista: o dono confere antes.
 */
import { db } from '@/lib/db'
import type { EtapaDefinida } from './model'
import { registrarEventoNa } from './service'

export const TITULO_DO_RELATO_DE_TESTE = 'Erro: Error: código ERELATO_TESTE'
export const PREFIXO_DO_SMOKE_DO_GLITCHTIP = 'Erro: GlitchTipSmokeTest'

export interface DemandaDeTeste {
  id: string
  titulo: string
  criadaEm: Date
}

const parada = (d: { etapaAtual: string; etapas: unknown }) =>
  (d.etapas as EtapaDefinida[]).find((e) => e.chave === d.etapaAtual)?.marco === 'recebida'

/** As demandas de teste abertas e paradas na etapa de marco `recebida`, da mais antiga. */
export async function demandasDeTeste(): Promise<DemandaDeTeste[]> {
  const linhas = await db.demanda.findMany({
    where: {
      encerrada: null,
      OR: [
        { titulo: TITULO_DO_RELATO_DE_TESTE },
        { titulo: { startsWith: PREFIXO_DO_SMOKE_DO_GLITCHTIP } },
      ],
    },
    orderBy: { criadaEm: 'asc' },
    select: { id: true, titulo: true, criadaEm: true, etapaAtual: true, etapas: true },
  })
  return linhas.filter(parada).map(({ id, titulo, criadaEm }) => ({ id, titulo, criadaEm }))
}

/**
 * Lista e, com `confirmar`, encerra cada uma como descartada (evento `encerrada_pelo_paulo`, idempotente pela
 * demanda). Devolve a lista e quantas foram encerradas agora.
 */
export async function encerrarDemandasDeTeste(
  confirmar: boolean,
  agora: Date = new Date(),
): Promise<{ lista: DemandaDeTeste[]; encerradas: number }> {
  const lista = await demandasDeTeste()
  if (!confirmar) return { lista, encerradas: 0 }
  let encerradas = 0
  for (const d of lista) {
    const r = await db.$transaction((tx) =>
      registrarEventoNa(tx, {
        demandaId: d.id,
        idExterno: `flow:limpeza-de-teste:${d.id}`,
        evento: { tipo: 'encerrada_pelo_paulo', dados: {}, ator: 'paulo' },
        origem: 'paulo',
        em: agora,
      }),
    )
    if (r.resultado === 'aplicado') encerradas += 1
  }
  return { lista, encerradas }
}
