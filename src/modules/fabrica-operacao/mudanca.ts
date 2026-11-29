/**
 * Mudança no meio do caminho: o dono acrescenta ou muda algo com a demanda em andamento. O planejador lê o
 * plano e a situação de cada etapa e diz onde a mudança entra; o trabalho afetado espera a nova aprovação.
 */
import { z } from 'zod'
import type { EstadoDaEtapa } from './etapas'
import type { DefinicaoDaEtapa } from './plano'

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

export const EFEITOS = ['sem_mudanca', 'muda', 'nova', 'refaz', 'sai'] as const

/** O "onde entra" que o planejador escreve em `conteudo.mudanca` quando o plano já estava em andamento. */
export const mudancaSchema = z.object({
  resumo: z.string().trim().min(1).max(300),
  etapas: z.array(z.object({ chave: z.string().min(1).max(80), efeito: z.enum(EFEITOS) })).max(50),
})
export type Mudanca = z.infer<typeof mudancaSchema>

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

const definicaoDe = (d: DefinicaoDaEtapa) =>
  JSON.stringify([
    d.tipo,
    d.instrucoes,
    d.verificacao,
    d.repositorioId,
    [...d.arquivos].sort(),
    [...d.dependeDe].sort(),
  ])

/**
 * Etapas da versão aprovada que a versão pendente tira ou redefine: o trabalho delas (PR aberto) não entra
 * até a nova aprovação. Prioridade e papel não contam.
 */
export function afetadasPelaPendente(
  aprovadas: readonly DefinicaoDaEtapa[],
  propostas: readonly DefinicaoDaEtapa[] | null,
): Set<string> {
  if (propostas === null) return new Set()
  const novas = new Map(propostas.map((p) => [p.chave, definicaoDe(p)]))
  return new Set(aprovadas.filter((a) => novas.get(a.chave) !== definicaoDe(a)).map((a) => a.chave))
}
