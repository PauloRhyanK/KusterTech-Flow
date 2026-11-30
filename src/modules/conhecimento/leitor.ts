/** Escopo de leitura do conhecimento para um sujeito, com os clientes de cada projeto lidos do banco. */
import type { Acao, Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { escopoDoSujeito, type EscopoDoLeitor } from './escopo'

export async function escopoDoLeitor(
  s: Sujeito,
  acao: Acao = 'conhecimento.ler',
): Promise<EscopoDoLeitor> {
  const vinculos = await db.projetoCliente.findMany({
    select: { projetoId: true, clienteId: true },
  })
  const porProjeto = new Map<string, string[]>()
  for (const v of vinculos)
    porProjeto.set(v.projetoId, [...(porProjeto.get(v.projetoId) ?? []), v.clienteId])
  // projeto sem cliente também entra no mapa (para o escopo restrito ficar de fora dele)
  return escopoDoSujeito(s, porProjeto, acao)
}
