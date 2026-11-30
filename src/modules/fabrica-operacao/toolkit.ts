/**
 * Toolkit por perfil (M4e): o worker manda, em cada pedido de tarefa, os perfis com ferramenta obrigatória
 * faltando (`X-Fabrica-Toolkit`). O Flow não oferece a ele tarefa desses perfis e mostra o que falta na
 * Operação. Worker antigo (sem o cabeçalho) segue como antes.
 */

/** Todos os perfis bloqueados (manifesto ilegível ou cabeçalho fora do formato). */
export const TODOS = '*'

export type Faltando = Readonly<Record<string, readonly string[]>>

const ITEM = /^([a-z]{1,20}):([a-z0-9-]{1,40}(?:\+[a-z0-9-]{1,40}){0,19})$/

/** `null`: worker não conferiu (antigo). `{}`: tudo instalado. */
export function lerToolkit(cabecalho: string | null): Faltando | null {
  if (cabecalho === null) return null
  const v = cabecalho.trim()
  if (v === 'ok') return {}
  if (v === '' || v.length > 500) return { [TODOS]: ['cabeçalho inválido'] }
  if (v === 'manifesto:ilegivel') return { [TODOS]: ['manifesto ilegível'] }
  const faltando: Record<string, string[]> = {}
  for (const parte of v.split(',')) {
    const casa = ITEM.exec(parte)
    if (!casa) return { [TODOS]: ['cabeçalho inválido'] }
    faltando[casa[1]!] = casa[2]!.split('+')
  }
  return faltando
}

/** O que ficou guardado no worker (JSON do banco), validado de novo antes de mostrar. */
export function lerToolkitGuardado(v: unknown): Faltando | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const saida: Record<string, string[]> = {}
  for (const [perfil, fs] of Object.entries(v)) {
    if (Array.isArray(fs)) saida[perfil] = fs.filter((f): f is string => typeof f === 'string')
  }
  return saida
}

/** O perfil está sem ferramenta neste worker? */
export function bloqueia(faltando: Faltando | null, perfil: string): boolean {
  if (faltando === null) return false
  return Object.hasOwn(faltando, TODOS) || Object.hasOwn(faltando, perfil)
}

/** Perfis do manifesto (`fabrica/toolkit/manifesto.json`). */
const PERFIS = new Set([
  'planejador',
  'critico',
  'engenheiro',
  'revisor',
  'verificador',
  'parceiro',
])

/**
 * O perfil que executa uma etapa: o `papel` do plano é texto livre (`backend`, `frontend`…); só vale quando
 * é um perfil do manifesto, senão é o engenheiro (quem roda o agente na cópia isolada).
 */
export function perfilDaEtapa(papel: string): string {
  return PERFIS.has(papel) ? papel : 'engenheiro'
}

/** Texto curto para a Operação: `engenheiro: claude · verificador: docker`. */
export function resumoDoToolkit(faltando: Faltando | null): string | null {
  if (faltando === null) return null
  if (Object.hasOwn(faltando, TODOS))
    return `nenhum perfil liberado (${faltando[TODOS]!.join(', ')})`
  const partes = Object.entries(faltando).map(([perfil, fs]) => `${perfil}: ${fs.join(', ')}`)
  return partes.length > 0 ? partes.join(' · ') : null
}
