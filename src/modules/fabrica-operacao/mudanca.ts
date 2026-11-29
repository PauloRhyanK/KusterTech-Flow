/**
 * Mudança no meio do caminho: o dono acrescenta ou muda algo com a demanda em andamento. O planejador lê o
 * plano e a situação de cada etapa e diz onde a mudança entra; o trabalho afetado espera a nova aprovação.
 */
import type { EstadoDaEtapa } from './etapas'
import { mudancaDaEtapa, type DefinicaoDaEtapa, type Mudanca } from './plano'

export type SituacaoParaODono = 'pronta' | 'em_andamento' | 'nao_comecou' | 'travada'

export interface Andamento {
  chave: string
  situacao: SituacaoParaODono
}

export function situacaoDaEtapa(estado: EstadoDaEtapa): SituacaoParaODono {
  if (estado === 'mergeada' || estado === 'concluida') return 'pronta'
  if (estado === 'pendente') return 'nao_comecou'
  if (estado === 'bloqueada' || estado === 'cancelada') return 'travada'
  return 'em_andamento'
}

export { EFEITOS, mudancaSchema, type Mudanca } from './plano'

/** Problemas da mudança, em português: coerência com o plano novo e com o que já foi feito. */
export function conferirMudanca(
  m: Mudanca,
  chavesNovas: readonly string[],
  andamento: readonly Andamento[],
): string[] {
  const antes = new Map(andamento.map((a) => [a.chave, a.situacao]))
  const problemas: string[] = []
  for (const { chave, efeito } of m.etapas) {
    const noPlano = chavesNovas.includes(chave)
    if (efeito === 'sai') {
      if (noPlano)
        problemas.push(`Mudança: "${chave}" está marcada como saindo, mas continua no plano.`)
      continue
    }
    if (!noPlano) {
      problemas.push(`Mudança: "${chave}" não está no plano novo.`)
      continue
    }
    if ((efeito === 'nova' || efeito === 'refaz') && antes.has(chave)) {
      problemas.push(`Mudança: "${chave}" já existia; use outra chave para a etapa ${efeito}.`)
    }
    if (efeito === 'muda' && antes.get(chave) === 'pronta') {
      problemas.push(`Mudança: "${chave}" já está pronta; crie uma etapa nova que refaz.`)
    }
  }
  for (const a of andamento) {
    if (
      !chavesNovas.includes(a.chave) &&
      !m.etapas.some((e) => e.chave === a.chave && e.efeito === 'sai')
    ) {
      problemas.push(`Mudança: "${a.chave}" saiu do plano; marque-a como "sai".`)
    }
  }
  return problemas
}

/**
 * Etapas da versão aprovada que a versão pendente tira ou muda de forma material (a mesma regra da
 * aprovação: o que muda assim ganha linha nova e o trabalho antigo não serve): o PR delas espera.
 */
export function afetadasPelaPendente(
  aprovadas: readonly DefinicaoDaEtapa[],
  propostas: readonly DefinicaoDaEtapa[] | null,
): Set<string> {
  if (propostas === null) return new Set()
  const novas = new Map(propostas.map((p) => [p.chave, p]))
  return new Set(
    aprovadas
      .filter((a) => {
        const nova = novas.get(a.chave)
        return nova === undefined || mudancaDaEtapa(a, nova).length > 0
      })
      .map((a) => a.chave),
  )
}
