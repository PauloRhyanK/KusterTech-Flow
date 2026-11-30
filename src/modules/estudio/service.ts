/**
 * Escritas do Estúdio. Toda escrita exige `configuracoes.gerenciar` e revalida o estado dentro da transação.
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import {
  ehOrigem,
  escopoPadrao,
  type ModoDaFerramenta,
  type NomeDaFerramenta,
  type Origem,
} from './model'

export const MAX_TITULO = 120
export const MAX_TEXTO_DA_MENSAGEM = 20_000

/** Padrão até o catálogo de ferramentas (Task 7). */
const FERRAMENTAS_PADRAO: Partial<Record<NomeDaFerramenta, ModoDaFerramenta>> = {
  conhecimento: 'auto',
  demandas_parecidas: 'auto',
}

const DIA_E_MES = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
})

/** Primeira linha do texto, até 120; sem texto, "Ideia de dd/mm". */
export function tituloDaIdeia(texto: string, agora: Date): string {
  const primeira = texto.trim().split('\n')[0]!.trim()
  if (primeira === '') return `Ideia de ${DIA_E_MES.format(agora)}`
  return primeira.length > MAX_TITULO ? `${primeira.slice(0, MAX_TITULO - 1)}…` : primeira
}

async function conferirEscopo(e: {
  clienteId: string | null
  projetoId: string | null
}): Promise<void> {
  if (e.clienteId !== null) {
    const c = await db.cliente.findUnique({ where: { id: e.clienteId }, select: { id: true } })
    if (!c) throw new ErroDeDominio('Cliente não encontrado.')
  }
  if (e.projetoId !== null) {
    const p = await db.projeto.findUnique({
      where: { id: e.projetoId },
      select: { clientes: { select: { clienteId: true } } },
    })
    if (!p) throw new ErroDeDominio('Projeto não encontrado.')
    if (e.clienteId !== null && !p.clientes.some((c) => c.clienteId === e.clienteId)) {
      throw new ErroDeDominio('O projeto não é desse cliente.')
    }
  }
}

export async function criarIdeia(
  s: Sujeito,
  e: { origem: Origem; texto: string; clienteId?: string | null; projetoId?: string | null },
  agora: Date = new Date(),
): Promise<{ ideiaId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  if (!ehOrigem(e.origem)) throw new ErroDeDominio('Escolha como a ideia começa.')
  const texto = e.texto.trim()
  // o áudio entra com a Task 15; até lá, a ideia começa por texto
  if (texto === '') throw new ErroDeDominio('Conte a ideia ou grave um áudio.')
  if (texto.length > MAX_TEXTO_DA_MENSAGEM) {
    throw new ErroDeDominio('O texto passou do limite; anexe como documento.')
  }
  const escopo = { clienteId: e.clienteId ?? null, projetoId: e.projetoId ?? null }
  await conferirEscopo(escopo)

  const ideia = await db.$transaction(async (tx) => {
    const criada = await tx.ideia.create({
      data: {
        titulo: tituloDaIdeia(texto, agora),
        origem: e.origem,
        clienteId: escopo.clienteId,
        projetoId: escopo.projetoId,
        escopo: { ...escopoPadrao(escopo) },
        ferramentas: FERRAMENTAS_PADRAO,
        criadaPorId: s.usuarioId,
        criadaEm: agora,
        atualizadaEm: agora,
      },
      select: { id: true },
    })
    await tx.mensagemDaIdeia.create({
      data: {
        ideiaId: criada.id,
        autor: 'dono',
        texto,
        usuarioId: s.usuarioId,
        criadaEm: agora,
      },
    })
    return criada
  })
  return { ideiaId: ideia.id }
}

export async function arquivarIdeia(s: Sujeito, ideiaId: string): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  await db.$transaction(async (tx) => {
    const ideia = await tx.ideia.findUnique({ where: { id: ideiaId }, select: { estado: true } })
    if (!ideia) throw new ErroDeDominio('Ideia não encontrada.')
    if (ideia.estado === 'arquivada') return
    await tx.ideia.update({ where: { id: ideiaId }, data: { estado: 'arquivada' } })
  })
}
