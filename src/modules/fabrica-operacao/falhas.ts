/**
 * Classifica a falha de uma execução (D1 da spec das travas claras): `ambiente` é a máquina (disco, Docker,
 * rede, demora) e não diz nada sobre o código; a Fábrica tenta de novo sem contar para o teto (D2).
 * Motivo desconhecido conta como `codigo`: o agente tenta corrigir antes de chamar o dono.
 */

export type CategoriaDaFalha = 'ambiente' | 'configuracao' | 'codigo' | 'decisao'

/** Motivos do worker que vêm da máquina (textos de `fabrica/worker`). */
const DE_AMBIENTE: readonly RegExp[] = [
  /^erro no worker:/,
  /ENOSPC|No space left/,
  /^o docker não respondeu a tempo/,
  /^não consegui exportar o commit/,
  /^verificador:/,
  /código 124|estourou o tempo/,
  /^prazo de \d+ s estourado/,
  /terminou com código \d+ sem resultado/,
  /^reconciliação: nada entregue/,
  /^o teste no navegador (passou do prazo|não devolveu o resultado)/,
  /^o navegador não rodou/,
  /^as telas aprovadas não chegaram/,
]

/** Chave de API e orçamento (`MOTIVO_*` do worker): só o dono ajusta. */
const DE_CONFIGURACAO: readonly RegExp[] = [
  /orçamento da chave esgotado/,
  /conta da chave de API sem orçamento/,
  /chave de API exige agente isolado/,
  /tarefa da chave de API sem a chave/,
  /pacote com a chave de API/,
  /chave de API em conta que não é de API/,
  /a chave de API só vale para o Claude/,
  /orçamento só vale para a chave do Claude/,
]

const DE_CONFLITO = /conflito|conflict/i

export function classificarFalha(
  r: { tipo?: unknown; motivo?: unknown } | null | undefined,
): CategoriaDaFalha {
  if (typeof r !== 'object' || r === null) return 'codigo'
  if (r.tipo === 'erro_de_configuracao') return 'configuracao'
  if (r.tipo !== 'falha_tecnica' || typeof r.motivo !== 'string') return 'codigo'
  const motivo = r.motivo
  if (DE_CONFIGURACAO.some((p) => p.test(motivo))) return 'configuracao'
  if (DE_CONFLITO.test(motivo)) return 'codigo'
  if (DE_AMBIENTE.some((p) => p.test(motivo))) return 'ambiente'
  return 'codigo'
}

export const ehFalhaDeAmbiente = (r: { tipo?: unknown; motivo?: unknown } | null | undefined) =>
  classificarFalha(r) === 'ambiente'

/** Turno `testar` encerrado: só a falha que não é de ambiente gasta uma das tentativas do teste. */
export function contaParaOTetoDoTeste(t: { falhou: boolean; resultado: unknown }): boolean {
  return t.falhou && !ehFalhaDeAmbiente(t.resultado as { tipo?: unknown } | null)
}

/** Falhas de ambiente seguidas numa máquina antes de ela aparecer com problema na tela da Fábrica. */
export const FALHAS_PARA_O_PROBLEMA_DA_MAQUINA = 4

/**
 * As últimas execuções encerradas da máquina (mais nova primeiro): todas de ambiente → o motivo da mais nova.
 */
export function problemaDaMaquina(resultados: unknown[]): string | null {
  const ultimas = resultados.slice(0, FALHAS_PARA_O_PROBLEMA_DA_MAQUINA)
  if (ultimas.length < FALHAS_PARA_O_PROBLEMA_DA_MAQUINA) return null
  if (!ultimas.every((r) => ehFalhaDeAmbiente(r as { tipo?: unknown } | null))) return null
  return String((ultimas[0] as { motivo: string }).motivo).slice(0, 120)
}
