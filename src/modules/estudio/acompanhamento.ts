/**
 * Acompanhamento da demanda (Estúdio): funções puras que resumem "o que espera de mim" e escolhem a etapa atual.
 * Sem banco e sem autorização: a leitura está em `acompanhamento-queries.ts`.
 */

export interface EtapaNoAcompanhamento {
  chave: string
  tipo: string
  estado: string
  prUrl: string | null
}

export type TipoDeEspera = 'pergunta' | 'aprovar' | 'desenho' | 'travada'

export interface ItemDeEspera {
  tipo: TipoDeEspera
  texto: string
}

export interface EntradaDaEspera {
  encerrada: boolean
  /** Há um turno do planejador ou do crítico rodando: é a vez da Fábrica. */
  trabalhando: boolean
  pergunta: string | null
  aprovar: { numero: number } | null
  etapas: readonly EtapaNoAcompanhamento[]
}

const EM_CURSO = ['executando', 'aguardando_gates', 'aguardando_dono']
const PRONTAS = ['mergeada', 'concluida']

/** A etapa em curso; sem nenhuma, a primeira que ainda não está pronta (cancelada não conta); senão `null`. */
export function etapaAtual(etapas: readonly EtapaNoAcompanhamento[]): EtapaNoAcompanhamento | null {
  const emCurso = etapas.find((e) => EM_CURSO.includes(e.estado))
  if (emCurso) return emCurso
  return etapas.find((e) => !PRONTAS.includes(e.estado) && e.estado !== 'cancelada') ?? null
}

export function resumirEspera(e: EntradaDaEspera): { itens: ItemDeEspera[]; frase: string } {
  if (e.encerrada) return { itens: [], frase: 'Demanda encerrada.' }
  const itens: ItemDeEspera[] = []
  if (!e.trabalhando) {
    if (e.pergunta) itens.push({ tipo: 'pergunta', texto: `Responder: ${e.pergunta}` })
    if (e.aprovar) {
      itens.push({ tipo: 'aprovar', texto: `Aprovar a versão ${e.aprovar.numero} do plano` })
    }
  }
  for (const x of e.etapas) {
    if (x.tipo === 'desenho' && x.estado === 'aguardando_dono') {
      itens.push({ tipo: 'desenho', texto: `Aprovar ou pedir ajuste no desenho "${x.chave}"` })
    }
  }
  for (const x of e.etapas) {
    if (x.estado === 'bloqueada') {
      itens.push({ tipo: 'travada', texto: `A etapa "${x.chave}" travou e precisa de você` })
    }
  }
  if (itens.length > 0) return { itens, frase: `Espera você: ${itens.length}.` }
  const andando = e.trabalhando || e.etapas.some((x) => EM_CURSO.includes(x.estado))
  return {
    itens,
    frase: andando
      ? 'Nada espera você agora. A Fábrica está trabalhando.'
      : 'Nada espera você agora.',
  }
}
