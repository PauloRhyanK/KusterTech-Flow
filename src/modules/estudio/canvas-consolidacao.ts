/**
 * As telas do Canvas de uma ideia como a consolidação as vê (E10): o número da tela no mapa e se ela pode ir
 * para a demanda (`telaParaADemanda`). Lido pela folha de consolidar e, de novo, dentro da transação de
 * `consolidarIdeia` (A16). Quem chama já autorizou.
 */
import type { Prisma } from '@prisma/client'
import type { db } from '@/lib/db'
import { mapaDoCanvas, telaParaADemanda } from './canvas'

type Leitor = Prisma.TransactionClient | typeof db

export interface TelaNaConsolidacao {
  id: string
  n: number
  nome: string
  resultado: ReturnType<typeof telaParaADemanda>
}

export async function telasParaConsolidar(
  tx: Leitor,
  ideiaId: string,
): Promise<{ canvasId: string; telas: TelaNaConsolidacao[] } | null> {
  const canvas = await tx.canvas.findUnique({
    where: { ideiaId },
    select: {
      id: true,
      telas: {
        select: {
          id: true,
          nome: true,
          trilha: true,
          ordem: true,
          versoes: {
            orderBy: { numero: 'desc' },
            select: { id: true, numero: true, estado: true },
          },
        },
      },
    },
  })
  if (!canvas) return null
  const versoesDe = new Map(canvas.telas.map((t) => [t.id, t.versoes]))
  const telas = mapaDoCanvas(canvas.telas).flatMap((g) =>
    g.telas.map((t) => ({
      id: t.id,
      n: t.n,
      nome: t.nome,
      resultado: telaParaADemanda(t.n, versoesDe.get(t.id) ?? []),
    })),
  )
  return { canvasId: canvas.id, telas }
}

/**
 * As versões aprovadas das telas escolhidas, na ordem do mapa; o primeiro motivo que impede, em erro. Tela que
 * não é deste canvas: "Tela não encontrada.".
 */
export function versoesEscolhidas(
  lidas: { telas: TelaNaConsolidacao[] } | null,
  escolhidas: readonly string[],
): { ok: true; versoes: string[] } | { ok: false; motivo: string } {
  if (escolhidas.length === 0) return { ok: true, versoes: [] }
  const ids = new Set(escolhidas)
  const conhecidas = new Set(lidas?.telas.map((t) => t.id) ?? [])
  if ([...ids].some((id) => !conhecidas.has(id)))
    return { ok: false, motivo: 'Tela não encontrada.' }
  const versoes: string[] = []
  for (const t of lidas!.telas) {
    if (!ids.has(t.id)) continue
    if (!t.resultado.ok) return { ok: false, motivo: t.resultado.motivo }
    versoes.push(t.resultado.versaoId)
  }
  return { ok: true, versoes }
}
