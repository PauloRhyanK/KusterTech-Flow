/** Tarefas do worker do Flow para o conhecimento (K2): retenção dos originais de áudio e vídeo. */
import { statfs } from 'node:fs/promises'
import { db } from '@/lib/db'
import { apagarArquivo, diretorioDosArquivos } from '@/modules/demandas/arquivos'
import { escolherParaApagar } from './retencao'

export async function espacoDoDisco(): Promise<{ livres: number; total: number }> {
  const s = await statfs(diretorioDosArquivos())
  return { livres: s.bavail * s.bsize, total: s.blocks * s.bsize }
}

export async function reterOriginais(
  agora: Date,
  lerDisco: () => Promise<{ livres: number; total: number }> = espacoDoDisco,
): Promise<{ apagados: number }> {
  const guardados = await db.revisaoDaFonte.findMany({
    where: { caminho: { not: null }, fonte: { tipo: { in: ['audio', 'video'] } } },
    select: {
      id: true,
      fonteId: true,
      tamanho: true,
      criadaEm: true,
      fonte: { select: { retencaoAte: true } },
      tarefas: { where: { tipo: 'transcrever', estado: 'feita' }, select: { id: true } },
    },
  })
  if (guardados.length === 0) return { apagados: 0 }
  const saem = escolherParaApagar(
    guardados.map((r) => ({
      id: r.id,
      retencaoAte: r.fonte.retencaoAte,
      transcrita: r.tarefas.length > 0,
      criadaEm: r.criadaEm,
      tamanho: r.tamanho,
    })),
    agora,
    await lerDisco(),
  )
  for (const id of saem) {
    const r = guardados.find((g) => g.id === id)!
    // primeiro o registro (a busca e o worker param de usar), depois o arquivo
    await db.revisaoDaFonte.update({
      where: { id },
      data: { caminho: null, originalApagadoEm: agora },
    })
    await apagarArquivo(r.fonteId, id, 'conhecimento')
  }
  return { apagados: saem.length }
}
