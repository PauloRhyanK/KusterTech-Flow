/** Leituras dos desenhos da conversa (E9): o HTML de um diagrama e as contagens do Canvas para o cartão. */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { situacaoDaTela, type EstadoDaVersao } from './canvas'
import type { ResumoDoCanvas } from './desenhos'
import { podeVerIdeia } from './model'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * O HTML de um diagrama da ideia. `null` quando a ideia não existe, o leitor não pode vê-la
 * (`podeVerIdeia`), o material é de outra ideia ou não tem HTML: a rota responde 404 sem dizer qual.
 */
export async function obterDiagrama(
  s: Sujeito,
  ideiaId: string,
  materialId: string,
): Promise<{ titulo: string; html: string } | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  if (!UUID.test(ideiaId) || !UUID.test(materialId)) return null
  const material = await db.materialDaIdeia.findUnique({
    where: { id: materialId },
    select: {
      ideiaId: true,
      html: true,
      titulo: true,
      ideia: { select: { clienteId: true, projetoId: true } },
    },
  })
  if (!material || material.ideiaId !== ideiaId || material.html === null) return null
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  return podeVerIdeia(material.ideia, leitor)
    ? { titulo: material.titulo, html: material.html }
    : null
}

/** Contagens do Canvas da ideia para o cartão da conversa; null sem canvas. Quem chama já checou o acesso. */
export async function resumoDoCanvas(ideiaId: string): Promise<ResumoDoCanvas | null> {
  const canvas = await db.canvas.findUnique({
    where: { ideiaId },
    select: {
      telas: {
        where: { removidaNoDoopEm: null },
        select: { versoes: { select: { numero: true, estado: true } } },
      },
    },
  })
  if (!canvas) return null
  let aprovadas = 0
  let emRevisao = 0
  let versao: number | null = null
  for (const t of canvas.telas) {
    const versoes = t.versoes.map((v) => ({ numero: v.numero, estado: v.estado as EstadoDaVersao }))
    const s = situacaoDaTela(versoes)
    if (s.bola === 'ok') aprovadas++
    else if (s.bola === 'warn') emRevisao++
    for (const v of versoes) versao = Math.max(versao ?? 0, v.numero)
  }
  return { telas: canvas.telas.length, aprovadas, emRevisao, versao }
}
