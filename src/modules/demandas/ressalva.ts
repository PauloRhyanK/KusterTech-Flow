// A ressalva de uma demanda: o Paulo publicou apesar de a Fábrica pedir para não publicar.
// Regras puras (sem banco, sem relógio), lidas dos eventos que o Flow já guarda.

/** O fim do motivo da trava de publicação (`CAUDA_DA_PUBLICACAO` do kit): mudou lá, muda aqui. */
export const CAUDA_DA_PUBLICACAO = 'Retomar publica mesmo assim; Encerrar não publica.'

/** O evento "Conferi, funciona". */
export const EVENTO_RESSALVA_CONFERIDA = 'ressalva_conferida'

/** O "Desfazer conferência" da ressalva e o de uma parte. */
export const EVENTO_RESSALVA_REABERTA = 'ressalva_reaberta'
export const EVENTO_CONFERENCIA_DESFEITA = 'conferencia_desfeita'

/** O que é só do Flow: não volta para a Fábrica. */
export const EVENTOS_SO_DO_FLOW = [
  EVENTO_RESSALVA_CONFERIDA,
  EVENTO_RESSALVA_REABERTA,
  EVENTO_CONFERENCIA_DESFEITA,
]

/** Os tipos de evento que decidem a ressalva (é o que as consultas precisam trazer). */
export const EVENTOS_DA_RESSALVA = [
  'travada',
  'retomada',
  EVENTO_RESSALVA_CONFERIDA,
  EVENTO_RESSALVA_REABERTA,
]

export interface Ressalva {
  motivo: string
  seguradaEm: Date
  publicadaEm: Date
  conferidaEm: Date | null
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
