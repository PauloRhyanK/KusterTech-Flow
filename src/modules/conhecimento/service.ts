/**
 * Catálogo de conhecimento (M4d): busca para o planejador com o escopo da demanda (a única porta que os
 * turnos usam), conferência do reaproveitamento citado no plano, importação pelo script e a proposta de
 * aprendizado criada na entrega.
 */
import { Prisma } from '@prisma/client'
import { guardarVersao } from './versoes'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { normalizarNome } from '@/modules/clientes/model'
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

/** O planejador lê o que foi confirmado ou marcado como hipótese; proposta (texto da IA) só depois da curadoria. */
const SITUACOES_UTEIS = ['confirmado', 'hipotese'] as const

/** Situação útil e dentro da validade: o que o planejador pode ler e citar. */
const ondeUtil = (agora: Date): Prisma.ItemDeConhecimentoWhereInput => ({
  situacao: { in: [...SITUACOES_UTEIS] },
  OR: [{ validoAte: null }, { validoAte: { gt: agora } }],
})
const LIMITE_PADRAO = 10

async function escopoDaDemanda(c: Cliente, demandaId: string): Promise<EscopoDaDemanda | null> {
  const d = await c.demanda.findUnique({
    where: { id: demandaId },
    select: { projetoId: true, projeto: { select: { clientes: { select: { clienteId: true } } } } },
  })
  if (!d) return null
  return { projetoId: d.projetoId, clientes: d.projeto.clientes.map((x) => x.clienteId) }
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
  const clientes = escopo.clientes.length > 0 ? escopo.clientes : ['']
  const linhas = await itensNoEscopo(
    c,
    Prisma.sql`(i."clienteId" IS NULL OR i."clienteId" IN (${Prisma.join(clientes)}))
      AND (i."projetoId" IS NULL OR i."projetoId" = ${escopo.projetoId})`,
    termos,
    agora,
    limite,
  )
  return linhas
    .filter((l) => visivelPara(l, escopo))
    .map((l) => ({
      id: l.id,
      camada: l.camada,
      titulo: l.titulo,
      resumo: l.resumo,
      origemUrl: l.origemUrl,
      versao: l.versao,
      situacao: l.situacao,
    }))
}

export type LinhaDoItem = ItemParaOPlanejador & {
  clienteId: string | null
  projetoId: string | null
}

/**
 * Itens úteis (situação útil, não restritos, dentro da validade) que passam no filtro de escopo `onde`
 * (sobre o alias `i`). Com termos, os que mais casam vêm primeiro; itens de projeto desempatam. Quem chama
 * confere de novo item a item com a regra pura do seu escopo.
 */
export async function itensNoEscopo(
  c: Cliente,
  onde: Prisma.Sql,
  termos: string[],
  agora: Date,
  limite: number,
): Promise<LinhaDoItem[]> {
  // busca textual do K1: os que casam com os termos primeiro; o projeto desempata
  const ordem =
    termos.length > 0
      ? Prisma.sql`(i.busca @@ ${consultaDosTermos(termos)}) DESC, ts_rank(i.busca, ${consultaDosTermos(termos)}) DESC,`
      : Prisma.empty
  return c.$queryRaw<LinhaDoItem[]>`
    SELECT i.id, i.camada, i.titulo, i.resumo, i."origemUrl", i.versao, i.situacao, i."clienteId", i."projetoId"
    FROM "ItemDeConhecimento" i
    WHERE i.situacao IN (${Prisma.join([...SITUACOES_UTEIS])})
      AND i.sensibilidade <> 'restrita'
      AND (i."validoAte" IS NULL OR i."validoAte" > ${agora})
      AND ${onde}
    ORDER BY ${ordem} (i."projetoId" IS NOT NULL) DESC, i.situacao ASC, i."atualizadoEm" DESC
    LIMIT ${limite}`
}

/** "a or b or c" na busca do Postgres, normalizada como o índice. */
const consultaDosTermos = (termos: string[]) =>
  Prisma.sql`websearch_to_tsquery('portuguese', conhecimento_normalizar(${termos.join(' or ')}))`

export interface TrechoParaOPlanejador {
  fonte: string
  revisao: number
  pagina: number | null
  inicioSeg: number | null
  trecho: string
}

export type LinhaDoTrecho = TrechoParaOPlanejador & {
  fonteId: string
  clienteId: string | null
  projetoId: string | null
  ideiaId: string | null
}

/**
 * Trechos de fontes não removidas e não restritas que passam no filtro de escopo `onde` (sobre o alias
 * `fo`), os que mais casam com os termos. Fonte de ideia só volta para a própria ideia (`ideiaId`); sem
 * ideia, nunca (E4c). Sem termos, nada.
 */
export async function trechosNoEscopo(
  c: Cliente,
  onde: Prisma.Sql,
  termos: string[],
  limite: number,
  /** A ideia que consulta: só ela vê as próprias fontes; sem ideia, fonte de ideia nunca volta. */
  ideiaId: string | null = null,
): Promise<LinhaDoTrecho[]> {
  if (termos.length === 0) return []
  const q = consultaDosTermos(termos)
  return c.$queryRaw<LinhaDoTrecho[]>`
    SELECT fo.id AS "fonteId", fo.titulo AS fonte, r.numero AS revisao, fr.pagina, fr."inicioSeg",
      fo."clienteId", fo."projetoId", fo."ideiaId",
      ts_headline('portuguese', fr.texto, ${q}, 'MaxWords=40, MinWords=15, MaxFragments=1') AS trecho
    FROM "Fragmento" fr
    JOIN "RevisaoDaFonte" r ON r.id = fr."revisaoId"
    JOIN "FonteDeConhecimento" fo ON fo.id = r."fonteId"
    WHERE fr.busca @@ ${q}
      AND fo.estado <> 'removida'
      AND fo.classificacao <> 'restrita'
      AND (fo."ideiaId" IS NULL OR fo."ideiaId" = ${ideiaId ?? ''})
      AND ${onde}
    ORDER BY ts_rank(fr.busca, ${q}) DESC
    LIMIT ${limite}`
}

/**
 * Trechos das fontes que o planejador desta demanda pode ler (escopo da demanda, fonte não removida e não
 * restrita), os que mais casam com os termos. Sem termos, nada.
 */
export async function trechosParaDemanda(
  c: Cliente,
  demandaId: string,
  termos: string[],
  limite = 5,
): Promise<TrechoParaOPlanejador[]> {
  const escopo = await escopoDaDemanda(c, demandaId)
  if (escopo === null || termos.length === 0) return []
  const clientes = escopo.clientes.length > 0 ? escopo.clientes : ['']
  const linhas = await trechosNoEscopo(
    c,
    Prisma.sql`(fo."clienteId" IS NULL OR fo."clienteId" IN (${Prisma.join(clientes)}))
      AND (fo."projetoId" IS NULL OR fo."projetoId" = ${escopo.projetoId})`,
    termos,
    limite,
  )
  return linhas
    .filter((l) => visivelPara(l, escopo))
    .map((l) => ({
      fonte: l.fonte,
      revisao: l.revisao,
      pagina: l.pagina,
      inicioSeg: l.inicioSeg,
      trecho: l.trecho,
    }))
}

/**
 * Versão de cada item citado que a demanda pode ver (os demais ficam de fora do mapa), e se ele ainda é
 * útil (situação e validade, as mesmas regras da busca do planejador).
 */
export async function itensVisiveis(
  c: Cliente,
  demandaId: string,
  ids: string[],
  agora: Date,
): Promise<Map<string, { versao: string; util: boolean }>> {
  const escopo = await escopoDaDemanda(c, demandaId)
  if (escopo === null || ids.length === 0) return new Map()
  const validos = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id))
  const [linhas, uteis] = await Promise.all([
    c.itemDeConhecimento.findMany({
      where: { id: { in: validos } },
      select: { id: true, versao: true, clienteId: true, projetoId: true },
    }),
    c.itemDeConhecimento.findMany({
      where: { AND: [{ id: { in: validos } }, ondeUtil(agora)] },
      select: { id: true },
    }),
  ])
  const ehUtil = new Set(uteis.map((u) => u.id))
  return new Map(
    linhas
      .filter((l) => visivelPara(l, escopo))
      .map((l) => [l.id, { versao: l.versao, util: ehUtil.has(l.id) }]),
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
    // pelo nome normalizado (único); arquivados não recebem conhecimento novo
    const cliente = it.cliente
      ? await db.cliente.findFirst({
          where: { nomeNormalizado: normalizarNome(it.cliente), arquivadoEm: null },
          select: { id: true },
        })
      : null
    const projeto = it.projeto
      ? await db.projeto.findFirst({
          where: { nomeNormalizado: normalizarNome(it.projeto), arquivadoEm: null },
          select: { id: true },
        })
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
      ...(it.tipo ? { tipo: it.tipo } : {}),
    }
    const resultado = await db.$transaction(async (tx) => {
      const chave = JSON.stringify(['conhecimento', it.chave, escopo.clienteId, escopo.projetoId])
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chave}))`
      const existente = await tx.itemDeConhecimento.findFirst({
        where: { chave: it.chave, ...escopo },
        select: {
          id: true,
          camada: true,
          titulo: true,
          resumo: true,
          origemUrl: true,
          versao: true,
          situacao: true,
          validoAte: true,
          tipo: true,
        },
      })
      if (existente) {
        const mudou =
          existente.camada !== dados.camada ||
          existente.titulo !== dados.titulo ||
          existente.resumo !== dados.resumo ||
          existente.origemUrl !== dados.origemUrl ||
          existente.versao !== dados.versao ||
          existente.situacao !== dados.situacao ||
          (dados.tipo !== undefined && existente.tipo !== dados.tipo) ||
          (existente.validoAte?.getTime() ?? null) !== (dados.validoAte?.getTime() ?? null)
        if (!mudou) return null
        await guardarVersao(tx, existente.id, { autorId: sujeito.usuarioId, motivo: 'importação' })
        await tx.itemDeConhecimento.update({ where: { id: existente.id }, data: dados })
        return 'atualizado'
      }
      await tx.itemDeConhecimento.create({ data: { chave: it.chave, ...escopo, ...dados } })
      return 'criado'
    })
    if (resultado === 'criado') criados++
    if (resultado === 'atualizado') atualizados++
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
