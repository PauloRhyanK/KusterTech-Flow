/**
 * Liberação das filhas do plano mestre (P2, E14b; decisão 10, D77) e a `uma` demanda do turno `consolidar`
 * (decisão 4), pela tarefa periódica do worker do Flow. A regra é pura (`liberacoes`, `seguradaPor`); aqui só se
 * lê, decide e grava. Liberação é de mão única: desfazer o "no ar" de uma anterior não revoga o que já foi
 * liberado (fica em `Demanda.liberacao`, invariante 4).
 *
 * Ordem das travas: a liberação pega só TRAVA_DA_IDEIA → linhas das filhas (`ORDER BY id FOR UPDATE`); nunca a
 * trava dos eventos nem a do planejamento. A `uma` demanda abre como o `consolidarIdeia`: trava compartilhada dos
 * eventos → ideia → linha da ideia → plano mestre, sem a TRAVA_DO_PLANEJAMENTO.
 */
import { Prisma } from '@prisma/client'
import { herdarFilaDaIdeia } from '@/modules/fabrica-operacao/fila-do-banco'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { abrirDemanda, TRAVA_DOS_EVENTOS_SQL } from '@/modules/demandas/service'
import type { EtapaParadaNaPilha } from '@/modules/decidir/model'
import type { PlanejamentoEsperandoODono } from '@/modules/fabrica-operacao/queries-do-planejamento'
import { respostaDaConsolidacaoSchema } from './contrato'
import { nivelDaTela } from './model'
import { liberacoes, seguradaPor, type FilhaNaFoto, type Liberacao } from './plano-mestre'
import { filhasDescontadas, importantesAbertos } from './etapas-do-roteiro'
import { textoDaParada } from './roteiro'
import { consolidarNaTransacao, TRAVA_DA_IDEIA } from './service'

type Tx = Prisma.TransactionClient

export const INTERVALO_DA_LIBERACAO_MS = 30_000

const lista = (ns: readonly number[]) =>
  ns.length === 1
    ? `a ${ns[0]}`
    : `${ns
        .slice(0, -1)
        .map((n) => `a ${n}`)
        .join(', ')} e a ${ns.at(-1)}`

/** "A demanda 2 foi liberada: a 1 está no ar." / "…: a 2 e a 3 estão no ar." / "…: o que ela esperava foi respondido." */
export function mensagemDaLiberacao(
  ordem: number,
  anteriores: readonly number[],
  seguiuSem: readonly number[] = [],
): string {
  if (seguiuSem.length > 0) {
    const sem = `você seguiu sem ${lista([...seguiuSem].sort((a, b) => a - b))}`
    if (anteriores.length === 0) return `A demanda ${ordem} foi liberada: ${sem}.`
    const verbo = anteriores.length === 1 ? 'está' : 'estão'
    return `A demanda ${ordem} foi liberada: ${lista([...anteriores].sort((a, b) => a - b))} ${verbo} no ar e ${sem}.`
  }
  if (anteriores.length === 0) {
    return `A demanda ${ordem} foi liberada: o que ela esperava foi respondido.`
  }
  const verbo = anteriores.length === 1 ? 'está' : 'estão'
  return `A demanda ${ordem} foi liberada: ${lista([...anteriores].sort((a, b) => a - b))} ${verbo} no ar.`
}

const SELECAO_DA_FILHA = {
  id: true,
  ordemNoPlano: true,
  liberadaEm: true,
  encerrada: true,
  noArEm: true,
  dependeDe: true,
  aguardaDecisao: true,
} as const

const naFoto = (d: {
  id: string
  ordemNoPlano: number | null
  liberadaEm: Date | null
  encerrada: string | null
  noArEm: Date | null
  dependeDe: string[]
  aguardaDecisao: string[]
}): FilhaNaFoto => ({
  id: d.id,
  ordem: d.ordemNoPlano ?? 0,
  liberadaEm: d.liberadaEm,
  encerrada: d.encerrada,
  noArEm: d.noArEm,
  dependeDe: d.dependeDe,
  aguardaDecisao: d.aguardaDecisao,
})

async function pendenciasAbertas(tx: Tx | typeof db, ideiaId: string): Promise<Set<string>> {
  const abertas = await tx.registroDaIdeia.findMany({
    where: { ideiaId, tipo: 'pendencia', estado: 'aberta' },
    select: { id: true },
  })
  return new Set(abertas.map((p) => p.id))
}

/** Libera, sob as travas, as filhas de um plano aprovado que já podem começar. */
async function liberarDoPlano(
  planoMestreId: string,
  ideiaId: string,
  agora: Date,
): Promise<number> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    await tx.$queryRaw`SELECT "id" FROM "Demanda" WHERE "planoMestreId" = ${planoMestreId} ORDER BY "id" FOR UPDATE`
    // relido depois das travas: o "no ar" e as pendências de agora
    const filhas = (
      await tx.demanda.findMany({ where: { planoMestreId }, select: SELECAO_DA_FILHA })
    ).map(naFoto)
    // filha de etapa retomada: as anteriores que o dono deixou para trás contam cumpridas (Ruling 24)
    const r = liberacoes(
      filhas,
      await pendenciasAbertas(tx, ideiaId),
      await filhasDescontadas(tx, planoMestreId, filhas),
    )
    const ordem = new Map(filhas.map((f) => [f.id, f.ordem]))
    let gravadas = 0
    for (const l of r) if (await gravarLiberacao(tx, ideiaId, l, ordem, agora)) gravadas++
    if (gravadas > 0) {
      await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
    }
    return gravadas
  })
}

async function gravarLiberacao(
  tx: Tx,
  ideiaId: string,
  l: Liberacao,
  ordem: ReadonlyMap<string, number>,
  agora: Date,
): Promise<boolean> {
  // só quem ainda não foi liberada (de mão única: o ciclo repetido não grava de novo)
  const { count } = await tx.demanda.updateMany({
    where: { id: l.id, liberadaEm: null, encerrada: null },
    data: {
      liberadaEm: agora,
      liberacao: {
        em: agora.toISOString(),
        motivo: 'dependencias_no_ar',
        dependencias: l.dependencias.map((d) => ({
          demandaId: d.demandaId,
          noArEm: d.noArEm.toISOString(),
        })),
        pendencias: l.pendencias,
        ...(l.seguiuSem ? { seguiuSem: l.seguiuSem } : {}),
      },
    },
  })
  if (count === 0) return false
  await tx.mensagemDaIdeia.create({
    data: {
      ideiaId,
      autor: 'sistema',
      texto: mensagemDaLiberacao(
        ordem.get(l.id) ?? 0,
        l.dependencias.map((d) => ordem.get(d.demandaId) ?? 0),
        (l.seguiuSem ?? []).map((id) => ordem.get(id) ?? 0),
      ),
      criadaEm: agora,
    },
  })
  return true
}

export const MENSAGEM_DA_UMA_ABERTA = 'A Fábrica recebeu a demanda.'

/**
 * A `uma` demanda do turno `consolidar` (decisão 4): o clique em "Consolidar plano" foi o consentimento do dono.
 * Abre pelo `abrirDemanda` (motor v2) e consolida na mesma transação (`consolidarNaTransacao`), com os critérios
 * da revisão no fim da descrição. Uma tentativa por revisão: a falha vira mensagem de sistema e o plano espera o
 * dono, nunca em laço.
 */
async function abrirAUma(planoMestreId: string, ideiaId: string, agora: Date): Promise<boolean> {
  try {
    return await db.$transaction(async (tx) => {
      await tx.$executeRaw(TRAVA_DOS_EVENTOS_SQL)
      await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
      await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
      await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "id" = ${planoMestreId} FOR UPDATE`
      const plano = await tx.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })
      const ideia = await tx.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
      // outro ciclo (ou o dono) chegou antes
      if (plano.estado !== 'uma_demanda' || ideia.estado !== 'explorando') return false
      const revisao = await tx.revisaoDoPlanoMestre.findFirst({
        where: { planoMestreId },
        orderBy: { numero: 'desc' },
      })
      const lida = respostaDaConsolidacaoSchema.safeParse(revisao?.conteudo)
      if (revisao?.estado !== 'validada' || !lida.success || lida.data.tipo !== 'uma') {
        throw new ErroDeDominio('A última versão do plano não é de uma demanda só.')
      }
      const projeto = await tx.projeto.findUniqueOrThrow({
        where: { id: plano.projetoId },
        select: {
          arquivadoEm: true,
          repositorios: {
            where: { removidoDaInstalacaoEm: null, arquivadoNoGitHub: false },
            select: { id: true },
          },
        },
      })
      if (projeto.arquivadoEm !== null) {
        throw new ErroDeDominio('Projeto arquivado não recebe demandas.')
      }
      const ativos = projeto.repositorios.map((r) => r.id)
      const repositorioId = plano.repositorioId ?? (ativos.length === 1 ? ativos[0]! : null)
      if (repositorioId === null || !ativos.includes(repositorioId)) {
        throw new ErroDeDominio('Escolha o repositório da demanda.')
      }
      const herdada = await herdarFilaDaIdeia(tx, ideia)
      const { id } = await abrirDemanda(
        tx,
        {
          projetoId: plano.projetoId,
          repositorioId,
          titulo: plano.titulo,
          descricao: '',
          tipo: null,
          nivel: nivelDaTela(ideia.nivelDeExecucao),
          planejamentoPesado: ideia.planejamentoPesado,
          modeloEscolhido: ideia.modeloEscolhido,
          // a fila de contas e os tetos da ideia seguem (sem as contas desligadas); o gasto começa do zero
          filaDeContas: herdada.filaDeContas,
          tetosApiUsd: herdada.tetosApiUsd,
          temTela: plano.temTela || plano.telas.length > 0,
          origem: 'flow',
          ...(plano.pedidoPorId ? { usuarioId: plano.pedidoPorId } : {}),
          ideiaId,
        },
        agora,
      )
      await consolidarNaTransacao(tx, id, {
        ideiaId,
        projetoId: plano.projetoId,
        ideiaTinhaProjeto: ideia.projetoId !== null,
        descricaoLida: '',
        escolhidas: plano.telas,
        agora,
        criterios: lida.data.criterios,
      })
      await tx.mensagemDaIdeia.create({
        data: { ideiaId, autor: 'sistema', texto: MENSAGEM_DA_UMA_ABERTA, criadaEm: agora },
      })
      return true
    })
  } catch (erro) {
    const motivo =
      erro instanceof ErroDeDominio ? erro.message : 'Não consegui abrir a demanda agora.'
    if (!(erro instanceof ErroDeDominio)) {
      log.error({ planoMestreId, erro: String(erro) }, 'estudio: a uma demanda não abriu')
    }
    await db.$transaction(async (tx) => {
      await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
      const { count } = await tx.planoMestre.updateMany({
        where: { id: planoMestreId, estado: 'uma_demanda' },
        data: { estado: 'espera_o_dono', ultimoAvisoEm: agora },
      })
      if (count === 0) return
      await tx.mensagemDaIdeia.create({
        data: {
          ideiaId,
          autor: 'sistema',
          texto: `A demanda não abriu: ${motivo} Consolide de novo quando quiser.`,
          criadaEm: agora,
        },
      })
    })
    return false
  }
}

/**
 * Um ciclo da tarefa `liberar-demandas-do-plano`: (1) planos aprovados com filha não liberada e não encerrada,
 * por plano numa transação; (2) planos `uma_demanda` com a ideia ainda em conversa abrem a demanda uma vez.
 */
export async function liberarDemandasDosPlanos(
  agora: Date,
): Promise<{ planos: number; liberadas: number; umas: number }> {
  const aprovados = await db.planoMestre.findMany({
    where: { estado: 'aprovado', demandas: { some: { liberadaEm: null, encerrada: null } } },
    select: { id: true, ideiaId: true },
    orderBy: { aprovadoEm: 'asc' },
  })
  let liberadas = 0
  for (const p of aprovados) liberadas += await liberarDoPlano(p.id, p.ideiaId, agora)
  const umas = await db.planoMestre.findMany({
    // a `uma` de uma etapa do roteiro abre pela aprovação sozinha da etapa (`abrirEtapasAprovadas`), nunca aqui
    where: { estado: 'uma_demanda', etapaId: null, ideia: { estado: 'explorando' } },
    select: { id: true, ideiaId: true },
    orderBy: { atualizadoEm: 'asc' },
  })
  let abertas = 0
  for (const u of umas) if (await abrirAUma(u.id, u.ideiaId, agora)) abertas++
  return { planos: aprovados.length, liberadas, umas: abertas }
}

/**
 * Filha anterior encerrada sem ir ao ar (Pergunta 7): as seguintes ficam seguras e o dono recebe um cartão no
 * Decidir, um por demanda encerrada, que leva à conversa de planejamento dela. Leitura interna do servidor (sem
 * sujeito), como `planejamentosEsperandoODono`: quem expuser precisa autorizar.
 */
export async function filhasSegurasEsperandoODono(): Promise<PlanejamentoEsperandoODono[]> {
  const planos = await db.planoMestre.findMany({
    where: {
      estado: 'aprovado',
      // o plano de uma etapa do roteiro tem o cartão da etapa parada (Ruling 21: um sinal só para o dono)
      etapaId: null,
      projeto: { arquivadoEm: null },
      demandas: { some: { encerrada: { not: null }, noArEm: null } },
    },
    orderBy: { aprovadoEm: 'asc' },
    select: {
      titulo: true,
      ideiaId: true,
      projeto: { select: { nome: true } },
      demandas: {
        select: {
          ...SELECAO_DA_FILHA,
          atualizadaEm: true,
          repositorio: { select: { nomeCompleto: true } },
        },
      },
    },
  })
  const cartoes: PlanejamentoEsperandoODono[] = []
  for (const p of planos) {
    const filhas = p.demandas.map(naFoto)
    const abertas = await pendenciasAbertas(db, p.ideiaId)
    const seguras = new Map<number, number[]>()
    for (const f of filhas) {
      const s = seguradaPor(f, filhas, abertas)
      if (s?.tipo === 'encerrada_sem_ar') {
        seguras.set(s.ordem, [...(seguras.get(s.ordem) ?? []), f.ordem])
      }
    }
    for (const [ordem, seguidas] of [...seguras].sort((a, b) => a[0] - b[0])) {
      const morta = p.demandas.find((d) => d.ordemNoPlano === ordem)!
      const seg = [...seguidas].sort((a, b) => a - b)
      const quem =
        seg.length === 1 ? `A ${seg[0]} espera` : `${lista(seg).replace(/^a/, 'A')} esperam`
      cartoes.push({
        demandaId: morta.id,
        titulo: `${p.titulo} · demanda ${ordem}`,
        projeto: p.projeto.nome,
        repositorio: morta.repositorio.nomeCompleto,
        espera: {
          momento: 'pergunta',
          texto: `A demanda ${ordem} do plano foi encerrada sem ir ao ar. ${quem} você.`,
          contexto:
            'Nada é liberado sozinho. Reabra a demanda ou decida o plano no Estúdio; as seguintes começam quando as anteriores estiverem no ar.',
          opcoes: [],
          desde: morta.atualizadaEm,
        },
      })
    }
  }
  return cartoes
}

/**
 * As etapas de roteiro paradas (spec 3.5): um cartão por etapa, com o motivo em português, até o dono retomar
 * (`retomarEtapa`). Leitura interna do servidor (sem sujeito), como `filhasSegurasEsperandoODono`: quem expuser
 * precisa autorizar.
 */
export async function etapasParadasEsperandoODono(): Promise<EtapaParadaNaPilha[]> {
  const etapas = await db.etapaDoRoteiro.findMany({
    where: {
      estado: 'parada',
      roteiro: { estado: 'aprovado', ideia: { estado: 'explorando' } },
    },
    orderBy: [{ paradaEm: 'asc' }, { chave: 'asc' }],
    select: {
      id: true,
      chave: true,
      titulo: true,
      motivoDaParada: true,
      paradaEm: true,
      detalhandoDesde: true,
      planoMestre: { select: { id: true } },
      roteiro: {
        select: {
          aprovadoEm: true,
          ideia: { select: { id: true, titulo: true, projeto: { select: { nome: true } } } },
        },
      },
    },
  })
  const importantes = new Map<string, number>()
  for (const e of etapas) {
    if (e.motivoDaParada === 'importantes_sem_decisao' && e.planoMestre) {
      importantes.set(e.id, (await importantesAbertos(db, e.planoMestre.id)).length)
    }
  }
  return etapas.map((e) => ({
    etapaId: e.id,
    ideiaId: e.roteiro.ideia.id,
    chave: e.chave,
    titulo: e.titulo,
    ideia: e.roteiro.ideia.titulo,
    projeto: e.roteiro.ideia.projeto?.nome ?? null,
    motivo: textoDaParada(e.motivoDaParada ?? '', importantes.get(e.id) ?? 0),
    ...(e.motivoDaParada ? { motivoDaParada: e.motivoDaParada } : {}),
    // as paradas de antes do `paradaEm` (Task 12) ficam no instante mais próximo que se sabe
    desde: e.paradaEm ?? e.detalhandoDesde ?? e.roteiro.aprovadoEm ?? new Date(0),
  }))
}
