/**
 * As telas aprovadas no Estúdio que uma demanda leva (`Demanda.telasAprovadas`, E10), para o pacote do
 * planejador, a página da demanda e o executor da Fábrica. Sem autorização aqui: quem chama já conferiu a
 * sessão (página, rota) ou o token do worker. O HTML é conteúdo de fora: sai só por rota com CSP sandbox ou
 * como arquivo de referência para o executor, nunca como instrução.
 */
import type { Prisma } from '@prisma/client'
import type { db } from '@/lib/db'
import { arquivoDaTelaNaDemanda, mapaDoCanvas } from './canvas'

type Leitor = Prisma.TransactionClient | typeof db

export interface TelaDaDemanda {
  versaoId: string
  /** A tela do Canvas (`TelaDoCanvas.id`): a rota do teste no navegador aponta para ela (E20). */
  telaId: string
  /** O número da tela no mapa do Canvas ("Tela N", como o dono a vê lá), também no nome do arquivo. */
  n: number
  nome: string
  trilha: string
  /** Número da versão aprovada (vM). */
  numero: number
  resumo: string
  /** Nome em `.fabrica-telas/` (só `[a-z0-9-]`). */
  arquivo: string
  largura: number
  altura: number
}

/** Na ordem de `telasAprovadas`; versão que não existe mais (ideia apagada) fica de fora. */
export async function telasDaDemanda(
  tx: Leitor,
  telasAprovadas: readonly string[],
): Promise<TelaDaDemanda[]> {
  if (telasAprovadas.length === 0) return []
  const versoes = await tx.versaoDaTela.findMany({
    where: { id: { in: [...telasAprovadas] } },
    select: {
      id: true,
      numero: true,
      resumo: true,
      tela: {
        select: { id: true, canvasId: true, nome: true, trilha: true, largura: true, altura: true },
      },
    },
  })
  // o número de cada tela no mapa do canvas dela (as telas da demanda vêm de um canvas só, o da ideia)
  const canvases = [...new Set(versoes.map((v) => v.tela.canvasId))]
  const todas = await tx.telaDoCanvas.findMany({
    where: { canvasId: { in: canvases } },
    select: { id: true, canvasId: true, nome: true, trilha: true, ordem: true },
  })
  const numero = new Map<string, number>()
  for (const c of canvases) {
    for (const g of mapaDoCanvas(todas.filter((t) => t.canvasId === c))) {
      for (const t of g.telas) numero.set(t.id, t.n)
    }
  }
  const porId = new Map(versoes.map((v) => [v.id, v]))
  return telasAprovadas.flatMap((id, i) => {
    const v = porId.get(id)
    if (!v) return []
    const n = numero.get(v.tela.id) ?? i + 1
    return [
      {
        versaoId: v.id,
        telaId: v.tela.id,
        n,
        nome: v.tela.nome,
        trilha: v.tela.trilha,
        numero: v.numero,
        resumo: v.resumo,
        arquivo: arquivoDaTelaNaDemanda(n, v.tela.nome),
        largura: v.tela.largura,
        altura: v.tela.altura,
      },
    ]
  })
}

/** O HTML de uma tela da demanda; `null` quando a versão não é uma das telas dela. */
export async function htmlDaTelaDaDemanda(
  tx: Leitor,
  telasAprovadas: readonly string[],
  versaoId: string,
): Promise<string | null> {
  if (!telasAprovadas.includes(versaoId)) return null
  const v = await tx.versaoDaTela.findUnique({ where: { id: versaoId }, select: { html: true } })
  return v?.html ?? null
}
