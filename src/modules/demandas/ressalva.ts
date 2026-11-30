// A ressalva de uma demanda: o Paulo publicou apesar de a Fábrica pedir para não publicar.
// Regras puras (sem banco, sem relógio), lidas dos eventos que o Flow já guarda.

/** O fim do motivo da trava de publicação (`CAUDA_DA_PUBLICACAO` do kit): mudou lá, muda aqui. */
export const CAUDA_DA_PUBLICACAO = 'Retomar publica mesmo assim; Encerrar não publica.'

/** O evento "Conferi, funciona". */
export const EVENTO_RESSALVA_CONFERIDA = 'ressalva_conferida'

/** O "Desfazer conferência" da ressalva e o de uma parte. */
export const EVENTO_RESSALVA_REABERTA = 'ressalva_reaberta'
export const EVENTO_CONFERENCIA_DESFEITA = 'conferencia_desfeita'

/** A demanda aberta pelo "Resolver", anotada na que tem o aviso. */
export const EVENTO_RESSALVA_EM_RESOLUCAO = 'ressalva_em_resolucao'

/** O que é só do Flow: não volta para a Fábrica. */
export const EVENTOS_SO_DO_FLOW = [
  EVENTO_RESSALVA_CONFERIDA,
  EVENTO_RESSALVA_REABERTA,
  EVENTO_CONFERENCIA_DESFEITA,
  EVENTO_RESSALVA_EM_RESOLUCAO,
]

/** Os tipos de evento que decidem a ressalva (é o que as consultas precisam trazer). */
export const EVENTOS_DA_RESSALVA = [
  'travada',
  'retomada',
  EVENTO_RESSALVA_CONFERIDA,
  EVENTO_RESSALVA_REABERTA,
  EVENTO_RESSALVA_EM_RESOLUCAO,
]

export interface Ressalva {
  motivo: string
  seguradaEm: Date
  publicadaEm: Date
  conferidaEm: Date | null
  /** As demandas abertas pelo "Resolver", da mais antiga à mais nova. */
  resolucoes?: string[]
}

export interface EventoDaRessalva {
  tipo: string
  dados: unknown
  em: Date
}

export function ehTravaDePublicacao(motivo: string | null): boolean {
  return motivo?.trim().endsWith(CAUDA_DA_PUBLICACAO) === true
}

export function motivoDaRessalva(motivo: string): string {
  return motivo.trim().slice(0, -CAUDA_DA_PUBLICACAO.length).trim()
}

/** Os eventos na ordem em que aconteceram; vale a última publicação feita com aviso. */
export function ressalvaDaDemanda(eventos: readonly EventoDaRessalva[]): Ressalva | null {
  let segurada: { motivo: string; em: Date } | null = null
  let ressalva = null as Ressalva | null
  for (const e of eventos) {
    if (e.tipo === 'travada') {
      const motivo = (e.dados as { motivo?: unknown } | null)?.motivo
      segurada =
        typeof motivo === 'string' && ehTravaDePublicacao(motivo)
          ? { motivo: motivoDaRessalva(motivo), em: e.em }
          : null
    } else if (e.tipo === 'retomada' && segurada) {
      ressalva = {
        motivo: segurada.motivo,
        seguradaEm: segurada.em,
        publicadaEm: e.em,
        conferidaEm: null,
      }
      segurada = null
    } else if (e.tipo === EVENTO_RESSALVA_CONFERIDA && ressalva) {
      ressalva = { ...ressalva, conferidaEm: e.em }
    } else if (e.tipo === EVENTO_RESSALVA_REABERTA && ressalva) {
      ressalva = { ...ressalva, conferidaEm: null }
    } else if (e.tipo === EVENTO_RESSALVA_EM_RESOLUCAO && ressalva) {
      const filha = (e.dados as { demandaId?: unknown } | null)?.demandaId
      if (typeof filha === 'string') {
        ressalva = { ...ressalva, resolucoes: [...(ressalva.resolucoes ?? []), filha] }
      }
    }
  }
  return ressalva
}

/** O que fazer diante do aviso, pela forma como a Fábrica o escreve. */
export function recomendacao(motivo: string): string {
  if (motivo.startsWith('Testado só contra')) return 'Teste você no sistema real antes de marcar.'
  if (motivo.startsWith('O back-end mudou')) {
    return 'O contrato com o servidor mudou. Peça à Fábrica para atualizar antes de testar.'
  }
  return 'Falta construir o que o aviso cita. Peça à Fábrica antes de testar.'
}

/**
 * Onde está o que falta: o primeiro outro projeto citado pelo nome no aviso (no empate, o nome
 * mais longo);
 * sem nenhum citado, o projeto da própria demanda.
 */
export function projetoDoAviso(
  motivo: string,
  projetos: readonly { id: string; nome: string }[],
  daDemanda: string,
): string {
  const citados = projetos
    .filter((p) => p.id !== daDemanda)
    .map((p) => {
      const nome = p.nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const onde = new RegExp(`(?<![\\p{L}\\p{N}])${nome}(?![\\p{L}\\p{N}])`, 'iu')
      return { id: p.id, posicao: motivo.search(onde), tamanho: p.nome.length }
    })
    .filter((p) => p.posicao >= 0)
    .sort((a, b) => a.posicao - b.posicao || b.tamanho - a.tamanho)
  return citados[0]?.id ?? daDemanda
}

export type SituacaoDaResolucao = 'resolvendo' | 'pronta'

/**
 * Onde está a resolução, pelo que aconteceu com a demanda pedida; `null` quando ela acabou sem
 * publicar. Publicada com aviso próprio, ainda não resolveu.
 */
export function situacaoDaResolucao(filha: {
  encerrada: string | null
  ressalva?: { conferidaEm: Date | null } | null
}): SituacaoDaResolucao | null {
  if (filha.encerrada === 'no_ar') {
    return filha.ressalva && !filha.ressalva.conferidaEm ? 'resolvendo' : 'pronta'
  }
  return filha.encerrada === null || filha.encerrada === 'entregue' ? 'resolvendo' : null
}
