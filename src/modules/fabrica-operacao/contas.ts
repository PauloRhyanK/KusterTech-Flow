/**
 * Contas de execução (P3): leitura do cabeçalho `X-Fabrica-Contas` do worker e do modelo escolhido pelo
 * dono numa demanda (`executor:modelo`). Regras puras, sem banco.
 */
import type { ContaLigada, Escolha } from './roteamento'

/** Mesmo formato do usuário Unix aceito pelo auxiliar do agente na oficina. */
const CHAVE = /^[a-z][a-z0-9-]{0,31}$/
const MODELO_ESCOLHIDO = /^(claude|codex|agy):([A-Za-z0-9._-]{1,64})$/

/** Contas que o worker diz ter com login conferido. Sem cabeçalho: nenhuma (quem chama decide o padrão). */
export function lerContasDeclaradas(cabecalho: string | null): Set<string> {
  const contas = new Set<string>()
  for (const parte of (cabecalho ?? '').split(',')) {
    const chave = parte.trim()
    if (CHAVE.test(chave)) contas.add(chave)
  }
  return contas
}

/**
 * `'codex:gpt-6.2-astra'` → a primeira conta ligada (pela ordem) daquele executor que tem o modelo.
 * Formato inválido, executor sem conta ligada ou modelo fora da lista → null.
 */
export function lerModeloEscolhido(valor: string, contas: readonly ContaLigada[]): Escolha | null {
  const m = MODELO_ESCOLHIDO.exec(valor)
  if (!m) return null
  const executor = m[1]!
  const modelo = m[2]!
  const conta = [...contas]
    .sort((a, b) => a.ordem - b.ordem)
    .find((c) => c.executor === executor && c.modelos.includes(modelo))
  return conta ? { executor: conta.executor, conta: conta.chave, modelo } : null
}
