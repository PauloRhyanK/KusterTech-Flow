/**
 * Reserva de workers para os gates (revisão do PR, merge). Revisar leva um minuto; executar ou corrigir leva de
 * meia a uma hora. Em 07/12/2026 os quatro workers vivos ficaram todos em correções longas e as revisões
 * esperaram atrás delas, com 23 itens parados. Com a reserva, um worker (dois, numa frota grande) nunca pega
 * execução: fica livre para o gate que aparecer.
 */
export function reservaParaGates(workersVivos: number): number {
  if (workersVivos >= 8) return 2
  return workersVivos >= 3 ? 1 : 0
}

/** O worker que pede tarefa pode começar uma execução longa, ou tem de ficar livre para os gates. */
export function podeComecarExecucao(workersVivos: number, execucoesEmCurso: number): boolean {
  // menos de três workers: não há o que reservar (uma máquina só não pode parar de executar)
  if (reservaParaGates(workersVivos) === 0) return true
  return execucoesEmCurso < workersVivos - reservaParaGates(workersVivos)
}

/**
 * Quantas correções de PR de sessão rodam ao mesmo tempo. Medido em 07/12/2026: com a Fábrica corrigindo o PR
 * reprovado, 9 dos 10 workers ficaram nessas correções e 12 etapas de demanda esperaram. Um terço da frota
 * (pelo menos uma) fica com os PRs de sessão; o resto é das demandas.
 */
export function tetoDeCorrecoesDeSessao(workersVivos: number): number {
  return Math.max(1, Math.floor(workersVivos / 3))
}

/**
 * O worker conta para a frota só se tem conta com login: o que declarou a lista vazia (login vencido) segue
 * dando sinal, mas não revisa nem executa. Em 07/12/2026 dois assim ocuparam a reserva dos gates e as revisões
 * ficaram sem ninguém. `contas` é o `WorkerDaFabrica.contas` (`{ contas: string[] | null }`); sem o campo, ou com
 * `null`, é worker antigo, que vale pela conta principal.
 */
export function temContaParaTrabalhar(contas: unknown): boolean {
  if (typeof contas !== 'object' || contas === null) return true
  const lista = (contas as { contas?: unknown }).contas
  return !Array.isArray(lista) || lista.length > 0
}

/** Sem sinal há mais tempo que isto, o worker não conta como vivo (o pedido de tarefa e o batimento renovam). */
export const SINAL_DE_WORKER_VIVO_MS = 3 * 60 * 1000
