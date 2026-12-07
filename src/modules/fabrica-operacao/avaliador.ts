/**
 * Avaliação dos gates das etapas com PR aberto (tarefa do worker do Flow). Lê o PR e o CI pela GitHub App,
 * decide com `decidirGates` e mergeia pelo SHA lido agora. Cada decisão grava um evento idempotente
 * (`gate:<etapa>:<sha>:<decisão>`), então repetir o ciclo nunca aplica a mesma decisão duas vezes.
 */
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { estadoDoCi } from '@/modules/decidir/cartao'
import type { FonteGitHub, RefRepositorio } from '@/modules/github/fonte'
import { resumirChecks, resumirErroParaLog } from '@/modules/github/model'
import {
  MOTIVO_DA_SESSAO_FECHADA,
  PREFIXO_DA_EXTERNA_REPROVADA,
  aplicarConflitoComABase,
  devolverPorConflito,
  LIMITES_PADRAO,
  aplicarDecisaoDeGate,
  confirmarMerge,
  type EstadoDaEtapa,
  type Etapa,
  type TipoDaEtapa,
} from './etapas'
import { arquivosQueARevisaoPede, decidirGates, verificacaoDoGate } from './gates-da-etapa'
import { ROTULO_DA_FILA } from './fila-de-sessao'
import { SELO_DA_FILA, decidirNaVez, promover } from './fila-do-main'
import { afetadasPelaPendente } from './mudanca'
import { lerEscopoDoPlano } from './turnos'
import type { DefinicaoDaEtapa } from './plano'

const PR = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/

type Linha = Prisma.EtapaOperacionalGetPayload<{
  include: {
    repositorio: { select: { githubId: true; instalacaoId: true; nomeCompleto: true } }
    evidencias: { select: { tipo: true; sha: true; dados: true } }
    revisao: {
      select: {
        aprovadaPelaPolitica: true
        politica: true
        plano: { select: { demanda: { select: { escopoDoPlano: true } } } }
      }
    }
  }
}>

function paraEtapa(l: Linha): Etapa {
  return {
    id: l.id,
    tipo: l.tipo as TipoDaEtapa,
    repo: l.repositorio.nomeCompleto,
    arquivos: l.arquivos,
    dependeDe: l.dependeDe,
    prioridade: l.prioridade,
    criadaEm: l.criadaEm.toISOString(),
    estado: l.estado as EstadoDaEtapa,
    falhasTecnicas: l.falhasTecnicas,
    correcoes: l.correcoes,
    prUrl: l.prUrl,
    motivo: l.motivo,
    externa: l.externa,
  }
}

/**
 * Aplica a decisão uma vez só por rodada, com a etapa travada e ainda no mesmo head. A rodada é o número de
 * execuções do agente na etapa: cada volta aos gates vem de uma, então a etapa que volta no mesmo head
 * (correção sem push, ou retomada pelo dono depois de escalar) é decidida de novo; repetir o ciclo sem
 * execução nova não aplica a mesma decisão duas vezes.
 */
async function aplicar(
  etapaId: string,
  head: string | null,
  decisao: string,
  transformar: (e: Etapa) => Etapa,
  agora: Date,
  /** Auditoria do gate (por exemplo, os sensíveis que passaram pela declaração do plano mestre). */
  extra: Record<string, unknown> = {},
  /** Arquivos fora do alcance que a revisão mandou corrigir: entram no alcance junto com o pedido. */
  alcanceNovo: string[] = [],
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "EtapaOperacional" WHERE "id" = ${etapaId} FOR UPDATE`
    const l = await tx.etapaOperacional.findUniqueOrThrow({
      where: { id: etapaId },
      include: {
        repositorio: { select: { githubId: true, instalacaoId: true, nomeCompleto: true } },
        evidencias: { select: { tipo: true, sha: true, dados: true } },
        revisao: {
          select: {
            aprovadaPelaPolitica: true,
            politica: true,
            plano: { select: { demanda: { select: { escopoDoPlano: true } } } },
          },
        },
      },
    })
    if (l.estado !== 'aguardando_gates' || l.headSha !== head) return false
    const rodada = await tx.execucaoOperacional.count({
      where: { etapaId, finalidade: 'executar' },
    })
    const nova = transformar(paraEtapa(l))
    const ampliar =
      decisao === 'corrigir' && nova.estado === 'pendente'
        ? alcanceNovo.filter((a) => !l.arquivos.includes(a))
        : []
    const { count } = await tx.eventoOperacional.createMany({
      data: [
        {
          idExterno: `gate:${etapaId}:${head ?? 'sem-head'}:${decisao}:${rodada}`,
          entidade: 'etapa',
          entidadeId: etapaId,
          tipo: `gate_${decisao}`,
          origem: 'flow',
          dados: {
            head,
            ...extra,
            ...(ampliar.length > 0 ? { alcanceAmpliado: ampliar } : {}),
          } as Prisma.InputJsonValue,
          em: agora,
        },
      ],
      skipDuplicates: true,
    })
    if (count === 0) return false
    await tx.etapaOperacional.update({
      where: { id: etapaId },
      data: {
        estado: nova.estado,
        correcoes: nova.correcoes,
        motivo: nova.motivo,
        // o que o gate pediu fica guardado à parte: falhas técnicas depois não apagam
        falhasTecnicas: nova.falhasTecnicas,
        ...((decisao === 'corrigir' || decisao === 'nao_mergeavel') && nova.estado === 'pendente'
          ? { pedidoDeCorrecao: nova.motivo }
          : {}),
        // o revisor apontou arquivo fora do alcance: a etapa passa a poder mudá-lo, em vez de repetir o pedido
        ...(ampliar.length > 0 ? { arquivos: [...l.arquivos, ...ampliar] } : {}),
      },
    })
    return true
  })
}

const bloquear = (motivo: string) => (e: Etapa) => ({ ...e, estado: 'bloqueada' as const, motivo })
const cancelar = (motivo: string) => (e: Etapa) => ({ ...e, estado: 'cancelada' as const, motivo })

const MOTIVO_DO_PR_FECHADO = 'o PR foi fechado sem merge'

/** As externas que travaram antes desta regra (PR de sessão fechado) saem do Decidir do mesmo jeito. */
async function soltarSessoesFechadas(): Promise<void> {
  await db.etapaOperacional.updateMany({
    where: { externa: true, estado: 'bloqueada', motivo: MOTIVO_DO_PR_FECHADO },
    data: { estado: 'cancelada', motivo: MOTIVO_DA_SESSAO_FECHADA },
  })
}

async function avaliarUma(fonte: FonteGitHub, l: Linha, agora: Date): Promise<boolean> {
  const casa = PR.exec(l.prUrl ?? '')
  const head0 = l.headSha
  if (!casa || casa[1]!.toLowerCase() !== l.repositorio.nomeCompleto.toLowerCase()) {
    await aplicar(l.id, head0, 'pr_invalido', bloquear('o PR não é do repositório da etapa'), agora)
    return false
  }
  const numero = Number(casa[2])
  const ref: RefRepositorio = l.repositorio
  const pr = await fonte.lerPullRequestParaMerge(ref, numero)
  if (pr === null) {
    await aplicar(l.id, head0, 'pr_sumiu', bloquear('o PR não foi encontrado no GitHub'), agora)
    return false
  }
  if (pr.head !== l.headSha) {
    // head novo: evidências antigas não valem; o próximo pegarTarefa oferece verificar no SHA novo
    await db.etapaOperacional.updateMany({
      where: { id: l.id, estado: 'aguardando_gates' },
      data: { headSha: pr.head },
    })
  }
  if (pr.estado === 'MERGEADO') {
    return aplicar(l.id, pr.head, 'mergeado', confirmarMerge, agora)
  }
  if (pr.estado === 'FECHADO') {
    // PR de sessão fechado: quem fechou desistiu dele; não há o que o dono decidir (a etapa sai, sem cartão)
    await aplicar(
      l.id,
      pr.head,
      'fechado',
      l.externa ? cancelar(MOTIVO_DA_SESSAO_FECHADA) : bloquear(MOTIVO_DO_PR_FECHADO),
      agora,
    )
    return false
  }
  if (pr.emConflito === true) {
    // o GitHub já sabe que o PR tem conflito com a base: o agente resolve antes de gastar verificação e revisão
    await sairDaFilaDaEtapa(l.id, 'conflito com o main')
    await aplicar(l.id, pr.head, 'nao_mergeavel', (e) => aplicarConflitoComABase(e), agora)
    return false
  }
  const [checks, status] = await Promise.all([
    fonte.listarChecks(ref, pr.head),
    fonte.lerStatusCombinado(ref, pr.head),
  ])
  const doHead = (tipo: string) =>
    l.evidencias.find((e) => e.tipo === tipo && e.sha === pr.head)?.dados ?? null
  const doPlanoMestre = l.revisao.aprovadaPelaPolitica && l.revisao.politica === 'plano_mestre'
  const r = decidirGates({
    head: pr.head,
    ci: estadoDoCi(resumirChecks(checks), status),
    verificacao: verificacaoDoGate(
      doHead('verificacao') as { codigo: number; saida?: unknown } | null,
    ),
    revisao: doHead('revisao') as { resultado: string } | null,
    arquivos: pr.arquivos,
    aprovadaPelaPolitica: l.revisao.aprovadaPelaPolitica,
    // a política do plano mestre aprova o sensível que ele declarou (E14b)
    tocaDoPlanoMestre: doPlanoMestre
      ? (lerEscopoDoPlano(l.revisao.plano.demanda.escopoDoPlano)?.toca ?? null)
      : null,
  })
  if (r.decisao === 'aguardar') return false
  const verificacao = doHead('verificacao') as { codigo?: number; saida?: unknown } | null
  if (
    r.decisao === 'corrigir' &&
    typeof verificacao?.saida === 'string' &&
    verificacao.saida.startsWith(PREFIXO_DO_CONFLITO_COM_O_MAIN)
  ) {
    // a verificação juntou o main e deu conflito: é o mesmo caso do merge recusado (não gasta correção)
    await sairDaFilaDaEtapa(l.id, 'conflito com o main')
    await aplicar(l.id, pr.head, 'nao_mergeavel', (e) => aplicarConflitoComABase(e), agora)
    return false
  }
  if (r.decisao === 'corrigir' || r.decisao === 'humano') {
    await aplicar(
      l.id,
      pr.head,
      r.decisao,
      (e) => aplicarDecisaoDeGate(e, r.decisao, r.motivos),
      agora,
      {},
      // só quando quem reprovou foi a revisão (verificação verde): o alcance cresce com o que ela apontou
      r.decisao === 'corrigir' && (verificacao === null || verificacao.codigo === 0)
        ? arquivosQueARevisaoPede(
            doHead('revisao') as { resultado?: unknown; achados?: unknown } | null,
            l.arquivos,
          )
        : [],
    )
    return false
  }
  // mudança no meio do caminho: versão aprovada depois que tirou ou refez a etapa (a linha não foi
  // aproveitada) não deixa o PR entrar; versão pendente que a redefine segura o merge até a aprovação
  const mudanca = await seguradaPelaMudanca(l.revisaoId, l.chave)
  if (mudanca === 'segurada') {
    // segurada até a nova aprovação: não ocupa a vez do repositório (pode levar dias)
    await sairDaFilaDaEtapa(l.id, 'segurada pela versão pendente do plano')
    return false
  }
  if (mudanca !== null) {
    await aplicar(
      l.id,
      pr.head,
      'superada',
      bloquear(`a versão ${mudanca.numero} do plano tirou ou refez esta etapa; o PR não entra`),
      agora,
    )
    return false
  }
  // F2a: o PR aprovado entra na fila do main; só o da vez de cada repositório mergeia, e só sobre o main
  // que a verificação usou (o main andou: a verificação velha sai e o PR é verificado de novo)
  const item = await entrarNaFila(l.id, l.repositorioId, numero, l.prUrl!, pr.head, l.externa)
  if (item.estado !== 'na_vez') return false
  const main = await fonte.lerCabecaDoBranchPadrao(ref)
  const naVez = decidirNaVez({
    headDoPr: pr.head,
    headDoItem: item.headSha,
    estadoDoPr: pr.estado,
    mainAtual: main.sha,
    verificacao: verificacaoDoGate(
      doHead('verificacao') as { codigo: number; shaBase?: string } | null,
    ),
  })
  if (naVez === 'reverificar') {
    await db.evidenciaDaEtapa.deleteMany({
      where: { etapaId: l.id, tipo: 'verificacao', sha: pr.head },
    })
    return false
  }
  if (naVez !== 'mergear') {
    if (naVez !== 'aguardar')
      await sairDaFila(item.id, naVez === 'devolver' ? 'devolvido' : 'cancelado', naVez)
    return false
  }
  await gravarSelo(fonte, ref, pr.head, l.id)
  const merge = await fonte.mergearPullRequest(ref, numero, pr.head)
  if (merge.resultado === 'mergeado') {
    const auditoria =
      r.sensiveisDeclarados.length > 0 ? { sensiveisDeclarados: r.sensiveisDeclarados } : {}
    await sairDaFila(item.id, 'mergeado', null)
    await comentarObservacoesDaRevisao(fonte, ref, numero, l.id, pr.head)
    return aplicar(l.id, pr.head, 'mergeado', confirmarMerge, agora, auditoria)
  }
  if (merge.motivo === 'nao_mergeavel') {
    // a base andou: o agente atualiza o branch e resolve (o worker junta a base antes de rodá-lo)
    await sairDaFila(item.id, 'devolvido', 'nao_mergeavel')
    await aplicar(l.id, pr.head, 'nao_mergeavel', (e) => aplicarConflitoComABase(e), agora)
  }
  return false // head_mudou: o próximo ciclo avalia o SHA novo
}

/** O comentário com as observações de uma revisão que aprovou (a partir da terceira rodada, melhoria não reprova). */
export function comentarioDasObservacoes(achados: unknown): string | null {
  if (!Array.isArray(achados)) return null
  const linhas = achados
    .map((a) => {
      const x = (typeof a === 'object' && a !== null ? a : {}) as Record<string, unknown>
      const motivo =
        typeof x.motivo === 'string' ? x.motivo.trim().replace(/^Observação:\s*/i, '') : ''
      const arquivo = typeof x.arquivo === 'string' ? x.arquivo.trim() : ''
      return motivo === '' ? null : `- ${arquivo ? `\`${arquivo}\`: ` : ''}${motivo}`
    })
    .filter((l): l is string => l !== null)
  if (linhas.length === 0) return null
  const texto = `A revisão aprovou este PR e deixou observações que não seguraram o merge:\n\n${linhas.join('\n')}`
  return texto.slice(0, 6000)
}

/** Depois do merge: as observações do revisor ficam no PR. Uma falha aqui não muda nada do merge. */
async function comentarObservacoesDaRevisao(
  fonte: FonteGitHub,
  ref: RefRepositorio,
  numero: number,
  etapaId: string,
  sha: string,
) {
  try {
    const revisao = await db.evidenciaDaEtapa.findUnique({
      where: { etapaId_tipo_sha: { etapaId, tipo: 'revisao', sha } },
      select: { dados: true },
    })
    const dados = revisao?.dados as { resultado?: unknown; achados?: unknown } | null | undefined
    if (dados?.resultado !== 'aprovado') return
    const comentario = comentarioDasObservacoes(dados.achados)
    if (comentario !== null) await fonte.comentarNoPr(ref, numero, comentario)
  } catch (erro) {
    log.warn(
      { etapaId, erro: resumirErroParaLog(erro) },
      'gates: falha ao comentar as observações da revisão',
    )
  }
}

/**
 * F2b: o status `fabrica/fila` no head, logo antes do merge (o ruleset do repositório o exige). Uma falha não
 * impede o merge: sem ruleset ele passa; com ruleset o GitHub recusa e o item volta na próxima rodada.
 */
async function gravarSelo(fonte: FonteGitHub, ref: RefRepositorio, sha: string, etapaId: string) {
  try {
    await fonte.gravarStatus(
      ref,
      sha,
      SELO_DA_FILA.estado,
      SELO_DA_FILA.contexto,
      SELO_DA_FILA.descricao,
    )
  } catch (erro) {
    log.warn({ etapaId, erro: resumirErroParaLog(erro) }, 'gates: falha ao gravar o selo da fila')
  }
}

/** Começo da saída da verificação quando o PR tem conflito com o main (`fabrica/worker/gates_do_pr.py`). */
export const PREFIXO_DO_CONFLITO_COM_O_MAIN = 'o PR tem conflito com o main'

async function sairDaFilaDaEtapa(etapaId: string, motivo: string) {
  await db.itemDaFila.updateMany({
    where: { etapaId, estado: { in: ['aguardando', 'na_vez'] } },
    data: { estado: 'cancelado', motivo },
  })
}

const TRAVA_DA_FILA = Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('fabrica-fila-do-main'))`

/** Põe o PR da etapa na fila (um item aberto por etapa) e promove o da vez do repositório. */
async function entrarNaFila(
  etapaId: string,
  repositorioId: string,
  prNumero: number,
  prUrl: string,
  headSha: string,
  externa: boolean,
): Promise<{ id: string; estado: string; headSha: string }> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_FILA)
    const aberto = await tx.itemDaFila.findFirst({
      where: { etapaId, estado: { in: ['aguardando', 'na_vez'] } },
    })
    if (aberto && aberto.headSha !== headSha) {
      await tx.itemDaFila.update({
        where: { id: aberto.id },
        data: { estado: 'cancelado', motivo: 'head mudou' },
      })
    }
    if (!aberto || aberto.headSha !== headSha) {
      await tx.itemDaFila.create({
        data: {
          repositorioId,
          prNumero,
          prUrl,
          etapaId,
          headSha,
          origem: externa ? 'sessao' : 'etapa',
        },
      })
    }
    await promoverNaFila(tx, repositorioId)
    return tx.itemDaFila.findFirstOrThrow({
      where: { etapaId, estado: { in: ['aguardando', 'na_vez'] } },
      select: { id: true, estado: true, headSha: true },
    })
  })
}

async function promoverNaFila(tx: Prisma.TransactionClient, repositorioId: string) {
  const itens = await tx.itemDaFila.findMany({
    where: { repositorioId, estado: { in: ['aguardando', 'na_vez'] } },
    select: { id: true, repositorioId: true, estado: true, entrouEm: true },
  })
  const ids = promover(itens)
  if (ids.length > 0) {
    await tx.itemDaFila.updateMany({ where: { id: { in: ids } }, data: { estado: 'na_vez' } })
  }
}

async function sairDaFila(
  id: string,
  estado: 'mergeado' | 'devolvido' | 'cancelado',
  motivo: string | null,
) {
  await db.itemDaFila.updateMany({
    where: { id, estado: { in: ['aguardando', 'na_vez'] } },
    data: { estado, motivo },
  })
}

/**
 * Item aberto cuja etapa saiu dos gates (correção, trava, merge por fora) ou mudou de head não segura a fila
 * do repositório: sai como cancelado, e o próximo da fila é promovido.
 */
export async function limparFila(): Promise<number> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_FILA)
    const abertos = await tx.itemDaFila.findMany({
      // o PR de sessão também tem etapa (externa, F2b)
      where: { estado: { in: ['aguardando', 'na_vez'] }, etapaId: { not: null } },
      select: {
        id: true,
        repositorioId: true,
        headSha: true,
        etapa: { select: { estado: true, headSha: true } },
      },
    })
    const velhos = abertos.filter(
      (i) => !i.etapa || i.etapa.estado !== 'aguardando_gates' || i.etapa.headSha !== i.headSha,
    )
    if (velhos.length === 0) return 0
    await tx.itemDaFila.updateMany({
      where: { id: { in: velhos.map((i) => i.id) } },
      data: { estado: 'cancelado', motivo: 'a etapa saiu dos gates' },
    })
    for (const repositorioId of new Set(velhos.map((i) => i.repositorioId))) {
      await promoverNaFila(tx, repositorioId)
    }
    return velhos.length
  })
}

/**
 * `{ numero }`: uma versão aprovada depois da desta etapa a deixou de fora (tirou ou refez).
 * `'segurada'`: a versão pendente mais nova (validada ou criticada) a tira ou redefine. `null`: pode seguir.
 */
async function seguradaPelaMudanca(
  revisaoId: string,
  chave: string,
): Promise<{ numero: number } | 'segurada' | null> {
  const revisao = await db.revisaoDoPlano.findUniqueOrThrow({
    where: { id: revisaoId },
    select: {
      planoId: true,
      numero: true,
      etapas: {
        select: {
          chave: true,
          tipo: true,
          papel: true,
          instrucoes: true,
          verificacao: true,
          repositorioId: true,
          arquivos: true,
          dependeDe: true,
          prioridade: true,
        },
      },
    },
  })
  // aprovação mais nova: a etapa aproveitada teria passado para ela; continuar aqui é ter ficado de fora
  const superada = await db.revisaoDoPlano.findFirst({
    where: { planoId: revisao.planoId, numero: { gt: revisao.numero }, aprovadaEm: { not: null } },
    orderBy: { numero: 'desc' },
    select: { numero: true },
  })
  if (superada) return { numero: superada.numero }
  const pendente = await db.revisaoDoPlano.findFirst({
    where: {
      planoId: revisao.planoId,
      numero: { gt: revisao.numero },
      estado: { in: ['validada', 'criticada'] },
    },
    orderBy: { numero: 'desc' },
    select: { etapasPropostas: true },
  })
  if (!pendente || !Array.isArray(pendente.etapasPropostas)) return null
  const aprovadas = revisao.etapas.map((e) => ({ ...e, tipo: e.tipo as TipoDaEtapa }))
  return afetadasPelaPendente(
    aprovadas,
    pendente.etapasPropostas as unknown as DefinicaoDaEtapa[],
  ).has(chave)
    ? 'segurada'
    : null
}

export async function avaliarEtapasEmGates(
  fonte: FonteGitHub | null,
  agora: Date,
): Promise<{ avaliadas: number; mergeadas: number }> {
  if (fonte === null) return { avaliadas: 0, mergeadas: 0 }
  try {
    await soltarSessoesFechadas()
  } catch (erro) {
    log.warn({ erro: resumirErroParaLog(erro) }, 'gates: falha ao soltar as sessões fechadas')
  }
  try {
    await limparFila()
  } catch (erro) {
    log.warn({ erro: resumirErroParaLog(erro) }, 'gates: falha ao limpar a fila do main')
  }
  try {
    await fecharPrsOrfaos(fonte, agora)
  } catch (erro) {
    log.warn({ erro: resumirErroParaLog(erro) }, 'gates: falha ao fechar PRs órfãos')
  }
  const etapas = await db.etapaOperacional.findMany({
    // demanda encerrada não mergeia mais nada (o ciclo cancela a etapa e fecha o PR)
    where: {
      estado: 'aguardando_gates',
      prUrl: { not: null },
      revisao: { plano: { demanda: { encerrada: null } } },
    },
    orderBy: { atualizadaEm: 'asc' },
    include: {
      repositorio: { select: { githubId: true, instalacaoId: true, nomeCompleto: true } },
      evidencias: { select: { tipo: true, sha: true, dados: true } },
      revisao: {
        select: {
          aprovadaPelaPolitica: true,
          politica: true,
          plano: { select: { demanda: { select: { escopoDoPlano: true } } } },
        },
      },
    },
  })
  let mergeadas = 0
  for (const l of etapas) {
    try {
      if (await avaliarUma(fonte, l, agora)) mergeadas++
    } catch (erro) {
      // uma etapa com problema no GitHub não segura as outras
      log.warn({ etapaId: l.id, erro: resumirErroParaLog(erro) }, 'gates: falha ao avaliar a etapa')
    }
  }
  try {
    await devolverOsParadosEmConflito(fonte, agora)
  } catch (erro) {
    log.warn({ erro: resumirErroParaLog(erro) }, 'gates: falha ao devolver os PRs em conflito')
  }
  // F2b: o PR de sessão reprovado nesta rodada já sai com o comentário (antes de a sessão pôr o rótulo de novo)
  try {
    await tirarDaFilaOsReprovados(fonte, agora)
  } catch (erro) {
    log.warn({ erro: resumirErroParaLog(erro) }, 'gates: falha ao tirar da fila os PRs de sessão')
  }
  return { avaliadas: etapas.length, mergeadas }
}

const SUPERADA = /^a versão (\d+) do plano tirou ou refez esta etapa/

/** O comentário do PR que não entra; null quando a etapa parou por outro motivo (o PR fica aberto). */
export function comentarioDoPrOrfao(estado: string, motivo: string | null): string | null {
  if (estado === 'cancelada') return 'Etapa cancelada; este PR não entra.'
  const superada = estado === 'bloqueada' ? SUPERADA.exec(motivo ?? '') : null
  return superada ? `Substituído pela versão ${superada[1]} do plano; este PR não entra.` : null
}

/**
 * F2a: PR de etapa cancelada ou superada é fechado, uma vez só (evento `pr_fechado:<etapa>`). O PR de sessão
 * (externa, F2b) nunca: ele é da sessão, que corrige e põe o rótulo de novo.
 */
async function fecharPrsOrfaos(fonte: FonteGitHub, agora: Date): Promise<void> {
  const candidatas = await db.etapaOperacional.findMany({
    where: { prUrl: { not: null }, estado: { in: ['cancelada', 'bloqueada'] }, externa: false },
    select: {
      id: true,
      estado: true,
      motivo: true,
      prUrl: true,
      repositorio: { select: { githubId: true, instalacaoId: true, nomeCompleto: true } },
    },
  })
  for (const e of candidatas) {
    const comentario = comentarioDoPrOrfao(e.estado, e.motivo)
    const casa = PR.exec(e.prUrl ?? '')
    if (!comentario || !casa) continue
    const idExterno = `pr_fechado:${e.id}`
    if (await db.eventoOperacional.findUnique({ where: { idExterno } })) continue
    // uma tentativa só: PR que já não está aberto (merge ou fechamento à mão) não recebe comentário, e uma
    // falha não repete o comentário a cada ciclo
    let resultado: string
    try {
      const pr = await fonte.lerPullRequestParaMerge(e.repositorio, Number(casa[2]))
      if (pr?.estado === 'ABERTO') {
        await fonte.comentarEFecharIssue(e.repositorio, Number(casa[2]), comentario, {
          jaComentado: false,
        })
        resultado = 'fechado'
      } else {
        resultado = pr ? `ja_${pr.estado.toLowerCase()}` : 'sumiu'
      }
    } catch (erro) {
      resultado = 'falhou'
      log.warn(
        { etapaId: e.id, erro: resumirErroParaLog(erro) },
        'gates: falha ao fechar o PR órfão',
      )
    }
    await db.eventoOperacional.createMany({
      data: [
        {
          idExterno,
          entidade: 'etapa',
          entidadeId: e.id,
          tipo: 'pr_fechado',
          origem: 'flow',
          dados: { prUrl: e.prUrl, comentario, resultado } as Prisma.InputJsonValue,
          em: agora,
        },
      ],
      skipDuplicates: true,
    })
  }
}

/** O comentário no PR de sessão reprovado. */
export const comentarioDaSaida = (motivos: string, pedido: string | null = null) =>
  `Saiu da fila: ${motivos}.${
    // a Fábrica desistiu da correção: o que a revisão tinha pedido vai junto, para a sessão saber o que falta
    pedido?.trim() && motivos.startsWith('a Fábrica tentou corrigir')
      ? ` O que a revisão pediu: ${pedido.trim()}.`
      : ''
  } Corrija e ponha o rótulo fila de novo.`

/**
 * F2b: o PR de sessão reprovado (etapa externa cancelada pelos gates) recebe o comentário com os motivos e perde
 * o rótulo `fila`, uma vez por head (evento `pr_saiu_da_fila:<etapa>:<head>`). O PR fica aberto: é da sessão.
 */
const INCLUDE_DA_PARADA = {
  repositorio: { select: { githubId: true, instalacaoId: true, nomeCompleto: true } },
  evidencias: { select: { tipo: true, sha: true, dados: true } },
  revisao: {
    select: {
      aprovadaPelaPolitica: true,
      politica: true,
      plano: { select: { demanda: { select: { escopoDoPlano: true } } } },
    },
  },
} as const

const PARADA_COM_PR = {
  estado: 'bloqueada',
  prUrl: { not: null },
  // no teto de falhas técnicas a etapa nunca volta: nem lê o PR no GitHub
  falhasTecnicas: { lt: LIMITES_PADRAO.maxFalhasTecnicas - 1 },
  revisao: { estado: 'aprovada', plano: { demanda: { encerrada: null } } },
} as const

/** A etapa mudou entre a leitura e a escrita: desfaz o evento e deixa para o próximo ciclo. */
class SemMudanca extends Error {}

/** Devolve ao agente a etapa parada cujo PR (já lido, em conflito no `head`) é este; uma vez por head. */
async function devolverAParada(l: Linha, head: string, agora: Date): Promise<boolean> {
  const nova = devolverPorConflito(paraEtapa(l))
  if (nova.estado !== 'pendente') return false
  try {
    return await db.$transaction(async (tx) => {
      const { count } = await tx.eventoOperacional.createMany({
        data: [
          {
            idExterno: `conflito_devolvido:${l.id}:${head}`,
            entidade: 'etapa',
            entidadeId: l.id,
            tipo: 'conflito_devolvido',
            origem: 'flow',
            dados: { head, motivoAnterior: l.motivo } as Prisma.InputJsonValue,
            em: agora,
          },
        ],
        skipDuplicates: true,
      })
      if (count === 0) return false
      // só se nada mudou desde a leitura (o dono pode ter agido no Decidir neste meio tempo)
      const r = await tx.etapaOperacional.updateMany({
        where: { id: l.id, estado: 'bloqueada', motivo: l.motivo },
        data: {
          estado: 'pendente',
          motivo: nova.motivo,
          pedidoDeCorrecao: nova.motivo,
          falhasTecnicas: nova.falhasTecnicas,
        },
      })
      if (r.count === 0) throw new SemMudanca()
      return true
    })
  } catch (erro) {
    if (erro instanceof SemMudanca) return false
    throw erro
  }
}

/**
 * Etapa parada no Decidir (bloqueada, com PR aberto) cujo PR ficou em conflito com a base: volta ao agente resolver,
 * sem aparecer para o dono (06/12/2026: "ele tem que resolver o conflito, não eu"). Uma vez por head: se o agente
 * não conseguir, a etapa não fica voltando no mesmo commit. Depois do conflito resolvido ela passa de novo pela
 * verificação e pela revisão; se ainda precisar do dono, volta ao Decidir já sem conflito.
 */
export async function devolverOsParadosEmConflito(
  fonte: FonteGitHub,
  agora: Date,
): Promise<number> {
  const paradas = await db.etapaOperacional.findMany({
    where: PARADA_COM_PR,
    include: INCLUDE_DA_PARADA,
  })
  let devolvidas = 0
  for (const l of paradas) {
    const casa = PR.exec(l.prUrl ?? '')
    if (!casa || casa[1]!.toLowerCase() !== l.repositorio.nomeCompleto.toLowerCase()) continue
    try {
      const pr = await fonte.lerPullRequestParaMerge(l.repositorio, Number(casa[2]))
      if (pr === null || pr.estado !== 'ABERTO' || pr.emConflito !== true) continue
      if (await devolverAParada(l, pr.head, agora)) devolvidas++
    } catch (erro) {
      log.warn(
        { etapaId: l.id, erro: resumirErroParaLog(erro) },
        'gates: falha ao devolver o PR em conflito',
      )
    }
  }
  return devolvidas
}

/**
 * O Decidir tentou mergear e o GitHub recusou por conflito: a etapa parada deste PR volta ao agente resolver.
 * `true` quando alguma etapa voltou (o Decidir avisa que o PR foi à Fábrica, em vez de mostrar o erro do GitHub).
 */
export async function devolverPrEmConflito(
  prUrl: string,
  head: string,
  agora: Date,
): Promise<boolean> {
  const paradas = await db.etapaOperacional.findMany({
    where: { ...PARADA_COM_PR, prUrl },
    include: INCLUDE_DA_PARADA,
  })
  let alguma = false
  for (const l of paradas) if (await devolverAParada(l, head, agora)) alguma = true
  return alguma
}

async function tirarDaFilaOsReprovados(fonte: FonteGitHub, agora: Date): Promise<void> {
  const reprovadas = await db.etapaOperacional.findMany({
    where: {
      externa: true,
      estado: 'cancelada',
      prUrl: { not: null },
      motivo: { startsWith: PREFIXO_DA_EXTERNA_REPROVADA },
    },
    select: {
      id: true,
      motivo: true,
      pedidoDeCorrecao: true,
      prUrl: true,
      headSha: true,
      repositorio: { select: { githubId: true, instalacaoId: true, nomeCompleto: true } },
    },
  })
  for (const e of reprovadas) {
    const casa = PR.exec(e.prUrl ?? '')
    if (!casa) continue
    const idExterno = `pr_saiu_da_fila:${e.id}:${e.headSha ?? 'sem-head'}`
    // uma tentativa só: o evento vem antes, e uma falha no GitHub não repete o comentário a cada ciclo
    const { count } = await db.eventoOperacional.createMany({
      data: [
        {
          idExterno,
          entidade: 'etapa',
          entidadeId: e.id,
          tipo: 'pr_saiu_da_fila',
          origem: 'flow',
          dados: { prUrl: e.prUrl, motivo: e.motivo } as Prisma.InputJsonValue,
          em: agora,
        },
      ],
      skipDuplicates: true,
    })
    if (count === 0) continue
    const numero = Number(casa[2])
    const motivos = (e.motivo ?? '').slice(PREFIXO_DA_EXTERNA_REPROVADA.length)
    try {
      await fonte.comentarNoPr(
        e.repositorio,
        numero,
        comentarioDaSaida(motivos, e.pedidoDeCorrecao),
      )
      await fonte.removerRotulo(e.repositorio, numero, ROTULO_DA_FILA)
    } catch (erro) {
      log.warn(
        { etapaId: e.id, erro: resumirErroParaLog(erro) },
        'gates: falha ao tirar da fila o PR de sessão',
      )
    }
  }
}
