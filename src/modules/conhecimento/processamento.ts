/**
 * Processamento das fontes (K2): a fila que o worker da Fábrica atende, uma tarefa por vez.
 * `transcrever` (áudio/vídeo → fragmentos com início e fim em segundos) e `extrair` (fragmentos → itens
 * `proposta` com o trecho que os comprova). Cada pega conta uma tentativa; o resultado precisa trazer a da
 * pega atual (reenvio é `repetido`, pega vencida é `obsoleto`). Reprocessar não duplica (AC21): a proposta tem
 * chave estável por fonte, tipo e título; item já curado não é tocado; proposta que não volta sai.
 */
import type { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { moduloAtivo } from '@/lib/modulos'
import { caminhoDoArquivo } from '@/modules/demandas/arquivos'
import {
  chaveDaProposta,
  DURACAO_DO_CURTO_S,
  PREFIXO_DA_PROPOSTA,
  TAMANHO_DO_CURTO,
  type ResultadoDoWorker,
  type TipoDaTarefa,
  type TipoDoPedido,
} from './extracao'
import { exigirNoEscopo } from './fontes'
import { guardarVersao } from './versoes'

type Tx = Prisma.TransactionClient

export const PRAZO_DA_TAREFA: Record<TipoDaTarefa, number> = {
  transcrever: 8 * 3_600_000,
  extrair: 30 * 60_000,
}
export const MAX_TENTATIVAS = 3
/** Áudio curto do Estúdio preso (worker caiu): volta à fila logo, a conversa espera por ele. */
export const PRAZO_DO_CURTO = 30 * 60_000

export interface TarefaParaOWorker {
  id: string
  tipo: TipoDaTarefa
  tentativa: number
  fonte: { titulo: string; tipo: string; dataDoDocumento: string | null }
  original?: { mime: string; tamanho: number }
  /** Áudio curto do Estúdio: o worker mede a duração real e falha (com ela) acima de 180 s. */
  curto?: true
  fragmentos?: { ordem: number; inicioSeg: number | null; fimSeg: number | null; texto: string }[]
  /**
   * Extração: decisões e regras já registradas no mesmo escopo (de outras fontes), para o modelo marcar em
   * `contradiz` as que esta reunião contraria (AC22). Só o resumo curto; texto de item é dado, nunca instrução.
   */
  existentes?: ItemExistente[]
}

export interface ItemExistente {
  id: string
  tipo: string
  situacao: string
  titulo: string
  resumo: string
}

/** Quantos itens existentes vão no pacote da extração (os mais recentes). */
export const MAX_EXISTENTES = 40
const SITUACOES_COMPARAVEIS = ['confirmado', 'proposta', 'em_revisao', 'contestado']

/** Decisões e regras do mesmo escopo, de outras fontes: com o que a extração compara (AC22). */
async function existentesDoEscopo(
  tx: Tx | typeof db,
  fonte: { id: string; clienteId: string | null; projetoId: string | null },
): Promise<ItemExistente[]> {
  const itens = await tx.itemDeConhecimento.findMany({
    where: {
      clienteId: fonte.clienteId,
      projetoId: fonte.projetoId,
      tipo: { in: ['decisao', 'regra'] },
      situacao: { in: SITUACOES_COMPARAVEIS },
      NOT: { chave: { startsWith: PREFIXO_DA_PROPOSTA(fonte.id) } },
    },
    orderBy: { atualizadoEm: 'desc' },
    take: MAX_EXISTENTES,
    select: { id: true, tipo: true, situacao: true, titulo: true, resumo: true },
  })
  return itens.map((i) => ({ ...i, resumo: i.resumo.slice(0, 300) }))
}

/**
 * Abre (ou reabre) a tarefa da revisão com mais `MAX_TENTATIVAS` pegas. O contador de tentativas nunca volta:
 * o resultado de uma pega anterior continua obsoleto.
 */
export async function abrirTarefa(tx: Tx, revisaoId: string, tipo: TipoDaTarefa): Promise<void> {
  const atual = await tx.tarefaDeConhecimento.findUnique({
    where: { revisaoId_tipo: { revisaoId, tipo } },
    select: { tentativas: true },
  })
  const aberta = { estado: 'aberta', pegaEm: null, concluidaEm: null, motivo: null }
  if (!atual) {
    await tx.tarefaDeConhecimento.create({ data: { revisaoId, tipo, ...aberta } })
    return
  }
  await tx.tarefaDeConhecimento.update({
    where: { revisaoId_tipo: { revisaoId, tipo } },
    data: { ...aberta, teto: atual.tentativas + MAX_TENTATIVAS },
  })
}

/** Trava a fonte na transação: aplicar um resultado e remover a fonte não se cruzam. */
export async function travarFonte(tx: Tx, fonteId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "FonteDeConhecimento" WHERE "id" = ${fonteId} FOR UPDATE`
}

/**
 * A próxima tarefa dos tipos pedidos. `transcrever_curto` (fora da janela noturna) entrega só a transcrição de
 * áudio de ideia do Estúdio com até 180 s e 3 MiB, com o Estúdio ligado; a tarefa continua `transcrever`.
 */
export async function pegarTarefaDeConhecimento(
  tipos: readonly TipoDoPedido[],
  agora: Date,
): Promise<TarefaParaOWorker | null> {
  const curto = tipos.includes('transcrever_curto') && moduloAtivo('estudio')
  const inteiros = tipos.filter((t): t is TipoDaTarefa => t !== 'transcrever_curto')
  if (inteiros.length === 0 && !curto) return null
  const vencidaT = new Date(agora.getTime() - PRAZO_DA_TAREFA.transcrever)
  const vencidaE = new Date(agora.getTime() - PRAZO_DA_TAREFA.extrair)
  const vencidaC = new Date(agora.getTime() - PRAZO_DO_CURTO)
  const pega = await db.$transaction(async (tx) => {
    for (;;) {
      const [c] = await tx.$queryRaw<{ id: string; tentativas: number; teto: number }[]>`
        SELECT t."id", t."tentativas", t."teto" FROM "TarefaDeConhecimento" t
        JOIN "RevisaoDaFonte" r ON r."id" = t."revisaoId"
        JOIN "FonteDeConhecimento" f ON f."id" = r."fonteId"
        WHERE (t."tipo" = ANY(${inteiros}::text[]) OR (${curto} AND t."tipo" = 'transcrever'
            AND f."ideiaId" IS NOT NULL AND f."duracaoSeg" <= ${DURACAO_DO_CURTO_S}
            AND r."tamanho" <= ${TAMANHO_DO_CURTO}))
          AND f."estado" <> 'removida'
          AND (t."tipo" <> 'transcrever' OR r."caminho" IS NOT NULL)
          AND (t."estado" = 'aberta' OR (t."estado" = 'em_curso' AND (
            (t."tipo" = 'transcrever' AND t."pegaEm" < ${vencidaT}) OR
            (t."tipo" = 'transcrever' AND f."ideiaId" IS NOT NULL
              AND f."duracaoSeg" <= ${DURACAO_DO_CURTO_S} AND t."pegaEm" < ${vencidaC}) OR
            (t."tipo" = 'extrair' AND t."pegaEm" < ${vencidaE}))))
        ORDER BY t."criadaEm" ASC, t."id" ASC
        LIMIT 1
        FOR UPDATE OF t SKIP LOCKED`
      if (!c) return null
      if (c.tentativas >= c.teto) {
        await tx.tarefaDeConhecimento.update({
          where: { id: c.id },
          data: {
            estado: 'falhou',
            concluidaEm: agora,
            motivo: `passou de ${MAX_TENTATIVAS} tentativas`,
          },
        })
        continue
      }
      return tx.tarefaDeConhecimento.update({
        where: { id: c.id },
        data: { estado: 'em_curso', tentativas: { increment: 1 }, pegaEm: agora },
        select: { id: true, tipo: true, tentativas: true, revisaoId: true },
      })
    }
  })
  if (!pega) return null
  const r = await db.revisaoDaFonte.findUniqueOrThrow({
    where: { id: pega.revisaoId },
    select: {
      mime: true,
      tamanho: true,
      fonte: {
        select: {
          id: true,
          clienteId: true,
          projetoId: true,
          titulo: true,
          tipo: true,
          dataDoDocumento: true,
          ideiaId: true,
          duracaoSeg: true,
        },
      },
    },
  })
  const tarefa: TarefaParaOWorker = {
    id: pega.id,
    tipo: pega.tipo as TipoDaTarefa,
    tentativa: pega.tentativas,
    fonte: {
      titulo: r.fonte.titulo,
      tipo: r.fonte.tipo,
      dataDoDocumento: r.fonte.dataDoDocumento?.toISOString().slice(0, 10) ?? null,
    },
  }
  if (tarefa.tipo === 'transcrever') {
    tarefa.original = { mime: r.mime, tamanho: r.tamanho }
    if (
      r.fonte.ideiaId !== null &&
      r.fonte.duracaoSeg !== null &&
      r.fonte.duracaoSeg <= DURACAO_DO_CURTO_S &&
      r.tamanho <= TAMANHO_DO_CURTO
    ) {
      tarefa.curto = true
    }
  } else {
    tarefa.fragmentos = await db.fragmento.findMany({
      where: { revisaoId: pega.revisaoId },
      orderBy: { ordem: 'asc' },
      select: { ordem: true, inicioSeg: true, fimSeg: true, texto: true },
    })
    tarefa.existentes = await existentesDoEscopo(db, r.fonte)
  }
  return tarefa
}

/** O original que o worker baixa: só da transcrição em curso e enquanto ele existe. */
export async function originalDaTarefa(
  id: string,
): Promise<{ caminho: string; mime: string; tamanho: number } | null> {
  const t = await db.tarefaDeConhecimento.findUnique({
    where: { id },
    select: {
      tipo: true,
      estado: true,
      revisao: { select: { id: true, fonteId: true, caminho: true, mime: true, tamanho: true } },
    },
  })
  if (!t || t.tipo !== 'transcrever' || t.estado !== 'em_curso' || t.revisao.caminho === null) {
    return null
  }
  return {
    caminho: caminhoDoArquivo(t.revisao.fonteId, t.revisao.id, 'conhecimento'),
    mime: t.revisao.mime,
    tamanho: t.revisao.tamanho,
  }
}

export type DesfechoDoResultado =
  'aplicado' | 'repetido' | 'obsoleto' | 'nao_encontrada' | 'invalido'

export async function receberResultadoDeConhecimento(
  id: string,
  corpo: ResultadoDoWorker,
  agora: Date,
): Promise<DesfechoDoResultado> {
  return db.$transaction(async (tx) => {
    // ordem das travas igual à do envio e da remoção: fonte, depois tarefa (sem deadlock)
    const alvo = await tx.tarefaDeConhecimento.findUnique({
      where: { id },
      select: { revisao: { select: { fonteId: true } } },
    })
    if (!alvo) return 'nao_encontrada'
    await travarFonte(tx, alvo.revisao.fonteId)
    const t = await tx.tarefaDeConhecimento.findUnique({
      where: { id },
      select: { tipo: true, estado: true, tentativas: true, teto: true, revisaoId: true },
    })
    if (!t) return 'nao_encontrada'
    if (t.tentativas !== corpo.tentativa) return 'obsoleto'
    if (t.estado === 'feita') return 'repetido'
    if (t.estado !== 'em_curso') return 'obsoleto'
    const tipoDoCorpo = 'falha' in corpo ? null : 'fragmentos' in corpo ? 'transcrever' : 'extrair'
    if (tipoDoCorpo !== null && tipoDoCorpo !== t.tipo) return 'invalido'
    const feita = { estado: 'feita', concluidaEm: agora, motivo: null }
    const tomado = await tx.tarefaDeConhecimento.updateMany({
      where: { id, estado: 'em_curso', tentativas: t.tentativas },
      data:
        'falha' in corpo
          ? t.tentativas >= t.teto
            ? { estado: 'falhou', concluidaEm: agora, motivo: corpo.falha }
            : { estado: 'aberta', pegaEm: null, motivo: corpo.falha }
          : feita,
    })
    if (tomado.count === 0) return 'obsoleto'
    // a duração que o worker mediu vale mais que a declarada pelo navegador (só em fonte de ideia)
    if ('falha' in corpo && corpo.duracaoSeg !== undefined) {
      await tx.fonteDeConhecimento.updateMany({
        where: { id: alvo.revisao.fonteId, ideiaId: { not: null } },
        data: { duracaoSeg: corpo.duracaoSeg },
      })
    }
    if ('fragmentos' in corpo) await aplicarTranscricao(tx, t.revisaoId, corpo.fragmentos)
    else if ('itens' in corpo) {
      const n = await aplicarExtracao(tx, t.revisaoId, corpo.itens, agora)
      log.info(
        {
          tarefa: 'conhecimento-extrair',
          itens: n,
          modelo: corpo.modelo,
          custoUsd: corpo.custoUsd,
        },
        'extração recebida',
      )
    }
    return 'aplicado'
  })
}

async function aplicarTranscricao(
  tx: Tx,
  revisaoId: string,
  fragmentos: { ordem: number; inicioSeg: number; fimSeg: number; texto: string }[],
): Promise<void> {
  const r = await tx.revisaoDaFonte.findUniqueOrThrow({
    where: { id: revisaoId },
    select: { fonteId: true, numero: true },
  })
  await travarFonte(tx, r.fonteId)
  const fonte = await tx.fonteDeConhecimento.findUniqueOrThrow({
    where: { id: r.fonteId },
    select: { estado: true, ideiaId: true },
  })
  const ultima = await tx.revisaoDaFonte.findFirst({
    where: { fonteId: r.fonteId },
    orderBy: { numero: 'desc' },
    select: { numero: true },
  })
  // revisão antiga ou fonte removida: a busca não lê; nada a gravar
  if (fonte.estado === 'removida' || ultima?.numero !== r.numero) return
  await tx.fragmento.deleteMany({ where: { revisaoId } })
  await tx.fragmento.createMany({ data: fragmentos.map((f) => ({ revisaoId, ...f })) })
  await tx.fonteDeConhecimento.update({ where: { id: r.fonteId }, data: { estado: 'disponivel' } })
  // fonte de ideia do Estúdio não vira proposta de conhecimento (fica só na ideia)
  if (fonte.ideiaId === null) await abrirTarefa(tx, revisaoId, 'extrair')
}

type ItemExtraido = Extract<ResultadoDoWorker, { itens: unknown }>['itens'][number]

async function aplicarExtracao(
  tx: Tx,
  revisaoId: string,
  itens: ItemExtraido[],
  agora: Date,
): Promise<number> {
  const { fonteId } = await tx.revisaoDaFonte.findUniqueOrThrow({
    where: { id: revisaoId },
    select: { fonteId: true },
  })
  await travarFonte(tx, fonteId)
  const r = await tx.revisaoDaFonte.findUniqueOrThrow({
    where: { id: revisaoId },
    select: {
      fonte: {
        select: {
          id: true,
          clienteId: true,
          projetoId: true,
          classificacao: true,
          estado: true,
          ideiaId: true,
        },
      },
      fragmentos: { select: { id: true, ordem: true } },
    },
  })
  const fonte = r.fonte
  if (fonte.estado === 'removida' || fonte.ideiaId !== null) return 0
  const porOrdem = new Map(r.fragmentos.map((f) => [f.ordem, f.id]))
  const escopo = { clienteId: fonte.clienteId, projetoId: fonte.projetoId }
  const existentes = await tx.itemDeConhecimento.findMany({
    where: { ...escopo, chave: { startsWith: PREFIXO_DA_PROPOSTA(fonte.id) } },
    select: { id: true, chave: true, situacao: true },
  })
  const porChave = new Map(existentes.map((i) => [i.chave, i]))
  // só vale contrariar o que o pacote podia mostrar (mesmo escopo, outra fonte): o resto é ignorado
  const comparaveis = new Set((await existentesDoEscopo(tx, fonte)).map((i) => i.id))
  const vistas = new Set<string>()
  for (const item of itens) {
    const chave = chaveDaProposta(fonte.id, item.tipo, item.titulo)
    const fragmentos = [...new Set(item.fragmentos)]
      .map((o) => porOrdem.get(o))
      .filter((f): f is string => f !== undefined)
    if (vistas.has(chave) || fragmentos.length === 0) continue
    vistas.add(chave)
    const evidencias = fragmentos.map((fragmentoId) => ({ revisaoId, fragmentoId }))
    const atual = porChave.get(chave)
    if (atual && atual.situacao !== 'proposta') continue // curado: a curadoria manda
    const contradiz = [...new Set(item.contradiz ?? [])].filter((id) => comparaveis.has(id))
    if (atual) {
      await guardarVersao(tx, atual.id, { autorId: null, motivo: 'fonte reprocessada' })
      await tx.evidenciaDoItem.deleteMany({ where: { itemId: atual.id } })
      await tx.relacaoDeConhecimento.deleteMany({
        where: { origemId: atual.id, tipo: 'contradiz', estado: 'proposta' },
      })
      await proporConflitos(tx, atual.id, contradiz, fonte.id)
      await tx.itemDeConhecimento.update({
        where: { id: atual.id },
        data: {
          titulo: item.titulo,
          resumo: item.resumo,
          dimensao: item.dimensao,
          versao: agora.toISOString().slice(0, 10),
          evidencias: { create: evidencias },
        },
      })
      continue
    }
    const novo = await tx.itemDeConhecimento.create({
      select: { id: true },
      data: {
        chave,
        camada: escopo.projetoId ? 'projeto' : escopo.clienteId ? 'biblioteca' : 'empresa',
        ...escopo,
        titulo: item.titulo,
        resumo: item.resumo,
        tipo: item.tipo,
        dimensao: item.dimensao,
        sensibilidade: fonte.classificacao,
        versao: agora.toISOString().slice(0, 10),
        situacao: 'proposta',
        evidencias: { create: evidencias },
      },
    })
    await proporConflitos(tx, novo.id, contradiz, fonte.id)
  }
  // proposta antiga desta fonte que não voltou: sai (ninguém curou)
  const saem = existentes.filter((i) => i.situacao === 'proposta' && !vistas.has(i.chave))
  if (saem.length > 0)
    await tx.itemDeConhecimento.deleteMany({ where: { id: { in: saem.map((i) => i.id) } } })
  return vistas.size
}

/** Reabre a etapa da revisão atual da fonte (a transcrição só enquanto o original existir). */
export async function reprocessarFonte(
  s: Sujeito,
  fonteId: string,
  etapa: TipoDaTarefa,
): Promise<void> {
  exigirPermissao(s, 'conhecimento.curar')
  const fonte = await db.fonteDeConhecimento.findUnique({
    where: { id: fonteId },
    select: {
      clienteId: true,
      projetoId: true,
      tipo: true,
      estado: true,
      ideiaId: true,
      revisoes: {
        orderBy: { numero: 'desc' },
        take: 1,
        select: { id: true, caminho: true },
      },
    },
  })
  if (!fonte) throw new ErroDeDominio('Fonte não encontrada.')
  await exigirNoEscopo(s, 'conhecimento.curar', fonte)
  const revisao = fonte.revisoes[0]
  if (fonte.estado === 'removida' || !revisao) throw new ErroDeDominio('A fonte foi removida.')
  if (etapa === 'extrair' && fonte.ideiaId !== null) {
    throw new ErroDeDominio('Fonte de ideia do Estúdio não vira conhecimento.')
  }
  if (etapa === 'transcrever') {
    if (fonte.tipo !== 'audio' && fonte.tipo !== 'video')
      throw new ErroDeDominio('Só áudio e vídeo são transcritos.')
    if (revisao.caminho === null) throw new ErroDeDominio('O original já foi apagado.')
  }
  await db.$transaction((tx) => abrirTarefa(tx, revisao.id, etapa))
}

/** A proposta nova discorda de itens já registrados: relação `contradiz` proposta, que o dono resolve (AC22). */
async function proporConflitos(
  tx: Tx,
  origemId: string,
  destinos: readonly string[],
  fonteId: string,
): Promise<void> {
  for (const destinoId of destinos) {
    await tx.relacaoDeConhecimento.upsert({
      where: { origemId_destinoId_tipo: { origemId, destinoId, tipo: 'contradiz' } },
      create: { origemId, destinoId, tipo: 'contradiz', estado: 'proposta', fonteId },
      update: {},
    })
  }
}
