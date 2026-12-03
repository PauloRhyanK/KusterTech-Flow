import { MODELOS } from './contas'

const FORMATO_DA_CHAVE = /^sk-ant-[A-Za-z0-9_-]{20,}$/

/** A chave sem espaços nas pontas, ou null se não casar com o formato da Anthropic. */
export function normalizarChaveDaApi(bruta: string): string | null {
  const chave = bruta.trim()
  return FORMATO_DA_CHAVE.test(chave) ? chave : null
}

/** Os 4 últimos caracteres, o único pedaço da chave que a tela pode mostrar. */
export function finalDaChave(chave: string): string {
  return chave.slice(-4)
}

/** Contexto da cifra: amarra o texto cifrado à conta. */
export function contextoDaChave(conta: string): string {
  return `conta-de-execucao:${conta}`
}

/** Chaves de `MODELOS` do executor, na ordem do catálogo. */
export function modelosDoExecutor(executor: string): string[] {
  return Object.entries(MODELOS)
    .filter(([, m]) => m.executor === executor)
    .map(([chave]) => chave)
}

export interface EdicaoDaConta {
  rotulo: string
  modelos: string[]
  modeloPadrao: string
}

export function validarEdicao(
  executor: string,
  entrada: EdicaoDaConta,
): { ok: true; valor: EdicaoDaConta } | { ok: false; erro: string } {
  const rotulo = entrada.rotulo.trim()
  if (rotulo.length < 1 || rotulo.length > 40) {
    return { ok: false, erro: 'O nome precisa ter de 1 a 40 caracteres.' }
  }
  if (entrada.modelos.length === 0) return { ok: false, erro: 'Escolha pelo menos um modelo.' }
  const catalogo = modelosDoExecutor(executor)
  if (entrada.modelos.some((m) => !catalogo.includes(m))) {
    return { ok: false, erro: 'Modelo fora do catálogo deste executor.' }
  }
  if (new Set(entrada.modelos).size !== entrada.modelos.length) {
    return { ok: false, erro: 'Modelo repetido.' }
  }
  if (!entrada.modelos.includes(entrada.modeloPadrao)) {
    return { ok: false, erro: 'O modelo padrão precisa estar entre os liberados.' }
  }
  return {
    ok: true,
    valor: { rotulo, modelos: [...entrada.modelos], modeloPadrao: entrada.modeloPadrao },
  }
}
