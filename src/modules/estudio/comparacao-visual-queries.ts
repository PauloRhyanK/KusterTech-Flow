/**
 * Leitura das comparações visuais (E20) para a página da demanda. Quem chama já exigiu `desenvolvimento.ler`;
 * aqui entram os módulos e o `podeVerIdeia` da ideia da demanda (sem acesso: nada, sem dizer que existe).
 */
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { moduloAtivo } from '@/lib/modulos'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { lerRegioes, type ComparacaoMostrada, type ComparacoesDaTela } from './comparacao-visual'
import { podeVerIdeia } from './model'

export async function comparacoesDaDemanda(
  s: Sujeito,
  demanda: { id: string; ideiaId: string | null },
  telasDaDemanda: readonly { telaId: string; n: number; nome: string }[],
): Promise<ComparacoesDaTela[]> {
  if (!moduloAtivo('estudio') || !moduloAtivo('fabrica-operacao')) return []
  const linhas = await db.comparacaoVisual.findMany({
    where: { demandaId: demanda.id },
    orderBy: [{ criadaEm: 'desc' }, { id: 'asc' }],
  })
  if (linhas.length === 0) return []
  if (!(await podeVerAIdeiaDaDemanda(s, demanda.ideiaId))) return []

  const idsDeArquivo = linhas.flatMap((l) =>
    [l.aprovadaId, l.implementadaId, l.diferencaId].filter((id): id is string => id !== null),
  )
  const versoesIds = [...new Set(linhas.flatMap((l) => (l.versaoId ? [l.versaoId] : [])))]
  const telasIds = [...new Set(linhas.map((l) => l.telaId))]
  const [vivos, versoes, telas] = await Promise.all([
    db.arquivoDaDemanda.findMany({
      where: { id: { in: idsDeArquivo }, demandaId: demanda.id, apagadoEm: null },
      select: { id: true },
    }),
    db.versaoDaTela.findMany({
      where: { id: { in: versoesIds } },
      select: { id: true, numero: true },
    }),
    db.telaDoCanvas.findMany({ where: { id: { in: telasIds } }, select: { id: true, nome: true } }),
  ])
  const vivo = new Set(vivos.map((a) => a.id))
  const numero = new Map(versoes.map((v) => [v.id, v.numero]))
  const nomeDaTela = new Map(telas.map((t) => [t.id, t.nome]))
  const daDemanda = new Map(telasDaDemanda.map((t) => [t.telaId, t]))
  const seVivo = (id: string | null) => (id !== null && vivo.has(id) ? id : null)

  const porTela = new Map<string, ComparacaoMostrada[]>()
  for (const l of linhas) {
    const c: ComparacaoMostrada = {
      id: l.id,
      estado: l.estado === 'pronta' ? 'pronta' : 'falhou',
      percentual: l.percentual,
      regioes: lerRegioes(l.regioes),
      alturaAprovada: l.alturaAprovada,
      alturaImplementada: l.alturaImplementada,
      alturaComparada: l.alturaComparada,
      larguraComparada: l.larguraComparada,
      larguraImplementada: l.larguraImplementada,
      motivo: l.motivo,
      versao: l.versaoId ? (numero.get(l.versaoId) ?? null) : null,
      rota: l.rota,
      aprovadaId: seVivo(l.aprovadaId),
      implementadaId: seVivo(l.implementadaId),
      diferencaId: seVivo(l.diferencaId),
      criadaEm: l.criadaEm,
    }
    porTela.set(l.telaId, [...(porTela.get(l.telaId) ?? []), c])
  }

  const resultado = [...porTela].map(([telaId, [atual, ...anteriores]]) => {
    const t = daDemanda.get(telaId)
    return {
      telaId,
      n: t?.n ?? null,
      nome: t?.nome ?? nomeDaTela.get(telaId) ?? 'Tela removida do Canvas',
      atual: atual!,
      anteriores,
    }
  })
  // na ordem das telas da demanda; as que saíram dela, no fim
  return resultado.sort(
    (a, b) => (a.n ?? Number.MAX_SAFE_INTEGER) - (b.n ?? Number.MAX_SAFE_INTEGER),
  )
}

/** Demanda sem ideia: sim; com ideia: só quem a vê (`podeVerIdeia`). Também para as imagens da comparação. */
export async function podeVerAIdeiaDaDemanda(s: Sujeito, ideiaId: string | null): Promise<boolean> {
  if (ideiaId === null) return true
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { clienteId: true, projetoId: true },
  })
  return ideia !== null && podeVerIdeia(ideia, await escopoDoLeitor(s, 'desenvolvimento.ler'))
}
