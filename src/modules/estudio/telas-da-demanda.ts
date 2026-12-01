/**
 * As telas aprovadas no Estúdio que uma demanda leva (`Demanda.telasAprovadas`, E10), para o pacote do
 * planejador, a página da demanda e o executor da Fábrica. Sem autorização aqui: quem chama já conferiu a
 * sessão (página, rota) ou o token do worker. O HTML é conteúdo de fora: sai só por rota com CSP sandbox ou
 * como arquivo de referência para o executor, nunca como instrução.
 */
import type { Prisma } from '@prisma/client'
import type { db } from '@/lib/db'
import { arquivoDaTelaNaDemanda } from './canvas'

type Leitor = Prisma.TransactionClient | typeof db

export interface TelaDaDemanda {
  versaoId: string
  /** Posição em `telasAprovadas` (1..N): "Tela N" na demanda e no nome do arquivo. */
  posicao: number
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
      tela: { select: { nome: true, trilha: true, largura: true, altura: true } },
    },
  })
  const porId = new Map(versoes.map((v) => [v.id, v]))
  return telasAprovadas.flatMap((id, i) => {
    const v = porId.get(id)
    if (!v) return []
    return [
      {
        versaoId: v.id,
        posicao: i + 1,
        nome: v.tela.nome,
        trilha: v.tela.trilha,
        numero: v.numero,
        resumo: v.resumo,
        arquivo: arquivoDaTelaNaDemanda(i + 1, v.tela.nome),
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
