/**
 * Quem lê o quê no conhecimento (K1). Global: admin ou papel com leitura sem cliente. Restrito: só a
 * empresa, os clientes do papel e os projetos desses clientes; projeto sem cliente (o próprio Flow) fica
 * de fora. A regra vale no SQL (`ondeOLeitorPode`) e de novo item a item (`podeLer`).
 */
import { PERMISSOES, type Acao, type Sujeito } from '@/lib/auth/autorizar'

export type EscopoDoLeitor =
  { global: true } | { global: false; clientes: string[]; projetos: string[] }

/** `acao`: a permissão de leitura que conta (o Estúdio usa `desenvolvimento.ler`). */
export function escopoDoSujeito(
  s: Sujeito,
  clientesDosProjetos: ReadonlyMap<string, readonly string[]>,
  acao: Acao = 'conhecimento.ler',
): EscopoDoLeitor {
  const comLeitura = s.papeis.filter(
    (p) => p.papel === 'ADMIN' || PERMISSOES[p.papel].includes(acao),
  )
  if (comLeitura.some((p) => p.papel === 'ADMIN' || p.clienteId === null)) return { global: true }
  const clientes = [...new Set(comLeitura.map((p) => p.clienteId!))]
  const projetos = [...clientesDosProjetos]
    .filter(([, cs]) => cs.some((c) => clientes.includes(c)))
    .map(([id]) => id)
  return { global: false, clientes, projetos }
}

export function podeLer(
  item: { clienteId: string | null; projetoId: string | null },
  e: EscopoDoLeitor,
): boolean {
  if (e.global) return true
  if (e.clientes.length === 0) return false
  if (item.projetoId !== null && !e.projetos.includes(item.projetoId)) return false
  if (item.clienteId !== null && !e.clientes.includes(item.clienteId)) return false
  return true
}
