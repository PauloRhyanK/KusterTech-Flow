/** Validação da fila de contas de uma demanda ou ideia (regra pura). */
import type { ContaLigada } from './roteamento'

export type FilaDeContas = { contas: readonly string[]; tetoApiUsd: number | null }

export type ResultadoDaFila = { ok: true } | { ok: false; erro: string }

/** O menor teto da chave de API aceito (o custo é gravado com 4 casas; abaixo de 1 centavo não roda nada). */
export const TETO_MINIMO_USD = 0.01
export const TETO_ABAIXO_DO_MINIMO = 'O teto mínimo é US$ 0,01.'

/** Confere a fila contra as contas ligadas: um executor só, sem repetição, modelo aceito e teto da chave. */
export function validarFila(
  fila: FilaDeContas,
  executor: ContaLigada['executor'],
  modelo: string,
  ligadas: readonly ContaLigada[],
): ResultadoDaFila {
  if (fila.contas.length === 0) return { ok: true }
  if (new Set(fila.contas).size !== fila.contas.length) {
    return { ok: false, erro: 'Conta repetida na fila.' }
  }
  const contas: ContaLigada[] = []
  for (const chave of fila.contas) {
    const conta = ligadas.find((l) => l.chave === chave)
    if (!conta) return { ok: false, erro: 'Essa conta não está ligada.' }
    if (conta.executor !== executor) {
      return { ok: false, erro: 'A fila só pode ter contas do mesmo executor.' }
    }
    contas.push(conta)
  }
  for (const conta of contas) {
    if (conta.tipo === 'api') {
      if (conta.executor !== 'claude') {
        return { ok: false, erro: 'Só a chave da Anthropic é aceita por enquanto.' }
      }
    } else if (!conta.modelos.includes(modelo)) {
      return { ok: false, erro: `A conta ${conta.chave} não tem esse modelo.` }
    }
  }
  if (contas.some((c) => c.tipo === 'api') && !(fila.tetoApiUsd !== null && fila.tetoApiUsd > 0)) {
    return { ok: false, erro: 'Com a chave de API na fila, o teto em US$ é obrigatório.' }
  }
  if (contas.some((c) => c.tipo === 'api') && fila.tetoApiUsd! < TETO_MINIMO_USD) {
    return { ok: false, erro: TETO_ABAIXO_DO_MINIMO }
  }
  return { ok: true }
}

/** A fila contém alguma conta de chave de API? */
export function filaTemChave(fila: FilaDeContas, ligadas: readonly ContaLigada[]): boolean {
  return fila.contas.some((chave) => ligadas.find((l) => l.chave === chave)?.tipo === 'api')
}

/**
 * A fila que a demanda herda da ideia do Estúdio: sem as contas que não estão mais ligadas (a ideia não falha por
 * isso), na mesma ordem. Sem a chave na fila que sobrou, o teto vira null.
 */
export function filaHerdada(fila: FilaDeContas, ligadas: readonly ContaLigada[]): FilaDeContas {
  const contas = fila.contas.filter((chave) => ligadas.some((l) => l.chave === chave))
  const sobrou = { contas, tetoApiUsd: fila.tetoApiUsd }
  return { contas, tetoApiUsd: filaTemChave(sobrou, ligadas) ? fila.tetoApiUsd : null }
}

const ehApi = (chave: string, ligadas: readonly ContaLigada[]) =>
  ligadas.find((l) => l.chave === chave)?.tipo === 'api'

/** Confere o teto de cada chave de API da fila: todas têm teto (mínimo US$ 0,01) e só chave de API tem teto. */
export function validarTetos(
  contas: readonly string[],
  tetos: Readonly<Record<string, number>>,
  ligadas: readonly ContaLigada[],
): ResultadoDaFila {
  for (const chave of Object.keys(tetos)) {
    if (!contas.includes(chave) || !ehApi(chave, ligadas)) {
      return { ok: false, erro: 'Teto de conta que não é chave de API na fila.' }
    }
  }
  for (const chave of contas) {
    if (!ehApi(chave, ligadas)) continue
    const teto = tetos[chave]
    if (teto === undefined || !(teto > 0))
      return { ok: false, erro: `Falta o teto da conta ${chave}.` }
    if (teto < TETO_MINIMO_USD) return { ok: false, erro: TETO_ABAIXO_DO_MINIMO }
  }
  return { ok: true }
}

/** Os tetos que a demanda herda da ideia: só os das contas que ficaram na fila. */
export function tetosHerdados(
  contas: readonly string[],
  tetos: Readonly<Record<string, number>>,
): Record<string, number> {
  return Object.fromEntries(Object.entries(tetos).filter(([chave]) => contas.includes(chave)))
}
