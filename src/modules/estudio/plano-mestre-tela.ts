/**
 * Textos puros das telas 6 (Plano mestre) e 8 (Aprovação) do Estúdio (E13b, E14): cartões das demandas, chips,
 * conferências, botão e frase da aprovação. Copiados do protótipo aprovado (D74).
 */
import type { PlanoMestreProposto } from './contrato'
import { ordemTopologica, rotuloDaLiberacao } from './plano-mestre'

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** [1] → "1"; [1, 2] → "1 e 2"; [1, 2, 3] → "1, 2 e 3" (ordenados, sem repetir). */
export function listaDeNumeros(ns: readonly number[]): string {
  const l = [...new Set(ns)].sort((a, b) => a - b).map(String)
  if (l.length <= 1) return l[0] ?? ''
  return `${l.slice(0, -1).join(', ')} e ${l.at(-1)}`
}

/** "API Exemplo · sem tela" | "Tela 4 · desenho aprovado" | "Telas 1, 2 e 3 · desenhos aprovados". */
export function chipDaDemanda(repositorio: string, telas: readonly number[]): string {
  if (telas.length === 0) return `${repositorio} · sem tela`
  if (telas.length === 1) return `Tela ${telas[0]} · desenho aprovado`
  return `Telas ${listaDeNumeros(telas)} · desenhos aprovados`
}

export interface DemandaNoPlano {
  numero: number
  chave: string
  titulo: string
  objetivo: string
  criterios: string[]
  /** "Começa quando você aprovar" | "Depois da 1 no ar". */
  liberacao: string
  /** Começa na aprovação (ícone de play); senão espera (relógio). */
  comeca: boolean
  chip: string
  /** "Espera: WhatsApp ou e-mail?" quando aguarda uma pendência ainda aberta. */
  espera: string | null
}

/** Os cartões da tela 6, na ordem topológica (a mesma numeração das filhas depois de aprovado). */
export function demandasNaTela(
  p: PlanoMestreProposto,
  ctx: {
    repositorios: ReadonlyMap<string, string>
    numeroDaTela: ReadonlyMap<string, number>
    pendenciasAbertas: ReadonlyMap<string, string>
  },
): DemandaNoPlano[] {
  const ordem = ordemTopologica(p.demandas)
  const numero = new Map(ordem.map((c, i) => [c, i + 1]))
  const porChave = new Map(p.demandas.map((d) => [d.chave, d]))
  return ordem.map((chave, i) => {
    const d = porChave.get(chave)!
    const dependeDe = d.dependeDe.map((c) => numero.get(c)).filter((n) => n !== undefined)
    const esperas = d.aguarda
      .map((id) => ctx.pendenciasAbertas.get(id))
      .filter((t): t is string => t !== undefined)
    const telas = d.telas
      .map((t) => ctx.numeroDaTela.get(t))
      .filter((n): n is number => n !== undefined)
    return {
      numero: i + 1,
      chave,
      titulo: d.titulo,
      objetivo: d.objetivo,
      criterios: [...d.criterios],
      liberacao: rotuloDaLiberacao({ dependeDe }),
      comeca: dependeDe.length === 0 && esperas.length === 0,
      chip: chipDaDemanda(ctx.repositorios.get(d.repositorioId) ?? 'Repositório', telas),
      espera: esperas.length > 0 ? `Espera: ${esperas.join('; ')}` : null,
    }
  })
}

/** "Aprovar e liberar a demanda 1" | "Aprovar e liberar as demandas 1 e 2" | "Aprovar o plano". */
export function botaoDaAprovacao(liberadas: readonly number[]): string {
  if (liberadas.length === 0) return 'Aprovar o plano'
  if (liberadas.length === 1) return `Aprovar e liberar a demanda ${liberadas[0]}`
  return `Aprovar e liberar as demandas ${listaDeNumeros(liberadas)}`
}

/** "As demandas 2 e 3 começam sozinhas quando a 1 estiver no ar." */
export function fraseDoDepois(liberadas: readonly number[], proximas: readonly number[]): string {
  if (proximas.length === 0 || liberadas.length === 0) {
    return 'As outras começam sozinhas quando as anteriores estiverem no ar.'
  }
  const quem =
    proximas.length === 1
      ? `A demanda ${proximas[0]} começa sozinha`
      : `As demandas ${listaDeNumeros(proximas)} começam sozinhas`
  const ls = [...new Set(liberadas)].sort((a, b) => a - b).map((n) => `a ${n}`)
  const anteriores = ls.length === 1 ? ls[0] : `${ls.slice(0, -1).join(', ')} e ${ls.at(-1)}`
  return `${quem} quando ${anteriores} ${ls.length === 1 ? 'estiver' : 'estiverem'} no ar.`
}

export interface Conferencia {
  texto: string
  detalhe: string
  tom: 'ok' | 'warn'
  href: string
}

/** As quatro conferências da tela 8 (decisões, desenhos, plano, crítico), cada uma com o "Ver". */
export function conferenciasDaAprovacao(e: {
  ideiaId: string
  decisoes: number
  /** Pendências abertas que seguram filhas e as demandas que elas seguram. */
  pendencias: { abertas: number; demandas: number[] }
  desenhos: { aprovados: number; total: number }
  demandas: number
  criterios: number
  critica: { revisada: boolean; bloqueadores: number; riscosAceitos: number }
}): Conferencia[] {
  const base = `/estudio/${e.ideiaId}`
  const p = e.pendencias
  const detalheDaPendencia =
    p.abertas === 0 || p.demandas.length === 0
      ? 'Nenhuma pendência aberta'
      : `${plural(p.abertas, 'pendência fecha', 'pendências fecham')} antes ${
          p.demandas.length === 1
            ? `da demanda ${p.demandas[0]}`
            : `das demandas ${listaDeNumeros(p.demandas)}`
        }`
  const d = e.desenhos
  const c = e.critica
  return [
    {
      texto: plural(e.decisoes, 'decisão aprovada', 'decisões aprovadas'),
      detalhe: detalheDaPendencia,
      tom: 'ok',
      href: base,
    },
    d.total === 0
      ? {
          texto: 'Nenhum desenho',
          detalhe: 'As demandas não têm tela',
          tom: 'ok',
          href: `${base}/canvas`,
        }
      : {
          texto: `${d.aprovados} de ${d.total} ${d.total === 1 ? 'desenho aprovado' : 'desenhos aprovados'}`,
          detalhe: 'É protótipo, não código pronto',
          tom: d.aprovados === d.total ? 'ok' : 'warn',
          href: `${base}/canvas`,
        },
    {
      texto: `Plano mestre com ${plural(e.demandas, 'demanda', 'demandas')}`,
      detalhe: plural(e.criterios, 'critério de aceite', 'critérios de aceite'),
      tom: 'ok',
      href: `${base}/plano`,
    },
    !c.revisada
      ? {
          texto: 'Crítico: ainda não revisou',
          detalhe: 'Peça a revisão antes de aprovar',
          tom: 'warn',
          href: `${base}/critica`,
        }
      : {
          texto:
            c.bloqueadores === 0
              ? 'Crítico: nenhum bloqueador'
              : `Crítico: ${plural(c.bloqueadores, 'bloqueador', 'bloqueadores')}`,
          detalhe:
            c.riscosAceitos === 0
              ? 'Nenhum risco aceito'
              : `${plural(c.riscosAceitos, 'risco aceito', 'riscos aceitos')} por você`,
          tom: c.bloqueadores > 0 || c.riscosAceitos > 0 ? 'warn' : 'ok',
          href: `${base}/critica`,
        },
  ]
}
