/**
 * Catálogo de conhecimento (M4d): busca para o planejador com o escopo da demanda (a única porta que os
 * turnos usam), conferência do reaproveitamento citado no plano, importação pelo script e a proposta de
 * aprendizado criada na entrega.
 */
import { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { itemParaImportarSchema, visivelPara, type EscopoDaDemanda } from './model'

type Cliente = Prisma.TransactionClient | typeof db

export interface ItemParaOPlanejador {
  id: string
  camada: string
  titulo: string
  resumo: string
  origemUrl: string | null
  versao: string
  situacao: string
}

const SITUACOES_UTEIS = ['confirmado', 'proposta', 'hipotese'] as const
const LIMITE_PADRAO = 10

async function escopoDaDemanda(c: Cliente, demandaId: string): Promise<EscopoDaDemanda | null> {
  const d = await c.demanda.findUnique({
    where: { id: demandaId },
    select: { projetoId: true, projeto: { select: { clientes: { select: { clienteId: true } } } } },
  })
  if (!d) return null
  return { projetoId: d.projetoId, clientes: d.projeto.clientes.map((x) => x.clienteId) }
}

/** Filtro do banco equivalente a `visivelPara` (que ainda é conferido item a item depois). */
function ondeVisivel(e: EscopoDaDemanda): Prisma.ItemDeConhecimentoWhereInput {
  const clienteOk: Prisma.ItemDeConhecimentoWhereInput = {
    OR: [{ clienteId: null }, { clienteId: { in: e.clientes } }],
  }
  const projetoOk: Prisma.ItemDeConhecimentoWhereInput = {
    OR: [{ projetoId: null }, { projetoId: e.projetoId }],
  }
  return { AND: [clienteOk, projetoOk] }
}

/**
 * Itens que o planejador desta demanda pode ler: escopo da demanda, situação útil e dentro da validade.
 * Com termos, os que mais casam vêm primeiro; o projeto da demanda desempata.
 */
export async function buscarParaDemanda(
  c: Cliente,
  demandaId: string,
  termos: string[],
  agora: Date,
  limite = LIMITE_PADRAO,
): Promise<ItemParaOPlanejador[]> {
  const escopo = await escopoDaDemanda(c, demandaId)
  if (escopo === null) return []
  const linhas = await c.itemDeConhecimento.findMany({
    where: {
      AND: [
        ondeVisivel(escopo),
        { situacao: { in: [...SITUACOES_UTEIS] } },
        { OR: [{ validoAte: null }, { validoAte: { gt: agora } }] },
      ],
    },
    orderBy: { atualizadoEm: 'desc' },
    take: 200,
    select: {
      id: true,
      camada: true,
      titulo: true,
      resumo: true,
      origemUrl: true,
      versao: true,
      situacao: true,
      clienteId: true,
      projetoId: true,
    },
  })
  const pontos = (l: (typeof linhas)[number]) => {
    const alvo = `${l.titulo} ${l.resumo}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    return (
      termos.filter((t) => alvo.includes(t)).length * 2 + (l.projetoId === escopo.projetoId ? 1 : 0)
    )
  }
  return linhas
    .filter((l) => visivelPara(l, escopo))
    .map((l) => ({ l, p: pontos(l) }))
    .sort((a, b) => b.p - a.p)
    .slice(0, limite)
    .map(({ l }) => ({
      id: l.id,
      camada: l.camada,
      titulo: l.titulo,
      resumo: l.resumo,
      origemUrl: l.origemUrl,
      versao: l.versao,
      situacao: l.situacao,
    }))
}

/** Versão de cada item citado que a demanda pode usar (os demais ficam de fora do mapa). */
export async function itensVisiveis(
  c: Cliente,
  demandaId: string,
  ids: string[],
): Promise<Map<string, { versao: string }>> {
  const escopo = await escopoDaDemanda(c, demandaId)
  if (escopo === null || ids.length === 0) return new Map()
  const linhas = await c.itemDeConhecimento.findMany({
    where: { id: { in: ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id)) } },
    select: { id: true, versao: true, clienteId: true, projetoId: true },
  })
  return new Map(
    linhas.filter((l) => visivelPara(l, escopo)).map((l) => [l.id, { versao: l.versao }]),
  )
}

/** Importa (ou atualiza pela chave e escopo) itens do catálogo. Cliente e projeto vêm pelo nome. */
export async function importarConhecimento(
  sujeito: Sujeito,
  entrada: unknown[],
): Promise<{ criados: number; atualizados: number }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  let criados = 0
  let atualizados = 0
  for (const [i, bruto] of entrada.entries()) {
    const lido = itemParaImportarSchema.safeParse(bruto)
    if (!lido.success)
      throw new ErroDeDominio(`Item ${i + 1} inválido: ${lido.error.issues[0]?.message}`)
    const it = lido.data
    const cliente = it.cliente
      ? await db.cliente.findFirst({ where: { nome: it.cliente }, select: { id: true } })
      : null
    const projeto = it.projeto
      ? await db.projeto.findFirst({ where: { nome: it.projeto }, select: { id: true } })
      : null
    if (it.cliente && !cliente) throw new ErroDeDominio(`Cliente não encontrado: ${it.cliente}.`)
    if (it.projeto && !projeto) throw new ErroDeDominio(`Projeto não encontrado: ${it.projeto}.`)
    const escopo = { clienteId: cliente?.id ?? null, projetoId: projeto?.id ?? null }
    const dados = {
      camada: it.camada,
      titulo: it.titulo,
      resumo: it.resumo,
      origemUrl: it.origemUrl,
      versao: it.versao,
      situacao: it.situacao,
      validoAte: it.validoAte ? new Date(it.validoAte) : null,
      responsavelId: sujeito.usuarioId,
    }
    const existente = await db.itemDeConhecimento.findFirst({
      where: { chave: it.chave, ...escopo },
      select: { id: true },
    })
    if (existente) {
      await db.itemDeConhecimento.update({ where: { id: existente.id }, data: dados })
      atualizados++
    } else {
      await db.itemDeConhecimento.create({ data: { chave: it.chave, ...escopo, ...dados } })
      criados++
    }
  }
  return { criados, atualizados }
}

/** Curadoria: a proposta (ou hipótese) vira conhecimento confirmado, ou fica marcada desatualizada. */
export async function marcarConhecimento(
  sujeito: Sujeito,
  id: string,
  situacao: 'confirmado' | 'desatualizado',
): Promise<void> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const { count } = await db.itemDeConhecimento.updateMany({
    where: { id },
    data: { situacao, responsavelId: sujeito.usuarioId },
  })
  if (count === 0) throw new ErroDeDominio('Item do catálogo não encontrado.')
}

/**
 * Na entrega, o que mudou vira uma proposta de conhecimento do projeto (uma por demanda). Só vira regra
 * depois da curadoria (`marcarConhecimento`).
 */
export async function proporAprendizadoDaEntrega(
  c: Cliente,
  e: {
    demandaId: string
    projetoId: string
    titulo: string
    resumo: string
    versao: string
    origemUrl: string | null
  },
): Promise<void> {
  await c.itemDeConhecimento.createMany({
    data: [
      {
        chave: `entrega-${e.demandaId.slice(0, 8)}`,
        camada: 'projeto',
        projetoId: e.projetoId,
        titulo: `Entregue: ${e.titulo}`.slice(0, 200),
        resumo: e.resumo.slice(0, 2000),
        origemUrl: e.origemUrl,
        versao: e.versao,
        situacao: 'proposta',
        demandaId: e.demandaId,
      },
    ],
    skipDuplicates: true,
  })
}
