/**
 * F2b da esteira: o PR aberto por uma sessão do Claude com o rótulo `fila` entra na fila do main como os da
 * Fábrica. Ele vira uma demanda de origem `sessao` com um plano de uma etapa só, `externa`, já nos gates com o
 * head do PR; o avaliador faz o resto (verificar sobre o main, revisar, fila, merge pela App).
 *
 * Idempotência: o evento `sessao_na_fila:<repo>#<numero>:<head>` marca o head já recebido (ou recusado por
 * falta de `verificacaoDaSessao`), então o ciclo de 30 s nunca duplica a demanda nem o comentário.
 */
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { abrirDemanda } from '@/modules/demandas/service'
import type { FonteGitHub, PrComRotulo, RefRepositorio } from '@/modules/github/fonte'
import { resumirErroParaLog } from '@/modules/github/model'
import { filaMecanicaHabilitada, POLITICA_DA_FILA_MECANICA } from './fila-do-main'
import { verificacaoPorPr } from './gates-da-etapa'
import { hashDoPlano } from './plano'
import type { EtapaDoPlano } from './service'

export const ROTULO_DA_FILA = 'fila'
/**
 * D89 (dono, 07/12/2026): o PR que a sessão já revisou entra direto, sem o revisor da Fábrica ("tô querendo subir
 * uns trem rápido que a sessão já revisou e tem que ficar demorando"). O rótulo `fila-direta` grava a revisão
 * como aprovada pela sessão no head do PR; o resto da fila continua valendo (conflito com o main, arquivo
 * protegido que só o dono libera, merge pela App).
 *
 * D100 (dono, 16/12/2026: "não quero que a fila teste tudo, só que organize a ordem das coisas e deixa subir
 * sozinho"): no `fila-direta` o CI não segura nem reprova. O rótulo `fila` continua esperando o CI verde.
 */
export const ROTULO_DIRETO = 'fila-direta'
/** A evidência de revisão que o rótulo direto grava (o gate lê `resultado`; `origem` fica para a auditoria). */
export const REVISAO_DA_SESSAO = { resultado: 'aprovado', achados: [], origem: 'sessao' } as const
export const COMENTARIO_DE_ENTRADA_DIRETA =
  'Entrou na fila da Fábrica pelo rótulo `fila-direta`: a sessão já revisou, então vai direto ao merge, sem esperar o CI.'
export const CHAVE_DA_ETAPA_DA_SESSAO = 'pr-da-sessao'
export const COMENTARIO_DE_ENTRADA =
  'Entrou na fila da Fábrica: verificação, revisão e merge pela fila.'
export const COMENTARIO_SEM_VERIFICACAO =
  'Este repositório não tem `verificacaoDaSessao` em .fabrica/config.json; o PR não entra na fila.'
export const COMENTARIO_CONFIG_INVALIDA =
  'O .fabrica/config.json do repositório está inválido; o PR não entra na fila.'

const CONFIG_DA_FABRICA = '.fabrica/config.json'
const LIMITE_DAS_INSTRUCOES = 4000
/** A etapa externa nesses estados nasce de novo com um head novo (a sessão corrigiu e pôs o rótulo). */
const REABRE: readonly string[] = ['cancelada', 'bloqueada', 'pendente']

/**
 * A etapa externa anterior segura o PR: na fila (o avaliador cuida do head novo), já mergeada, ou parada no mesmo
 * head que o gate julgou (um push durante a fila muda o head sem evento de entrada; reabrir apagaria o juízo).
 */
export const seguraOPr = (
  e: { estado: string; headSha: string | null; correcoes?: number } | null,
  head: string,
) =>
  e !== null &&
  (!REABRE.includes(e.estado) ||
    e.headSha === head ||
    // a Fábrica está corrigindo o PR (o push dela ou da sessão muda o head): nascer de novo zeraria o teto de
    // correções e repetiria o comentário de entrada
    (e.estado === 'pendente' && (e.correcoes ?? 0) > 0))

/** O comando de `verificacaoDaSessao` no config da base, ou o comentário de por que o PR não entra. */
export function verificacaoDaSessao(
  config: string | null,
): { comando: string } | { recusa: string } {
  // sem verificação por PR (D86), qualquer repositório entra na fila: o comando só é exigido quando ela vale
  const semComando = (): { comando: string } | { recusa: string } =>
    verificacaoPorPr() ? { recusa: COMENTARIO_SEM_VERIFICACAO } : { comando: 'true' }
  if (config === null) return semComando()
  let lido: unknown
  try {
    lido = JSON.parse(config)
  } catch {
    return { recusa: COMENTARIO_CONFIG_INVALIDA }
  }
  if (typeof lido !== 'object' || lido === null || Array.isArray(lido)) {
    return { recusa: COMENTARIO_CONFIG_INVALIDA }
  }
  const valor = (lido as { verificacaoDaSessao?: unknown }).verificacaoDaSessao
  return typeof valor === 'string' && valor.trim() !== '' ? { comando: valor.trim() } : semComando()
}

/** O pedido que a revisão recebe: o título e a descrição do PR. */
function instrucoesDoPr(pr: PrComRotulo): string {
  return `PR de sessão: ${pr.titulo}\n\n${pr.corpo}`.trim().slice(0, LIMITE_DAS_INSTRUCOES)
}

/** Lê os PRs com o rótulo nos repositórios v2 do catálogo e põe na fila os que ainda não estão. */
export async function receberPrsDeSessao(
  fonte: FonteGitHub | null,
  agora: Date,
): Promise<{ entraram: number }> {
  if (fonte === null) return { entraram: 0 }
  const repositorios = await db.repositorioGitHub.findMany({
    where: { removidoDaInstalacaoEm: null, projeto: { motorPadrao: 'v2' } },
    select: {
      id: true,
      githubId: true,
      instalacaoId: true,
      nomeCompleto: true,
      projetoId: true,
    },
  })
  let entraram = 0
  for (const repo of repositorios) {
    try {
      // de fork, a Fábrica não busca a branch; o rascunho espera (o rótulo fica)
      const entra = (pr: PrComRotulo) => pr.doProprioRepositorio && !pr.rascunho
      const diretos = (await fonte.listarPrsComRotulo(repo, ROTULO_DIRETO)).filter(entra)
      const numerosDiretos = new Set(diretos.map((pr) => pr.numero))
      const mecanica = filaMecanicaHabilitada(repo.nomeCompleto)
      const comuns = (await fonte.listarPrsComRotulo(repo, ROTULO_DA_FILA)).filter(
        (pr) => entra(pr) && !numerosDiretos.has(pr.numero),
      )
      const prs = [...diretos, ...comuns]
      if (prs.length === 0) continue
      const padrao = await fonte.lerCabecaDoBranchPadrao(repo)
      for (const pr of prs) {
        if (pr.base !== padrao.branch) continue
        const direto = numerosDiretos.has(pr.numero)
        try {
          if (await receberUm(fonte, repo, repo.projetoId!, pr, agora, direto, mecanica)) entraram++
          if (direto) {
            await retomarAParadaSoPorCi(pr)
            await aprovarPelaSessao(pr)
          }
        } catch (erro) {
          log.warn(
            { pr: pr.urlHtml, erro: resumirErroParaLog(erro) },
            'fila de sessão: falha ao receber o PR',
          )
        }
      }
    } catch (erro) {
      log.warn(
        { repositorio: repo.nomeCompleto, erro: resumirErroParaLog(erro) },
        'fila de sessão: falha ao listar os PRs com o rótulo',
      )
    }
  }
  return { entraram }
}

/** D100: o PR direto que esperava correção só por CI vermelho volta aos gates, onde o CI já não segura. */
async function retomarAParadaSoPorCi(pr: PrComRotulo): Promise<void> {
  await db.etapaOperacional.updateMany({
    where: {
      externa: true,
      prUrl: pr.urlHtml,
      estado: 'pendente',
      motivo: 'CI vermelho',
      revisao: { OR: [{ politica: null }, { politica: { not: POLITICA_DA_FILA_MECANICA } }] },
    },
    data: {
      estado: 'aguardando_gates',
      headSha: pr.head,
      branch: pr.branch,
      motivo: null,
      pedidoDeCorrecao: null,
      proximaTentativaEm: null,
    },
  })
}

/**
 * O PR direto: a etapa dele que está nos gates, no head atual do PR, ganha a revisão aprovada pela sessão (uma
 * vez por head). Um push novo com o rótulo ainda lá é aprovado de novo no ciclo seguinte.
 */
async function aprovarPelaSessao(pr: PrComRotulo): Promise<void> {
  const etapa = await db.etapaOperacional.findFirst({
    where: {
      externa: true,
      prUrl: pr.urlHtml,
      estado: 'aguardando_gates',
      headSha: pr.head,
      revisao: { OR: [{ politica: null }, { politica: { not: POLITICA_DA_FILA_MECANICA } }] },
    },
    orderBy: { criadaEm: 'desc' },
    select: { id: true },
  })
  if (etapa === null) return
  await db.evidenciaDaEtapa.createMany({
    data: [{ etapaId: etapa.id, tipo: 'revisao', sha: pr.head, dados: REVISAO_DA_SESSAO }],
    skipDuplicates: true,
  })
}

const idDoEvento = (repo: string, pr: PrComRotulo) =>
  `sessao_na_fila:${repo}#${pr.numero}:${pr.head}`

async function receberUm(
  fonte: FonteGitHub,
  repo: RefRepositorio & { id: string },
  projetoId: string,
  pr: PrComRotulo,
  agora: Date,
  direto = false,
  habilitada = false,
): Promise<boolean> {
  const idExterno = idDoEvento(repo.nomeCompleto, pr)
  if (await db.eventoOperacional.findUnique({ where: { idExterno } })) return false
  const anterior = await db.etapaOperacional.findFirst({
    where: { externa: true, prUrl: pr.urlHtml },
    orderBy: { criadaEm: 'desc' },
    select: {
      estado: true,
      headSha: true,
      correcoes: true,
      revisao: { select: { politica: true } },
    },
  })
  if (seguraOPr(anterior, pr.head)) return false
  // Conservar a autoridade já atribuída. O piloto admite PRs novos apenas com fila-direta.
  const prontoParaAFila = async () => {
    const estado = await fonte.lerEstadoDoPrNaFila?.(repo, pr.numero)
    return (
      !!estado && estado.naFila && estado.aprovado && !estado.rascunho && estado.head === pr.head
    )
  }
  let mecanica: boolean
  if (anterior) {
    mecanica = anterior.revisao.politica === POLITICA_DA_FILA_MECANICA
    if (mecanica && (!habilitada || !direto || !(await prontoParaAFila()))) return false
  } else {
    // PR novo: o fila-direta aprovado entra na fila mecânica; o fila-direta ainda sem aprovação espera por ela
    // (não cai no motor legado, que dispensaria a aprovação); só o rótulo fila segue no motor legado
    mecanica = habilitada && direto
    if (mecanica && !(await prontoParaAFila())) return false
  }

  const lida = mecanica
    ? { comando: '' }
    : verificacaoDaSessao(await fonte.lerArquivo(repo, CONFIG_DA_FABRICA))
  if ('recusa' in lida) {
    // uma tentativa só por head: o evento vem antes, e uma falha no GitHub não repete o comentário
    const { count } = await db.eventoOperacional.createMany({
      data: [evento(idExterno, repo.id, 'sessao_sem_verificacao', pr, agora)],
      skipDuplicates: true,
    })
    if (count === 0) return false
    try {
      await fonte.comentarNoPr(repo, pr.numero, lida.recusa)
      await fonte.removerRotulo(repo, pr.numero, ROTULO_DA_FILA)
    } catch (erro) {
      log.warn(
        { pr: pr.urlHtml, erro: resumirErroParaLog(erro) },
        'fila de sessão: falha ao recusar o PR sem verificação',
      )
    }
    return false
  }

  const verificacao = lida.comando
  const entrou = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sessao-na-fila:${repo.nomeCompleto}#${pr.numero}`}))`
    const ultima = await tx.etapaOperacional.findFirst({
      where: { externa: true, prUrl: pr.urlHtml },
      orderBy: { criadaEm: 'desc' },
      select: {
        id: true,
        estado: true,
        headSha: true,
        correcoes: true,
        revisao: { select: { politica: true, plano: { select: { demanda: true } } } },
      },
    })
    if (seguraOPr(ultima, pr.head)) return false
    // A configuração muda só admissões novas. Uma demanda existente conserva seu motor.
    if (ultima && (ultima.revisao.politica === POLITICA_DA_FILA_MECANICA) !== mecanica) return false
    const { count } = await tx.eventoOperacional.createMany({
      data: [evento(idExterno, repo.id, 'sessao_na_fila', pr, agora)],
      skipDuplicates: true,
    })
    if (count === 0) return false
    // com a demanda travada e relida: quem a encerra no mesmo instante (sessão que saiu da fila) termina antes
    const idDaDemanda = ultima?.revisao.plano.demanda.id
    if (idDaDemanda) {
      await tx.$queryRaw`SELECT "id" FROM "Demanda" WHERE "id" = ${idDaDemanda} FOR UPDATE`
    }
    const demanda = idDaDemanda
      ? await tx.demanda.findUnique({
          where: { id: idDaDemanda },
          select: { encerrada: true, entregueEm: true },
        })
      : null
    if (ultima && demanda && demanda.encerrada === null && demanda.entregueEm === null) {
      // a mesma etapa nasce de novo, com o head novo e sem o que a tentativa anterior deixou
      await tx.etapaOperacional.update({
        where: { id: ultima.id },
        data: {
          estado: 'aguardando_gates',
          headSha: pr.head,
          branch: pr.branch,
          verificacao,
          instrucoes: instrucoesDoPr(pr),
          motivo: null,
          pedidoDeCorrecao: null,
          correcoes: 0,
          falhasTecnicas: 0,
          falhasDeAmbiente: 0,
          proximaTentativaEm: null,
        },
      })
      return true
    }
    await criarDemandaDaSessao(tx, repo.id, projetoId, pr, verificacao, agora, mecanica)
    return true
  })
  if (!entrou) return false
  try {
    await fonte.comentarNoPr(
      repo,
      pr.numero,
      mecanica
        ? 'PR aprovado no GitHub admitido na fila mecânica. A integração e os checks são do GitHub.'
        : direto
          ? COMENTARIO_DE_ENTRADA_DIRETA
          : COMENTARIO_DE_ENTRADA,
    )
  } catch (erro) {
    log.warn(
      { pr: pr.urlHtml, erro: resumirErroParaLog(erro) },
      'fila de sessão: falha ao comentar a entrada',
    )
  }
  return true
}

function evento(
  idExterno: string,
  repositorioId: string,
  tipo: string,
  pr: PrComRotulo,
  agora: Date,
): Prisma.EventoOperacionalCreateManyInput {
  return {
    idExterno,
    entidade: 'repositorio',
    entidadeId: repositorioId,
    tipo,
    origem: 'flow',
    dados: { prUrl: pr.urlHtml, head: pr.head, branch: pr.branch } as Prisma.InputJsonValue,
    em: agora,
  }
}

/**
 * Demanda de origem `sessao` com o plano já aprovado pela política e a etapa externa nos gates. O plano não
 * passa por `validarPlano`: o escopo `**` alcança os protegidos, e é de propósito (o PR é da sessão); os
 * protegidos e os sensíveis continuam valendo no gate, sobre os arquivos reais do PR.
 */
async function criarDemandaDaSessao(
  tx: Prisma.TransactionClient,
  repositorioId: string,
  projetoId: string,
  pr: PrComRotulo,
  verificacao: string,
  agora: Date,
  mecanica: boolean,
) {
  const { id: demandaId } = await abrirDemanda(
    tx,
    {
      projetoId,
      repositorioId,
      titulo: pr.titulo,
      descricao: pr.urlHtml,
      tipo: null,
      nivel: 'vai_sozinho',
      temTela: false,
      origem: 'sessao',
    },
    agora,
  )
  const etapa: EtapaDoPlano = {
    chave: CHAVE_DA_ETAPA_DA_SESSAO,
    tipo: 'implementacao',
    papel: 'engenheiro',
    instrucoes: instrucoesDoPr(pr),
    verificacao,
    repositorioId,
    arquivos: ['**'],
    dependeDe: [],
    prioridade: 0,
  }
  const conteudo = { objetivo: `PR de sessão: ${pr.titulo}`, origem: 'sessao', prUrl: pr.urlHtml }
  const plano = await tx.planoOperacional.create({ data: { demandaId }, select: { id: true } })
  const revisao = await tx.revisaoDoPlano.create({
    data: {
      planoId: plano.id,
      numero: 1,
      conteudo,
      etapasPropostas: [etapa] as unknown as Prisma.InputJsonValue,
      hash: hashDoPlano({ conteudo, etapas: [etapa] }),
      estado: 'aprovada',
      criadaEm: agora,
      aprovadaEm: agora,
      aprovadaPelaPolitica: true,
      politica: mecanica ? POLITICA_DA_FILA_MECANICA : 'vai_sozinho',
    },
    select: { id: true },
  })
  await tx.etapaOperacional.create({
    data: {
      ...etapa,
      revisaoId: revisao.id,
      externa: true,
      branch: pr.branch,
      prUrl: pr.urlHtml,
      headSha: pr.head,
      estado: 'aguardando_gates',
    },
  })
  await tx.demanda.update({ where: { id: demandaId }, data: { motor: 'v2' } })
}
