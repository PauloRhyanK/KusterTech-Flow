/**
 * O que saiu das reuniões (K2, telas; desenho aprovado em
 * docs/superpowers/specs/2026-11-30-k2-reunioes-curadoria-desenho.html). Decisões e regras vão ao Decidir, uma por
 * vez, agrupadas por reunião; duas reuniões que discordam viram um conflito que só o dono resolve (AC22); os fatos
 * simples ficam na Curadoria, confirmáveis em lote. Toda escrita confere a permissão de curar no escopo e o estado
 * atual de novo; nada aqui cria demanda.
 */
import { Prisma } from '@prisma/client'
import { ErroDeAutorizacao, exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { caminhoDoArquivo } from '@/modules/demandas/arquivos'
import { podeLer, type EscopoDoLeitor } from './escopo'
import { podeMudar, type Situacao } from './estados'
import { PREFIXO_DA_PROPOSTA } from './extracao'
import { exigirCurar, mudarSituacao } from './itens'
import { escopoDoLeitor } from './leitor'
import {
  desfechoDoConflito,
  motivoDaContestacao,
  podeConfirmarSozinho,
  trechoPrincipal,
  vaiAoDecidir,
  type EscolhaDoConflito,
} from './model'
import { guardarVersao } from './versoes'

type Tx = Prisma.TransactionClient

export interface TrechoParaOuvir {
  revisaoId: string
  inicioSeg: number | null
  fimSeg: number | null
  texto: string
  /** O original ainda está guardado e é áudio ou vídeo: dá para ouvir o trecho. */
  audio: boolean
}

export interface FonteDaProposta {
  id: string
  titulo: string
  /** A data da reunião (ou a do envio, sem ela). */
  data: Date
  duracaoSeg: number | null
  projeto: string | null
}

export interface PropostaDaReuniao {
  itemId: string
  tipo: string
  situacao: string
  titulo: string
  resumo: string
  trecho: TrechoParaOuvir | null
}

export interface ReuniaoComPropostas {
  fonte: FonteDaProposta
  propostas: PropostaDaReuniao[]
  /** Na curadoria: quantas perguntas desta reunião foram ao Decidir. */
  foramAoDecidir: number
}

export interface LadoDoConflito extends PropostaDaReuniao {
  fonte: FonteDaProposta | null
}

export interface ConflitoDeReunioes {
  relacaoId: string
  desde: Date
  /** A proposta que chegou agora e discorda. */
  nova: LadoDoConflito
  /** O que já estava registrado (vigente ou proposto). */
  existente: LadoDoConflito
}

const ATIVAS_NO_CONFLITO = ['proposta', 'em_revisao', 'confirmado', 'contestado', 'hipotese']

const SELECAO_DO_ITEM = {
  id: true,
  chave: true,
  tipo: true,
  situacao: true,
  titulo: true,
  resumo: true,
  clienteId: true,
  projetoId: true,
  atualizadoEm: true,
  evidencias: {
    orderBy: { criadaEm: 'asc' },
    take: 5,
    select: {
      fragmento: { select: { inicioSeg: true, fimSeg: true, texto: true } },
      revisao: {
        select: {
          id: true,
          caminho: true,
          mime: true,
          fonte: {
            select: {
              id: true,
              titulo: true,
              estado: true,
              ideiaId: true,
              dataDoDocumento: true,
              criadaEm: true,
              duracaoSeg: true,
              projeto: { select: { nome: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ItemDeConhecimentoSelect

type LinhaDoItem = Prisma.ItemDeConhecimentoGetPayload<{ select: typeof SELECAO_DO_ITEM }>

const ouvivel = (mime: string) => mime.startsWith('audio/') || mime.startsWith('video/')

function fonteDoItem(i: LinhaDoItem): FonteDaProposta | null {
  const f = i.evidencias.find(
    (e) => e.revisao.fonte.estado !== 'removida' && e.revisao.fonte.ideiaId === null,
  )?.revisao.fonte
  if (!f) return null
  return {
    id: f.id,
    titulo: f.titulo,
    data: f.dataDoDocumento ?? f.criadaEm,
    duracaoSeg: f.duracaoSeg,
    projeto: f.projeto?.nome ?? null,
  }
}

function proposta(i: LinhaDoItem): PropostaDaReuniao {
  const trechos = i.evidencias
    .filter((e) => e.fragmento !== null && e.revisao.fonte.estado !== 'removida')
    .map((e) => ({
      revisaoId: e.revisao.id,
      inicioSeg: e.fragmento!.inicioSeg,
      fimSeg: e.fragmento!.fimSeg,
      texto: e.fragmento!.texto.slice(0, 600),
      audio: e.revisao.caminho !== null && ouvivel(e.revisao.mime),
    }))
  return {
    itemId: i.id,
    tipo: i.tipo,
    situacao: i.situacao,
    titulo: i.titulo,
    resumo: i.resumo,
    trecho: trechoPrincipal(trechos),
  }
}

/** Ids dos itens ligados por um conflito ainda aberto (a nova proposta e o que ela contraria seguem ativos). */
async function conflitosAbertos(c: Tx | typeof db) {
  return c.relacaoDeConhecimento.findMany({
    where: {
      tipo: 'contradiz',
      estado: 'proposta',
      origem: { situacao: 'proposta' },
      destino: { situacao: { in: ATIVAS_NO_CONFLITO } },
    },
    orderBy: { criadaEm: 'asc' },
    take: 500,
    select: { id: true, origemId: true, destinoId: true, criadaEm: true },
  })
}

/** Propostas extraídas de fontes (ainda sem curadoria), lidas pelo escopo do leitor. */
/** O escopo do leitor já no banco (a regra `podeLer` confere de novo item a item). */
function ondeOLeitorPode(e: EscopoDoLeitor): Prisma.ItemDeConhecimentoWhereInput | null {
  if (e.global) return {}
  if (e.clientes.length === 0) return null
  return {
    AND: [
      { OR: [{ projetoId: null }, { projetoId: { in: e.projetos } }] },
      { OR: [{ clienteId: null }, { clienteId: { in: e.clientes } }] },
    ],
  }
}

async function propostasExtraidas(escopo: EscopoDoLeitor): Promise<LinhaDoItem[]> {
  const onde = ondeOLeitorPode(escopo)
  if (onde === null) return []
  const itens = await db.itemDeConhecimento.findMany({
    where: { ...onde, situacao: 'proposta', chave: { startsWith: 'fonte-' } },
    orderBy: { criadoEm: 'asc' },
    take: 300,
    select: SELECAO_DO_ITEM,
  })
  return itens.filter((i) => podeLer(i, escopo))
}

function agrupar(
  itens: LinhaDoItem[],
): Map<string, { fonte: FonteDaProposta; itens: LinhaDoItem[] }> {
  const grupos = new Map<string, { fonte: FonteDaProposta; itens: LinhaDoItem[] }>()
  for (const i of itens) {
    const fonte = fonteDoItem(i)
    if (fonte === null) continue
    const g = grupos.get(fonte.id) ?? { fonte, itens: [] }
    g.itens.push(i)
    grupos.set(fonte.id, g)
  }
  return grupos
}

const porData = (a: ReuniaoComPropostas, b: ReuniaoComPropostas) =>
  a.fonte.data.getTime() - b.fonte.data.getTime()

/**
 * O que vai ao Decidir: as reuniões com decisões ou regras a confirmar (sem as que estão em conflito) e os
 * conflitos entre reuniões. Leitura interna; quem expõe ao usuário já conferiu a leitura do Decidir.
 */
export async function reunioesParaODecidir(
  escopo: EscopoDoLeitor,
): Promise<{ reunioes: ReuniaoComPropostas[]; conflitos: ConflitoDeReunioes[] }> {
  const [itens, abertos] = await Promise.all([propostasExtraidas(escopo), conflitosAbertos(db)])
  const emConflito = new Set(abertos.flatMap((r) => [r.origemId, r.destinoId]))
  const reunioes = [
    ...agrupar(
      itens.filter(
        (i) => !emConflito.has(i.id) && vaiAoDecidir({ tipo: i.tipo, emConflito: false }),
      ),
    ).values(),
  ]
    .map((g) => ({ fonte: g.fonte, propostas: g.itens.map(proposta), foramAoDecidir: 0 }))
    .sort(porData)

  const lados = await db.itemDeConhecimento.findMany({
    where: { id: { in: [...emConflito] } },
    select: SELECAO_DO_ITEM,
  })
  const porId = new Map(lados.filter((i) => podeLer(i, escopo)).map((i) => [i.id, i]))
  const conflitos: ConflitoDeReunioes[] = []
  for (const r of abertos) {
    const nova = porId.get(r.origemId)
    const existente = porId.get(r.destinoId)
    // o leitor precisa ver os dois lados; sem um deles, o conflito não aparece para ele
    if (!nova || !existente) continue
    conflitos.push({
      relacaoId: r.id,
      desde: r.criadaEm,
      nova: { ...proposta(nova), fonte: fonteDoItem(nova) },
      existente: { ...proposta(existente), fonte: fonteDoItem(existente) },
    })
  }
  return { reunioes, conflitos }
}

/** Na Curadoria: os fatos simples de cada reunião (o que não é decisão, regra nem conflito). */
export async function fatosDasReunioes(s: Sujeito): Promise<ReuniaoComPropostas[]> {
  exigirPermissao(s, 'conhecimento.ler')
  const escopo = await escopoDoLeitor(s)
  const [itens, abertos] = await Promise.all([propostasExtraidas(escopo), conflitosAbertos(db)])
  const emConflito = new Set(abertos.flatMap((r) => [r.origemId, r.destinoId]))
  const grupos = agrupar(itens)
  const reunioes: ReuniaoComPropostas[] = []
  for (const g of grupos.values()) {
    const fatos = g.itens.filter(
      (i) => !vaiAoDecidir({ tipo: i.tipo, emConflito: emConflito.has(i.id) }),
    )
    if (fatos.length === 0) continue
    reunioes.push({
      fonte: g.fonte,
      propostas: fatos.map(proposta),
      foramAoDecidir: g.itens.length - fatos.length,
    })
  }
  return reunioes.sort(porData)
}

async function lerProposta(itemId: string) {
  const item = await db.itemDeConhecimento.findUnique({
    where: { id: itemId },
    select: {
      id: true,
      chave: true,
      tipo: true,
      situacao: true,
      clienteId: true,
      projetoId: true,
      _count: { select: { evidencias: true } },
    },
  })
  if (!item) throw new ErroDeDominio('Proposta não encontrada.')
  return item
}

/** Conferência por id, sem teto: a lista da tela pode ser cortada, a regra não. */
async function temConflitoAberto(itemId: string): Promise<boolean> {
  const n = await db.relacaoDeConhecimento.count({
    where: {
      tipo: 'contradiz',
      estado: 'proposta',
      origem: { situacao: 'proposta' },
      destino: { situacao: { in: ATIVAS_NO_CONFLITO } },
      OR: [{ origemId: itemId }, { destinoId: itemId }],
    },
  })
  return n > 0
}

export type AcaoNaProposta = 'confirmar' | 'contestar' | 'rejeitar'

/**
 * Confirmar, contestar (com uma frase do que está errado) ou rejeitar uma proposta. Confirmar recusa a proposta em
 * conflito: nenhuma reunião revoga a outra sozinha (AC22).
 */
export async function decidirProposta(
  s: Sujeito,
  itemId: string,
  acao: AcaoNaProposta,
  motivo: string = '',
  agora: Date = new Date(),
): Promise<void> {
  const item = await lerProposta(itemId)
  await exigirCurar(s, item)
  if (item.situacao !== 'proposta') throw new ErroDeDominio('Esta proposta já foi decidida.')
  if (acao === 'confirmar') {
    const recusa = podeConfirmarSozinho({
      situacao: item.situacao,
      emConflito: await temConflitoAberto(itemId),
      temFonte: item._count.evidencias > 0,
    })
    if (recusa) throw new ErroDeDominio(recusa)
    await mudarSituacao(s, itemId, 'confirmado', { motivo: 'confirmado no Decidir' }, agora)
    return
  }
  if (acao === 'contestar') {
    const lido = motivoDaContestacao(motivo)
    if ('erro' in lido) throw new ErroDeDominio(lido.erro)
    await mudarSituacao(s, itemId, 'contestado', { motivo: lido.texto }, agora)
    return
  }
  await mudarSituacao(s, itemId, 'rejeitado', { motivo: 'rejeitado no Decidir' }, agora)
  // proposta rejeitada não discorda de mais nada
  await db.relacaoDeConhecimento.updateMany({
    where: { origemId: itemId, tipo: 'contradiz', estado: 'proposta' },
    data: { estado: 'rejeitada', decididaEm: agora },
  })
}

/**
 * Confirma de uma vez os fatos simples de uma reunião. Cada um é conferido de novo: ainda proposta, desta reunião,
 * não é decisão nem regra e não está em conflito. Os que não passam ficam como estão.
 */
export async function confirmarFatosEmLote(
  s: Sujeito,
  fonteId: string,
  itemIds: readonly string[],
  agora: Date = new Date(),
): Promise<{ confirmados: number; ficaram: number }> {
  exigirPermissao(s, 'conhecimento.curar')
  const ids = [...new Set(itemIds)].slice(0, 100)
  let confirmados = 0
  for (const id of ids) {
    const item = await db.itemDeConhecimento.findUnique({
      where: { id },
      select: { situacao: true, chave: true, tipo: true, _count: { select: { evidencias: true } } },
    })
    const valido =
      item !== null &&
      item.situacao === 'proposta' &&
      item.chave.startsWith(PREFIXO_DA_PROPOSTA(fonteId)) &&
      !vaiAoDecidir({ tipo: item.tipo, emConflito: false }) &&
      item._count.evidencias > 0
    if (!valido || (await temConflitoAberto(id))) continue
    await mudarSituacao(s, id, 'confirmado', { motivo: 'confirmado em lote na curadoria' }, agora)
    confirmados++
  }
  return { confirmados, ficaram: ids.length - confirmados }
}

async function mudarNaTransacao(
  tx: Tx,
  s: Sujeito,
  itemId: string,
  de: string,
  para: Situacao,
  motivo: string,
  agora: Date,
): Promise<void> {
  const temFonte = (await tx.evidenciaDoItem.count({ where: { itemId } })) > 0
  const recusa = podeMudar(de as Situacao, para, { temFonte, podeCurar: true })
  if (recusa) throw new ErroDeDominio(recusa)
  await guardarVersao(tx, itemId, { autorId: s.usuarioId, motivo })
  // só muda se ninguém mudou antes (outra aba, outra decisão): senão a transação inteira volta
  const feito = await tx.itemDeConhecimento.updateMany({
    where: { id: itemId, situacao: de },
    data: {
      situacao: para,
      ...(para === 'confirmado' ? { aprovadoPorId: s.usuarioId, aprovadoEm: agora } : {}),
    },
  })
  if (feito.count === 0) throw new ErroDeDominio('Alguém já decidiu este item. Atualize a tela.')
}

export const LIMITE_DA_PROPRIA = 2000

/**
 * Duas reuniões discordam (AC22): o dono escolhe qual vale (ou escreve a regra com as palavras dele). A escolhida
 * fica confirmada (vigente); a outra sai para o histórico (substituída ou rejeitada) e a troca fica registrada.
 */
export async function resolverConflito(
  s: Sujeito,
  relacaoId: string,
  escolha: EscolhaDoConflito,
  texto: string = '',
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'conhecimento.curar')
  const propria = texto.trim()
  if (escolha === 'propria' && (propria === '' || propria.length > LIMITE_DA_PROPRIA)) {
    throw new ErroDeDominio(`Escreva a regra que vale em até ${LIMITE_DA_PROPRIA} caracteres.`)
  }
  await db.$transaction(async (tx) => {
    // trava a relação: duas respostas ao mesmo conflito não se cruzam
    await tx.$queryRaw`SELECT 1 FROM "RelacaoDeConhecimento" WHERE "id" = ${relacaoId} FOR UPDATE`
    const r = await tx.relacaoDeConhecimento.findUnique({
      where: { id: relacaoId },
      select: {
        tipo: true,
        estado: true,
        origem: { select: { id: true, situacao: true, clienteId: true, projetoId: true } },
        destino: { select: { id: true, situacao: true, clienteId: true, projetoId: true } },
      },
    })
    if (!r || r.tipo !== 'contradiz') throw new ErroDeDominio('Conflito não encontrado.')
    await exigirCurar(s, r.origem)
    await exigirCurar(s, r.destino)
    if (r.estado !== 'proposta') throw new ErroDeDominio('Este conflito já foi resolvido.')
    if (r.origem.situacao !== 'proposta') {
      throw new ErroDeDominio('A proposta desta reunião já foi decidida.')
    }
    // a proposta pode discordar de mais de um item: a escolha vale para todos os conflitos dela (AC22)
    const todas = await tx.relacaoDeConhecimento.findMany({
      where: { origemId: r.origem.id, tipo: 'contradiz', estado: 'proposta' },
      select: {
        id: true,
        destino: { select: { id: true, situacao: true, clienteId: true, projetoId: true } },
      },
    })
    for (const o of todas) await exigirCurar(s, o.destino)
    // trava os itens: uma decisão em outra aba não se cruza com esta
    const ids = [r.origem.id, ...todas.map((o) => o.destino.id)]
    await tx.$queryRaw`SELECT 1 FROM "ItemDeConhecimento" WHERE "id" IN (${Prisma.join(ids)}) FOR UPDATE`
    const motivo =
      escolha === 'existente'
        ? 'conflito: vale o que já estava registrado'
        : escolha === 'nova'
          ? 'conflito: vale a reunião mais nova'
          : 'conflito: o dono escreveu a regra que vale'
    if (escolha === 'propria') {
      await guardarVersao(tx, r.origem.id, { autorId: s.usuarioId, motivo: 'texto do dono' })
      const titulo = propria.length <= 200 ? propria : `${propria.slice(0, 199).trimEnd()}…`
      await tx.itemDeConhecimento.update({
        where: { id: r.origem.id },
        data: { titulo, resumo: propria, versao: agora.toISOString().slice(0, 10) },
      })
    }
    const fechar = (id: string, estado: 'confirmada' | 'rejeitada') =>
      tx.relacaoDeConhecimento.update({
        where: { id },
        data: { estado, decididaEm: agora, criadaPorId: s.usuarioId },
      })

    if (escolha === 'existente') {
      const d = desfechoDoConflito('existente', {
        nova: r.origem.situacao,
        existente: r.destino.situacao,
      })
      if (d.nova)
        await mudarNaTransacao(tx, s, r.origem.id, r.origem.situacao, d.nova, motivo, agora)
      if (d.existente) {
        await mudarNaTransacao(tx, s, r.destino.id, r.destino.situacao, d.existente, motivo, agora)
      }
      await fechar(relacaoId, 'confirmada')
      // a proposta saiu: os outros conflitos dela deixam de existir (os outros itens ficam como estão)
      for (const o of todas) if (o.id !== relacaoId) await fechar(o.id, 'rejeitada')
      return
    }

    const d = desfechoDoConflito(escolha, { nova: r.origem.situacao, existente: 'proposta' })
    if (d.nova) await mudarNaTransacao(tx, s, r.origem.id, r.origem.situacao, d.nova, motivo, agora)
    for (const o of todas) {
      const perde = desfechoDoConflito(escolha, {
        nova: r.origem.situacao,
        existente: o.destino.situacao,
      }).existente
      if (perde) {
        await mudarNaTransacao(tx, s, o.destino.id, o.destino.situacao, perde, motivo, agora)
      }
      await fechar(o.id, 'confirmada')
      await tx.relacaoDeConhecimento.upsert({
        where: {
          origemId_destinoId_tipo: {
            origemId: r.origem.id,
            destinoId: o.destino.id,
            tipo: 'substitui',
          },
        },
        create: {
          origemId: r.origem.id,
          destinoId: o.destino.id,
          tipo: 'substitui',
          estado: 'confirmada',
          validoDesde: agora,
          criadaPorId: s.usuarioId,
          decididaEm: agora,
        },
        update: { estado: 'confirmada', decididaEm: agora },
      })
    }
  })
}

/** O original de uma revisão para ouvir o trecho: só quem lê a fonte, com o arquivo ainda guardado. */
export async function originalParaOuvir(
  s: Sujeito,
  revisaoId: string,
): Promise<{ caminho: string; mime: string; tamanho: number }> {
  exigirPermissao(s, 'conhecimento.ler')
  const r = await db.revisaoDaFonte.findUnique({
    where: { id: revisaoId },
    select: {
      id: true,
      caminho: true,
      mime: true,
      tamanho: true,
      fonte: {
        select: { id: true, estado: true, ideiaId: true, clienteId: true, projetoId: true },
      },
    },
  })
  // a recusa é igual para "não existe" e "não pode ver": não revela a fonte de outro cliente
  if (!r || r.fonte.ideiaId !== null || !podeLer(r.fonte, await escopoDoLeitor(s))) {
    throw new ErroDeAutorizacao('conhecimento.ler')
  }
  if (r.fonte.estado === 'removida' || r.caminho === null || !ouvivel(r.mime)) {
    throw new ErroDeDominio('O áudio original desta reunião não está mais guardado.')
  }
  return {
    caminho: caminhoDoArquivo(r.fonte.id, r.id, 'conhecimento'),
    mime: r.mime,
    tamanho: r.tamanho,
  }
}

// ---------------------------------------------------------------------------------------------
// "Planejar comigo" (K2): anexar uma reunião na conversa e mostrar as fontes que o plano usou.

export interface ReuniaoParaAnexar {
  id: string
  titulo: string
  data: Date
  duracaoSeg: number | null
  /** Pronta: transcrita (com trechos). Senão, ainda espera a transcrição da noite. */
  pronta: boolean
  itens: number
}

const TIPOS_DE_REUNIAO = ['audio', 'video', 'texto', 'documento']

/** As reuniões do projeto que o leitor pode ver; só as prontas podem ser anexadas (escolha 3 do desenho). */
export async function reunioesDoProjeto(
  s: Sujeito,
  projetoId: string,
  /** Reuniões que precisam vir mesmo fora das 30 mais recentes (as já anexadas na conversa). */
  incluir: readonly string[] = [],
): Promise<ReuniaoParaAnexar[]> {
  exigirPermissao(s, 'conhecimento.ler')
  const escopo = await escopoDoLeitor(s)
  const onde = {
    projetoId,
    ideiaId: null,
    estado: { not: 'removida' },
    tipo: { in: TIPOS_DE_REUNIAO },
  }
  const select = {
    id: true,
    titulo: true,
    estado: true,
    dataDoDocumento: true,
    criadaEm: true,
    duracaoSeg: true,
    clienteId: true,
    projetoId: true,
    revisoes: {
      orderBy: { numero: 'desc' as const },
      take: 1,
      select: {
        _count: { select: { fragmentos: true, evidencias: true } },
        fragmentos: { orderBy: { ordem: 'desc' as const }, take: 1, select: { fimSeg: true } },
      },
    },
  }
  const recentes = await db.fonteDeConhecimento.findMany({
    where: onde,
    orderBy: [{ dataDoDocumento: 'desc' }, { criadaEm: 'desc' }],
    take: 30,
    select,
  })
  const faltam = incluir.filter((id) => !recentes.some((f) => f.id === id))
  const antigas =
    faltam.length > 0
      ? await db.fonteDeConhecimento.findMany({ where: { ...onde, id: { in: faltam } }, select })
      : []
  return [...recentes, ...antigas]
    .filter((f) => podeLer(f, escopo))
    .map((f) => {
      const r = f.revisoes[0]
      return {
        id: f.id,
        titulo: f.titulo,
        data: f.dataDoDocumento ?? f.criadaEm,
        duracaoSeg: f.duracaoSeg ?? r?.fragmentos[0]?.fimSeg ?? null,
        pronta: f.estado === 'disponivel' && (r?._count.fragmentos ?? 0) > 0,
        itens: r?._count.evidencias ?? 0,
      }
    })
}

/** Confere a reunião que o dono quer anexar: do projeto da demanda, visível para ele e já transcrita. */
export async function reuniaoParaAnexar(
  s: Sujeito,
  projetoId: string,
  fonteId: string,
): Promise<{ titulo: string; data: Date }> {
  const r = (await reunioesDoProjeto(s, projetoId)).find((f) => f.id === fonteId)
  if (!r) throw new ErroDeDominio('Reunião não encontrada neste projeto.')
  if (!r.pronta) throw new ErroDeDominio('Esta reunião ainda não foi transcrita.')
  return { titulo: r.titulo, data: r.data }
}

const DIA_E_MES = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

/** A mensagem do dono quando ele só anexou a reunião ("Planejar comigo" e conversa do Estúdio). */
export function textoDoAnexo(a: { titulo: string; data: Date }): string {
  return `Anexei a reunião “${a.titulo}” (${DIA_E_MES.format(a.data)}).`
}

export interface ReuniaoNoPacote {
  fonteId: string
  titulo: string
  data: string
  trechos: { inicioSeg: number | null; fimSeg: number | null; texto: string }[]
  /** A transcrição passou do limite do pacote: os trechos do fim ficaram de fora. */
  cortada: boolean
}

/** Teto da transcrição que vai ao planejador, somando todas as reuniões anexadas. */
export const LIMITE_DAS_REUNIOES_NO_PACOTE = 60_000

/**
 * As reuniões anexadas na conversa, com a transcrição minuto a minuto, para o planejador (texto é dado). Uma
 * fonte removida depois de anexada não vai mais.
 */
export async function reunioesParaOPlanejador(
  c: Tx | typeof db,
  fonteIds: readonly string[],
): Promise<ReuniaoNoPacote[]> {
  // as anexadas por último primeiro (anexar de novo traz para a frente): elas usam o teto antes das antigas
  const ids = [...new Set([...fonteIds].reverse())].slice(0, 3)
  let resta = LIMITE_DAS_REUNIOES_NO_PACOTE
  const saida: ReuniaoNoPacote[] = []
  for (const fonteId of ids) {
    const f = await c.fonteDeConhecimento.findUnique({
      where: { id: fonteId },
      select: {
        titulo: true,
        estado: true,
        dataDoDocumento: true,
        criadaEm: true,
        revisoes: {
          orderBy: { numero: 'desc' },
          take: 1,
          select: {
            fragmentos: {
              orderBy: { ordem: 'asc' },
              select: { inicioSeg: true, fimSeg: true, texto: true },
            },
          },
        },
      },
    })
    if (!f || f.estado === 'removida') continue
    const trechos: ReuniaoNoPacote['trechos'] = []
    let cortada = false
    for (const t of f.revisoes[0]?.fragmentos ?? []) {
      if (t.texto.length > resta) {
        cortada = true
        break
      }
      resta -= t.texto.length
      trechos.push(t)
    }
    saida.push({
      fonteId,
      titulo: f.titulo,
      data: (f.dataDoDocumento ?? f.criadaEm).toISOString().slice(0, 10),
      trechos,
      cortada,
    })
  }
  return saida
}

export interface FonteUsadaNaTela {
  fonteId: string
  titulo: string
  ponto: string
  inicioSeg: number | null
  /** O trecho daquele minuto, para tocar; `null` quando a fonte não tem minuto. */
  trecho: TrechoParaOuvir | null
}

/**
 * As fontes que o plano citou, prontas para a tela: só as do projeto que o leitor pode ver; o trecho é o do
 * minuto citado na revisão mais recente.
 */
export async function fontesUsadasNaTela(
  s: Sujeito,
  projetoId: string,
  citadas: readonly { fonteId: string; inicioSeg: number | null; ponto: string }[],
): Promise<FonteUsadaNaTela[]> {
  if (citadas.length === 0) return []
  exigirPermissao(s, 'conhecimento.ler')
  const escopo = await escopoDoLeitor(s)
  const fontes = await db.fonteDeConhecimento.findMany({
    where: {
      id: { in: [...new Set(citadas.map((c) => c.fonteId))] },
      projetoId,
      ideiaId: null,
      estado: { not: 'removida' },
    },
    select: {
      id: true,
      titulo: true,
      clienteId: true,
      projetoId: true,
      revisoes: {
        orderBy: { numero: 'desc' },
        take: 1,
        select: {
          id: true,
          caminho: true,
          mime: true,
          fragmentos: {
            orderBy: { ordem: 'asc' },
            select: { inicioSeg: true, fimSeg: true, texto: true },
          },
        },
      },
    },
  })
  const porId = new Map(fontes.filter((f) => podeLer(f, escopo)).map((f) => [f.id, f]))
  return citadas.flatMap((c) => {
    const f = porId.get(c.fonteId)
    if (!f) return []
    const r = f.revisoes[0]
    const frag =
      c.inicioSeg === null
        ? undefined
        : (r?.fragmentos.find(
            (x) =>
              x.inicioSeg !== null &&
              x.fimSeg !== null &&
              x.inicioSeg <= c.inicioSeg! &&
              c.inicioSeg! < x.fimSeg,
          ) ?? r?.fragmentos.find((x) => x.inicioSeg !== null && x.inicioSeg >= c.inicioSeg!))
    return [
      {
        fonteId: f.id,
        titulo: f.titulo,
        ponto: c.ponto,
        inicioSeg: c.inicioSeg,
        trecho:
          r && c.inicioSeg !== null
            ? {
                revisaoId: r.id,
                inicioSeg: c.inicioSeg,
                fimSeg: frag?.fimSeg ?? null,
                texto: frag?.texto.slice(0, 600) ?? '',
                audio: r.caminho !== null && ouvivel(r.mime),
              }
            : null,
      },
    ]
  })
}
