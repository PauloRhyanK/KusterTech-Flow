/**
 * Painel do Estúdio: situação de uma demanda em uma palavra. Regra pura, sem banco nem autorização.
 */
import type { TomDeEstado } from '@/lib/ui/badge-de-estado'
import { etapasEntregues, type EtapaNoAcompanhamento } from './acompanhamento'

export interface EntradaDaSituacao {
  trabalhando: boolean
  esperandoDono: boolean
  etapas: readonly EtapaNoAcompanhamento[]
}

export function situacaoNoPainel(e: EntradaDaSituacao): { texto: string; tom: TomDeEstado } {
  const algumaEm = (estados: string[]) => e.etapas.some((x) => estados.includes(x.estado))
  if (e.esperandoDono || algumaEm(['aguardando_dono', 'bloqueada']) || etapasEntregues(e.etapas)) {
    return { texto: 'Esperando você', tom: 'atencao' }
  }
  if (algumaEm(['executando', 'aguardando_gates'])) return { texto: 'Em execução', tom: 'execucao' }
  if (e.trabalhando || e.etapas.length === 0) return { texto: 'Planejando', tom: 'informacao' }
  return { texto: 'Parada', tom: 'neutro' }
}
