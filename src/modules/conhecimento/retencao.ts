/**
 * Retenção do original de áudio e vídeo (K2; decisão do dono, 30/11/2026): sai depois de 90 dias, ou antes
 * se o disco ficar com menos de 15% livre — primeiro os mais antigos já transcritos. Gravação que ainda espera
 * transcrição só sai pelo prazo. A transcrição e os itens ficam.
 */
export const LIMITE_LIVRE = 0.15

export interface OriginalGuardado {
  id: string
  retencaoAte: Date | null
  transcrita: boolean
  criadaEm: Date
  tamanho: number
}

export function escolherParaApagar(
  revisoes: readonly OriginalGuardado[],
  agora: Date,
  disco: { livres: number; total: number },
  limiteLivre: number = LIMITE_LIVRE,
): string[] {
  const vencidas = revisoes.filter((r) => r.retencaoAte !== null && r.retencaoAte <= agora)
  const saem = vencidas.map((r) => r.id)
  let livres = disco.livres + vencidas.reduce((n, r) => n + r.tamanho, 0)
  const alvo = disco.total * limiteLivre
  const candidatas = revisoes
    .filter((r) => r.transcrita && !saem.includes(r.id))
    .sort((a, b) => a.criadaEm.getTime() - b.criadaEm.getTime())
  for (const r of candidatas) {
    if (livres >= alvo) break
    saem.push(r.id)
    livres += r.tamanho
  }
  return saem
}
