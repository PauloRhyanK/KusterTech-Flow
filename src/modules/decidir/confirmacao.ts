import {
  gravarModeloForcado,
  planejarModeloMaisForte,
} from '@/modules/fabrica-operacao/modelo-forte-service'
import { textoDaRetomadaDoMerge } from '@/modules/fabrica-operacao/etapas'
import { SELO_DA_FILA } from '@/modules/fabrica-operacao/fila-do-main'
import { devolverPrEmConflito } from '@/modules/fabrica-operacao/avaliador'
import {
  descartarParteQueNaoSai,
  dividirParteQueNaoSai,
} from '@/modules/fabrica-operacao/parte-que-nao-sai'
import { responderNoPlanejamento } from '@/modules/fabrica-operacao/planejamento'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { lerRetratoMaisRecente } from '@/modules/fabrica/queries'
import {
  aceitarPedido,
  aprovarDesenho,
  concluirEtapaPeloPaulo,
  decidirDestino,
  encerrarDemanda,
  entregarOQueFunciona,
  pedirAjuste,
  recusarPedido,
  retomarDemanda,
} from '@/modules/demandas/service'
import { jsonCanonico } from '@/modules/demandas/transicoes'
import { ErroDeIntegracao } from '@/modules/github/erros'
import {
  obterFonteGitHub,
  type FonteGitHub,
  type PullRequestParaMerge,
  type RefRepositorio,
} from '@/modules/github/fonte'
import { mensagemDeFalha, resumirChecks, resumirErroParaLog } from '@/modules/github/model'
import {
  CONFIG_DA_FABRICA,
  arquivosForaDoPermitido,
  avaliarMerge,
  efeitoDoCartao,
  estadoDoCi,
  protegidosDaConfig,
  validarCartao,
  type Cartao,
  type ContextoDoItem,
  type Efeito,
  type EstadoDoCi,
} from './cartao'
import { montarPilha, type ItemDaPilha } from './model'
import {
  decisoesDoRetrato,
  demandasEsperando,
  localizarItem,
  planejamentosNaPilha,
} from './queries'

export type ResultadoDaConfirmacao =
  { resultado: 'confirmado'; proximaChave: string | null } | { resultado: 'recusado'; erro: string }

type Encerramento = 'confirmada' | 'resolvida_fora'
type Tx = Prisma.TransactionClient

/** Prazo da posse de um `CONFIRMANDO`; cada chamada ao GitHub tem teto de 15 s. */
const TEMPO_DA_TRAVA = 5 * 60_000

const NAO_ENCONTRADO = 'Cartão não encontrado.'
const TROCADO = 'Este cartão foi trocado por outro.'
const REGISTRANDO = 'Já estou registrando esta decisão.'
const RESOLVIDO = 'Este item já foi resolvido.'
const RESOLVIDO_FORA = 'Resolvido por outro caminho.'
const SEM_APP = 'A GitHub App não está configurada.'
const VERSAO_NOVA = 'Há uma versão mais nova do desenho.'
const ETAPA_MUDOU = 'A etapa da demanda mudou. Confira de novo.'
const NAO_MERGEAVEL = 'O GitHub recusou o merge. Abra o PR para ver o motivo.'
/** O merge recusado por conflito não é do dono: o PR volta à Fábrica, que resolve e passa pelos gates de novo. */
export const DEVOLVIDO_POR_CONFLITO =
  'O PR tinha conflito com o main e voltou para a Fábrica resolver. Ela atualiza o ramo, verifica, revisa e mergeia sozinha.'

/** Os campos que o Flow preenche a partir do item; nunca voltam ao `validarCartao` como proposta. */
const CAMPOS_DO_FLOW = [
  'versao',
  'pr',
  'numero',
  'head',
  'protegidos',
  'etapa',
  'desfecho',
] as const

/** O evento que cada efeito de demanda grava (para a recuperação ver se já passou). */
const EVENTO_DO_EFEITO: Partial<Record<Cartao['acao'], string>> = {
  destino: 'destino_decidido',
  recusar: 'encerrada_pelo_paulo',
  encerrar: 'encerrada_pelo_paulo',
  aprovar_desenho: 'desenho_aprovado',
  ajustar_desenho: 'ajuste_pedido',
  retomar: 'retomada',
  retomar_mais_forte: 'retomada',
  entregar_parcial: 'entrega_parcial',
  concluir: 'etapa_concluida_pelo_paulo',
  aceitar_pedido: 'triagem_aceita',
  ajustar_pedido: 'triagem_aceita',
  recusar_pedido: 'encerrada_pelo_paulo',
}

const HORA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function json(v: unknown): Prisma.InputJsonValue {
  return v as Prisma.InputJsonValue
}

function contextoDa(contexto: Prisma.JsonValue): ContextoDoItem & Record<string, unknown> {
  const v = contexto as unknown as (Partial<ContextoDoItem> & Record<string, unknown>) | null
  return { ...(v ?? {}), pr: v?.pr ?? null }
}

/** Trava conversa e cartão nesta ordem (a mesma do service da conversa). */
async function travar(tx: Tx, conversaId: string, cartaoId: string) {
  await tx.$queryRaw`SELECT 1 FROM "Conversa" WHERE id = ${conversaId} FOR UPDATE`
  await tx.$queryRaw`SELECT 1 FROM "CartaoDeFecho" WHERE id = ${cartaoId} FOR UPDATE`
  return tx.cartaoDeFecho.findUnique({ where: { id: cartaoId }, include: { conversa: true } })
}

/** Quem marcou o `CONFIRMANDO`: só ele escreve o resultado (o `confirmandoEm` é a marca). */
interface Posse {
  cartaoId: string
  conversaId: string
  desde: Date
}

/** Outro processo assumiu o cartão (o prazo venceu): quem perdeu não escreve nada. */
class PossePerdida extends Error {}

/** Trava e devolve o cartão só se ele ainda for desta posse. */
async function travarComPosse(tx: Tx, posse: Posse) {
  const c = await travar(tx, posse.conversaId, posse.cartaoId)
  if (!c || c.estado !== 'CONFIRMANDO') return null
  return c.confirmandoEm?.getTime() === posse.desde.getTime() ? c : null
}

/** Grava `progresso` sob a posse, antes de uma escrita no GitHub que não pode se repetir. */
async function anotarProgresso(posse: Posse, novo: Record<string, boolean>): Promise<void> {
  await db.$transaction(async (tx) => {
    const c = await travarComPosse(tx, posse)
    if (!c) throw new PossePerdida()
    await tx.cartaoDeFecho.update({
      where: { id: posse.cartaoId },
      data: { progresso: json({ ...((c.progresso ?? {}) as object), ...novo }) },
    })
  })
}

/** Marca do comentário do Flow na issue: uma nova tentativa vê que já comentou. */
export function marcadorDoCartao(cartaoId: string): string {
  return `<!-- flow:cartao:${cartaoId} -->`
}

/**
 * Já comentamos esta resposta? `comentado` é certeza; `comentando` (gravado antes do POST) pede
 * conferir os comentários da issue pela marca de qualquer cartão desta conversa.
 */
async function jaComentou(
  fonte: FonteGitHub,
  ref: RefRepositorio,
  numero: number,
  conversaId: string,
  progresso: Record<string, unknown>,
): Promise<boolean> {
  if (progresso.comentado === true) return true
  if (progresso.comentando !== true) return false
  const cartoes = await db.cartaoDeFecho.findMany({ where: { conversaId }, select: { id: true } })
  const marcas = cartoes.map((c) => marcadorDoCartao(c.id))
  const comentarios = await fonte.listarComentariosDaIssue(ref, numero)
  return comentarios.some((c) => marcas.some((m) => c.corpo.includes(m)))
}

export async function encerrarConversa(
  tx: Tx,
  conversaId: string,
  encerramento: Encerramento,
  texto: string,
  agora: Date,
): Promise<void> {
  await tx.conversa.update({
    where: { id: conversaId },
    data: { encerradaEm: agora, encerramento, aguardaAgenteDesde: null, responderA: null },
  })
  await tx.mensagem.create({
    data: {
      id: randomUUID(),
      conversaId,
      autor: 'FLOW',
      texto,
      impressao: jsonCanonico({ texto }),
      criadaEm: agora,
    },
  })
}

// ---------------------------------------------------------------------------------------------
// Efeito

type Aplicado =
  /** `depois`: o que a mensagem de fecho diz além do "Registrado por…" (a demanda nova, com link). */
  | {
      ok: true
      encerramento: Encerramento
      depois?: string
      /** O merge não aconteceu: o PR em conflito voltou à Fábrica (não há o que retomar). */
      devolvido?: true
    }
  | { ok: 'guardado' }
  | {
      ok: false
      erro: string
      progresso?: Record<string, boolean>
      /** O PR mudou: o cartão é refeito com o head novo (o Paulo confere de novo). */
      refazer?: { cartao: Cartao; pr: NonNullable<ContextoDoItem['pr']> }
    }

interface Alvo {
  cartao: Cartao
  progresso: Record<string, unknown>
  repositorio: string
  posse: Posse
}

function mensagemDoErro(erro: unknown): string {
  if (erro instanceof ErroDeDominio || erro instanceof ErroDeIntegracao) return erro.message
  log.error({ erro: resumirErroParaLog(erro) }, 'decidir: falha inesperada ao confirmar o cartão')
  return mensagemDeFalha('desconhecida')
}

async function refDoRepositorio(nome: string): Promise<RefRepositorio | string> {
  const repo = await db.repositorioGitHub.findFirst({
    where: {
      nomeCompleto: { equals: nome, mode: 'insensitive' },
      projetoId: { not: null },
      removidoDaInstalacaoEm: null,
    },
    select: { githubId: true, instalacaoId: true, nomeCompleto: true },
  })
  return repo ?? `O repositório ${nome} não está ligado ao Flow.`
}

async function ciDoHead(
  fonte: FonteGitHub,
  ref: RefRepositorio,
  head: string,
): Promise<EstadoDoCi> {
  const [checks, status] = await Promise.all([
    fonte.listarChecks(ref, head),
    fonte.lerStatusCombinado(ref, head),
  ])
  return estadoDoCi(resumirChecks(checks), status)
}

const CONFIG_ILEGIVEL = `A ${CONFIG_DA_FABRICA} do repositório está ilegível; confira no GitHub.`
const TRAVA_MUDOU = 'A trava mudou e não cita mais este PR. Abra o item de novo.'

function headMudou(head: string): string {
  return `O PR mudou desde a conferência (head ${head.slice(0, 7)}). Confira de novo.`
}

async function refazerComHeadNovo(
  fonte: FonteGitHub,
  ref: RefRepositorio,
  cartao: Extract<Cartao, { acao: 'aprovar_e_mergear' }>,
  pr: PullRequestParaMerge,
  feature: string | null,
  protegidosDoRepo: readonly string[],
): Promise<Aplicado> {
  const fora = arquivosForaDoPermitido(pr.arquivos, feature, protegidosDoRepo)
  const ci = await ciDoHead(fonte, ref, pr.head)
  return {
    ok: false,
    erro: headMudou(pr.head),
    refazer: {
      cartao: { ...cartao, head: pr.head, protegidos: [...fora] },
      pr: { url: cartao.pr, numero: cartao.numero, head: pr.head, fora, ci },
    },
  }
}

/** Issue já fechada: com o nosso comentário, fomos nós; sem ele, a Fábrica recebeu outra resposta. */
function encerramentoDaIssueFechada(comentado: boolean): Encerramento {
  return comentado ? 'confirmada' : 'resolvida_fora'
}

async function responderIssue(
  fonte: FonteGitHub,
  ref: RefRepositorio,
  efeito: Extract<Efeito, { tipo: 'responder_issue' }>,
  progresso: Record<string, unknown>,
  posse: Posse,
): Promise<Aplicado> {
  const issue = await fonte.lerIssue(ref, efeito.numero)
  if (!issue) return { ok: false, erro: `A issue #${efeito.numero} não foi encontrada.` }
  const comentado = await jaComentou(fonte, ref, efeito.numero, posse.conversaId, progresso)
  if (issue.estado === 'FECHADA') {
    return { ok: true, encerramento: encerramentoDaIssueFechada(comentado) }
  }
  // Gravado antes do POST: se o processo cair depois do comentário, a marca evita repetir.
  if (!comentado) await anotarProgresso(posse, { comentando: true })
  const comentario = `${efeito.comentario}\n\n${marcadorDoCartao(posse.cartaoId)}`
  try {
    await fonte.comentarEFecharIssue(ref, efeito.numero, comentario, { jaComentado: comentado })
  } catch (erro) {
    if (erro instanceof ErroDeIntegracao && erro.progresso?.comentado) {
      return { ok: false, erro: erro.message, progresso: { comentado: true } }
    }
    throw erro
  }
  return { ok: true, encerramento: 'confirmada' }
}

async function mergearPr(
  fonte: FonteGitHub,
  ref: RefRepositorio,
  repositorio: string,
  cartao: Extract<Cartao, { acao: 'aprovar_e_mergear' }>,
  feature: string | null,
): Promise<Aplicado> {
  const padrao = (await fonte.lerCabecaDoBranchPadrao(ref)).branch
  // Lido de novo agora, logo antes do merge: o que vale é o PR atual, não o da abertura.
  const pr = await fonte.lerPullRequestParaMerge(ref, cartao.numero)
  if (!pr) return { ok: false, erro: `O PR #${cartao.numero} não foi encontrado.` }
  const ci = pr.estado === 'ABERTO' ? await ciDoHead(fonte, ref, pr.head) : 'ausente'
  // No PR da trava, os protegidos da config do branch padrão, lidos agora (como a Fábrica faz).
  const protegidosDoRepo =
    feature === null ? protegidosDaConfig(await fonte.lerArquivo(ref, CONFIG_DA_FABRICA)) : []
  if (protegidosDoRepo === null) return { ok: false, erro: CONFIG_ILEGIVEL }
  const av = avaliarMerge({ repositorio, pr, ci, cartao, feature, protegidosDoRepo })
  if (!av.ok) {
    return av.headNovo
      ? refazerComHeadNovo(fonte, ref, cartao, pr, feature, protegidosDoRepo)
      : { ok: false, erro: av.motivo }
  }
  if (pr.base !== padrao) {
    return { ok: false, erro: `O PR vai para ${pr.base}, e não para o ramo padrão (${padrao}).` }
  }
  if (av.jaMergeado) return { ok: true, encerramento: 'confirmada' }
  // o GitHub recusaria: o conflito volta à Fábrica antes do selo e do merge
  if (pr.emConflito === true) return devolverPorConflito(cartao)

  // F2b: o selo da fila antes de todo merge pela App; sem ele (permissão, rede) o merge segue, e com o
  // ruleset ligado o GitHub recusa e o dono vê o motivo
  try {
    await fonte.gravarStatus(
      ref,
      cartao.head,
      SELO_DA_FILA.estado,
      SELO_DA_FILA.contexto,
      SELO_DA_FILA.descricao,
    )
  } catch (erro) {
    log.warn({ pr: cartao.pr, erro: resumirErroParaLog(erro) }, 'decidir: falha ao gravar o selo')
  }
  const r = await fonte.mergearPullRequest(ref, cartao.numero, cartao.head)
  if (r.resultado === 'mergeado') return { ok: true, encerramento: 'confirmada' }
  if (r.motivo === 'nao_mergeavel') {
    // 405/422 também vem de regra do repositório (selo, checks, revisão obrigatória): só o conflito confirmado
    // pelo GitHub volta à Fábrica; o resto mostra o erro de sempre
    const relido = await fonte.lerPullRequestParaMerge(ref, cartao.numero)
    return relido?.emConflito === true
      ? devolverPorConflito(cartao)
      : { ok: false, erro: NAO_MERGEAVEL }
  }
  // 409: o head andou entre a leitura e o PUT.
  const novo = await fonte.lerPullRequestParaMerge(ref, cartao.numero)
  if (!novo || novo.head === cartao.head) return { ok: false, erro: headMudou(cartao.head) }
  return refazerComHeadNovo(fonte, ref, cartao, novo, feature, protegidosDoRepo)
}

/**
 * O PR em conflito volta à Fábrica (a etapa parada dele vai ao agente resolver). Sem etapa do motor novo para
 * devolver (PR do kit), o erro do GitHub de antes.
 */
async function devolverPorConflito(
  cartao: Extract<Cartao, { acao: 'aprovar_e_mergear' }>,
): Promise<Aplicado> {
  const voltou = await devolverPrEmConflito(cartao.pr, cartao.head, new Date())
  return voltou
    ? { ok: true, encerramento: 'confirmada', depois: DEVOLVIDO_POR_CONFLITO, devolvido: true }
    : { ok: false, erro: NAO_MERGEAVEL }
}

/**
 * O PR da trava entrou: a retomada avisa a Fábrica, que confere o merge e segue a correção. Se a
 * Fábrica já destravou sozinha (viu o merge antes), a retomada é recusada e não há o que fazer.
 */
async function retomarDepoisDoMerge(sujeito: Sujeito, demandaId: string, numero: number) {
  try {
    await retomarDemanda(sujeito, demandaId, textoDaRetomadaDoMerge(numero))
  } catch (erro) {
    if (!(erro instanceof ErroDeDominio)) throw erro
    log.info({ demandaId, motivo: erro.message }, 'decidir: retomada depois do merge não coube')
  }
}

/** O fecho da entrega parcial: para onde a demanda vai e o link da demanda nova. */
export function depoisDaEntregaParcial(filhaId: string): string {
  return (
    'A demanda segue para a entrega com o que funciona; ' +
    `o que faltou virou uma demanda nova: /demandas/${filhaId}`
  )
}

async function aplicarEfeito(
  sujeito: Sujeito,
  efeito: Efeito,
  alvo: Alvo,
  fonteDe: () => FonteGitHub | null,
): Promise<Aplicado> {
  try {
    switch (efeito.tipo) {
      case 'guardar':
        return { ok: 'guardado' }
      case 'decidir_destino':
        await decidirDestino(sujeito, efeito.demandaId, efeito.destino, efeito.extras)
        return { ok: true, encerramento: 'confirmada' }
      case 'encerrar_demanda':
        await encerrarDemanda(sujeito, efeito.demandaId)
        return { ok: true, encerramento: 'confirmada' }
      case 'aprovar_desenho':
        await aprovarDesenho(sujeito, efeito.demandaId, efeito.versao)
        return { ok: true, encerramento: 'confirmada' }
      case 'pedir_ajuste':
        await pedirAjuste(sujeito, efeito.demandaId, efeito.versao, efeito.texto)
        return { ok: true, encerramento: 'confirmada' }
      case 'retomar': {
        // o modelo mais forte (D7): conferido antes (sem conta que o rode, a retomada nem acontece) e gravado só
        // depois que a retomada passou
        const forte = efeito.maisForte
          ? await planejarModeloMaisForte(sujeito, efeito.demandaId)
          : null
        await retomarDemanda(sujeito, efeito.demandaId, efeito.resposta)
        if (forte) await gravarModeloForcado(forte)
        return { ok: true, encerramento: 'confirmada' }
      }
      case 'entregar_parcial': {
        const { filhaId } = await entregarOQueFunciona(sujeito, efeito.demandaId)
        return { ok: true, encerramento: 'confirmada', depois: depoisDaEntregaParcial(filhaId) }
      }
      case 'concluir_etapa':
        await concluirEtapaPeloPaulo(sujeito, efeito.demandaId, efeito.chave)
        return { ok: true, encerramento: 'confirmada' }
      case 'dividir_parte':
        await dividirParteQueNaoSai(sujeito, efeito.demandaId, efeito.resposta, new Date())
        return {
          ok: true,
          encerramento: 'confirmada',
          depois: 'O planejador vai propor a parte dividida em uma versão nova do plano.',
        }
      case 'descartar_parte':
        await descartarParteQueNaoSai(sujeito, efeito.demandaId, new Date())
        return { ok: true, encerramento: 'confirmada' }
      case 'explicar_de_novo':
        // a mensagem do dono na conversa de planejamento: o planejador propõe uma versão nova do plano
        await responderNoPlanejamento(
          sujeito,
          efeito.demandaId,
          { texto: efeito.texto },
          new Date(),
        )
        return {
          ok: true,
          encerramento: 'confirmada',
          depois: 'A Fábrica vai ler a sua explicação e propor uma versão nova do plano.',
        }
      case 'aceitar_pedido':
        await aceitarPedido(sujeito, efeito.demandaId, efeito.descricao)
        return {
          ok: true,
          encerramento: 'confirmada',
          depois: 'A Fábrica começa o planejamento do pedido.',
        }
      case 'recusar_pedido':
        await recusarPedido(sujeito, efeito.demandaId, efeito.resposta ?? null, new Date())
        return { ok: true, encerramento: 'confirmada' }
      case 'responder_issue':
      case 'mergear_pr': {
        const fonte = fonteDe()
        if (!fonte) return { ok: false, erro: SEM_APP }
        const ref = await refDoRepositorio(alvo.repositorio)
        if (typeof ref === 'string') return { ok: false, erro: ref }
        if (efeito.tipo === 'responder_issue') {
          return await responderIssue(fonte, ref, efeito, alvo.progresso, alvo.posse)
        }
        if (alvo.cartao.acao !== 'aprovar_e_mergear') return { ok: false, erro: NAO_ENCONTRADO }
        const r = await mergearPr(fonte, ref, alvo.repositorio, alvo.cartao, efeito.feature)
        if (r.ok === true && r.devolvido !== true && efeito.demandaId) {
          await retomarDepoisDoMerge(sujeito, efeito.demandaId, efeito.numero)
        }
        return r
      }
    }
  } catch (erro) {
    // Quem perdeu a posse não escreve nada; `falhar` também não (a posse não é mais dele).
    if (erro instanceof PossePerdida) return { ok: false, erro: REGISTRANDO }
    return { ok: false, erro: mensagemDoErro(erro) }
  }
}

// ---------------------------------------------------------------------------------------------
// Revalidação e recuperação

/** O cartão guardado contra o item atual: a versão do desenho e a etapa vêm do item, de novo. */
function revalidar(item: ItemDaPilha, contexto: ContextoDoItem, cartao: Cartao): string | null {
  const proposta: Record<string, unknown> = { ...cartao }
  for (const campo of CAMPOS_DO_FLOW) delete proposta[campo]
  // O PR é conferido pelas guardas do merge, com o PR lido agora; na trava, ele ainda é o citado.
  if (cartao.acao === 'aprovar_e_mergear') {
    if (item.ref.tipo === 'demanda' && item.ref.prDaTrava !== cartao.numero) return TRAVA_MUDOU
    return null
  }
  const v = validarCartao(item, contexto, proposta)
  if (!v.ok) return v.motivo
  const novo = v.cartao as Record<string, unknown>
  const guardado = cartao as Record<string, unknown>
  if ('versao' in guardado && novo.versao !== guardado.versao) return VERSAO_NOVA
  if ('etapa' in guardado && novo.etapa !== guardado.etapa) return ETAPA_MUDOU
  return null
}

const NUMERO_DA_ISSUE = /\/issues\/(\d+)$/

/**
 * O processo morreu em `CONFIRMANDO` e o item já saiu da pilha: o efeito passou? Confere o estado
 * real (evento da demanda depois do início; PR mergeado com o head do cartão; issue fechada, com o
 * mesmo critério do caminho normal) e nunca aplica de novo. `null`: não passou.
 */
async function efeitoJaAplicado(
  conversa: { id: string; demandaId: string | null; issueUrl: string | null; repositorio: string },
  cartao: Cartao,
  progresso: Record<string, unknown>,
  desde: Date,
  fonteDe: () => FonteGitHub | null,
): Promise<Encerramento | null> {
  const evento = EVENTO_DO_EFEITO[cartao.acao]
  if (evento) {
    if (!conversa.demandaId) return null
    const n = await db.eventoDaDemanda.count({
      where: {
        demandaId: conversa.demandaId,
        origem: 'paulo',
        tipo: evento,
        registradoEm: { gte: desde },
      },
    })
    return n > 0 ? 'confirmada' : null
  }
  const doGitHub: readonly Cartao['acao'][] = ['aprovar_e_mergear', 'responder', 'pedir_mudanca']
  if (!doGitHub.includes(cartao.acao)) return null
  const fonte = fonteDe()
  if (!fonte) throw new ErroDeDominio(SEM_APP)
  const ref = await refDoRepositorio(conversa.repositorio)
  if (typeof ref === 'string') return null
  if (cartao.acao === 'aprovar_e_mergear') {
    const pr = await fonte.lerPullRequestParaMerge(ref, cartao.numero)
    return pr?.estado === 'MERGEADO' && pr.head === cartao.head ? 'confirmada' : null
  }
  const numero = Number(NUMERO_DA_ISSUE.exec(conversa.issueUrl ?? '')?.[1])
  if (!numero) return null
  const issue = await fonte.lerIssue(ref, numero)
  if (issue?.estado !== 'FECHADA') return null
  return encerramentoDaIssueFechada(await jaComentou(fonte, ref, numero, conversa.id, progresso))
}

/** Na recuperação da entrega parcial, o link da demanda nova vem do evento já gravado. */
async function depoisRecuperado(
  conversa: { demandaId: string | null },
  cartao: Cartao,
): Promise<{ depois?: string }> {
  if (cartao.acao !== 'entregar_parcial' || !conversa.demandaId) return {}
  const ev = await db.eventoDaDemanda.findFirst({
    where: { demandaId: conversa.demandaId, tipo: 'entrega_parcial' },
    orderBy: { seq: 'desc' },
    select: { dados: true },
  })
  const filha = (ev?.dados as { filha?: unknown } | null)?.filha
  return typeof filha === 'string' ? { depois: depoisDaEntregaParcial(filha) } : {}
}

// ---------------------------------------------------------------------------------------------
// Pilha

async function proximaChave(chave: string, agora: Date): Promise<string | null> {
  const [demandas, retrato, planejamentos] = await Promise.all([
    demandasEsperando(),
    lerRetratoMaisRecente(),
    planejamentosNaPilha(agora),
  ])
  const decisoes = decisoesDoRetrato(retrato?.retrato ?? null)
  const linhas = await db.conversa.findMany({
    select: { chave: true, encerradaEm: true, guardadaEm: true, adiadaAte: true, puladaEm: true },
  })
  const { itens } = montarPilha({
    demandas,
    decisoes,
    planejamentos: planejamentos ?? [],
    marcas: linhas.map((c) => ({
      chave: c.chave,
      encerrada: c.encerradaEm !== null,
      guardadaEm: c.guardadaEm,
      adiadaAte: c.adiadaAte,
      puladaEm: c.puladaEm,
    })),
    agora,
    nomeDoProjeto: () => null,
  })
  return itens.find((i) => i.chave !== chave)?.chave ?? null
}

// ---------------------------------------------------------------------------------------------
// Confirmar

type Inicio =
  | { tipo: 'pronto' }
  | { tipo: 'recusa'; erro: string }
  | { tipo: 'seguir' }
  | { tipo: 'recuperar'; desde: Date }

export async function confirmarCartao(
  sujeito: Sujeito,
  cartaoId: string,
  agora: Date,
  deps: { fonte?: FonteGitHub | null } = {},
): Promise<ResultadoDaConfirmacao> {
  exigirPermissao(sujeito, 'projetos.gerenciar')
  const fonteDe = () => (deps.fonte !== undefined ? deps.fonte : obterFonteGitHub(process.env))

  const linha = await db.cartaoDeFecho.findUnique({
    where: { id: cartaoId },
    select: { conversa: { select: { id: true, chave: true } } },
  })
  if (!linha) return { resultado: 'recusado', erro: NAO_ENCONTRADO }
  const { id: conversaId, chave } = linha.conversa
  const confirmado = async (): Promise<ResultadoDaConfirmacao> => ({
    resultado: 'confirmado',
    proximaChave: await proximaChave(chave, agora),
  })
  // Lido fora da transação (o retrato pode ser grande); a transação decide pelo estado do cartão.
  const localizado = await localizarItem(chave, agora)

  // 1. Trava: só um `CONFIRMANDO` por vez; um velho demais é retomado (o processo morreu).
  const inicio = await db.$transaction(async (tx): Promise<Inicio> => {
    const c = await travar(tx, conversaId, cartaoId)
    if (!c) return { tipo: 'recusa', erro: NAO_ENCONTRADO }
    if (c.estado === 'CONFIRMADO') return { tipo: 'pronto' }
    if (c.estado === 'SUBSTITUIDO') return { tipo: 'recusa', erro: TROCADO }
    const recuperando = c.estado === 'CONFIRMANDO'
    if (
      recuperando &&
      c.confirmandoEm &&
      agora.getTime() - c.confirmandoEm.getTime() < TEMPO_DA_TRAVA
    ) {
      return { tipo: 'recusa', erro: REGISTRANDO }
    }
    if (c.conversa.encerradaEm) return { tipo: 'recusa', erro: RESOLVIDO }
    if (!localizado && !recuperando) {
      // Nunca começou: o item saiu da pilha por outro caminho.
      await tx.cartaoDeFecho.update({ where: { id: cartaoId }, data: { erro: RESOLVIDO } })
      await encerrarConversa(tx, conversaId, 'resolvida_fora', RESOLVIDO_FORA, agora)
      return { tipo: 'recusa', erro: RESOLVIDO }
    }
    await tx.cartaoDeFecho.update({
      where: { id: cartaoId },
      data: { estado: 'CONFIRMANDO', confirmandoEm: agora, erro: null },
    })
    if (!localizado) return { tipo: 'recuperar', desde: c.confirmandoEm ?? agora }
    return { tipo: 'seguir' }
  })
  if (inicio.tipo === 'pronto') return confirmado()
  if (inicio.tipo === 'recusa') return { resultado: 'recusado', erro: inicio.erro }
  const posse: Posse = { cartaoId, conversaId, desde: agora }

  // Daqui em diante o cartão está em `CONFIRMANDO` e é nosso.
  const atual = await db.cartaoDeFecho.findUniqueOrThrow({
    where: { id: cartaoId },
    include: { conversa: true },
  })
  const cartao = atual.conteudo as unknown as Cartao
  const progresso = (atual.progresso ?? {}) as Record<string, unknown>
  const conversa = atual.conversa

  let aplicado: Aplicado
  if (inicio.tipo === 'recuperar') {
    let feito: Encerramento | null
    try {
      feito = await efeitoJaAplicado(conversa, cartao, progresso, inicio.desde, fonteDe)
    } catch (erro) {
      return falhar(posse, { ok: false, erro: mensagemDoErro(erro) })
    }
    if (feito === null) {
      const ganhou = await db.$transaction(async (tx) => {
        if (!(await travarComPosse(tx, posse))) return false
        await tx.cartaoDeFecho.update({
          where: { id: cartaoId },
          data: { estado: 'PROPOSTO', confirmandoEm: null, erro: RESOLVIDO },
        })
        await encerrarConversa(tx, conversaId, 'resolvida_fora', RESOLVIDO_FORA, agora)
        return true
      })
      return { resultado: 'recusado', erro: ganhou ? RESOLVIDO : REGISTRANDO }
    }
    aplicado = { ok: true, encerramento: feito, ...(await depoisRecuperado(conversa, cartao)) }
  } else {
    const item = localizado!.item
    // 2. O cartão contra o item de agora.
    const motivo = revalidar(item, contextoDa(conversa.contexto), cartao)
    if (motivo !== null) return falhar(posse, { ok: false, erro: motivo })

    // 3. O efeito, pelos services de demandas ou pelo GitHub (repositório da URL da issue).
    let efeito: Efeito
    try {
      efeito = efeitoDoCartao(item, cartao)
    } catch (erro) {
      return falhar(posse, { ok: false, erro: mensagemDoErro(erro) })
    }
    aplicado = await aplicarEfeito(
      sujeito,
      efeito,
      { cartao, progresso, repositorio: conversa.repositorio, posse },
      fonteDe,
    )
  }

  if (aplicado.ok === false) return falhar(posse, aplicado)

  // 4. Sucesso numa transação.
  const nome =
    (await db.usuario.findUnique({ where: { id: sujeito.usuarioId }, select: { nome: true } }))
      ?.nome ?? 'você'
  const efeitoFinal = aplicado
  const ganhou = await db.$transaction(async (tx) => {
    // Outro processo assumiu (prazo vencido): ele decide o resultado; este não sobrescreve.
    if (!(await travarComPosse(tx, posse))) return false
    if (efeitoFinal.ok === 'guardado') {
      await tx.cartaoDeFecho.update({
        where: { id: cartaoId },
        data: { estado: 'SUBSTITUIDO', confirmandoEm: null },
      })
      await tx.conversa.update({ where: { id: conversaId }, data: { guardadaEm: agora } })
      return true
    }
    await tx.cartaoDeFecho.update({
      where: { id: cartaoId },
      data: {
        estado: 'CONFIRMADO',
        confirmadoEm: agora,
        confirmadoPorId: sujeito.usuarioId,
        erro: null,
      },
    })
    const registrado = `Registrado por ${nome} às ${HORA.format(agora)}.`
    const texto =
      efeitoFinal.encerramento === 'confirmada'
        ? efeitoFinal.depois
          ? `${registrado} ${efeitoFinal.depois}`
          : registrado
        : RESOLVIDO_FORA
    await encerrarConversa(tx, conversaId, efeitoFinal.encerramento, texto, agora)
    return true
  })
  if (!ganhou) return { resultado: 'recusado', erro: REGISTRANDO }
  // 5. O próximo da pilha recalculada.
  return confirmado()
}

/** Falha: o cartão volta a `PROPOSTO` com o erro (ou é refeito com o head novo); nada mais muda. */
async function falhar(
  posse: Posse,
  f: Extract<Aplicado, { ok: false }>,
): Promise<ResultadoDaConfirmacao> {
  const { cartaoId, conversaId } = posse
  const ganhou = await db.$transaction(async (tx) => {
    const c = await travarComPosse(tx, posse)
    if (!c) return false
    const progresso = f.progresso
      ? { progresso: json({ ...((c.progresso ?? {}) as object), ...f.progresso }) }
      : {}
    if (!f.refazer) {
      await tx.cartaoDeFecho.update({
        where: { id: cartaoId },
        data: { estado: 'PROPOSTO', confirmandoEm: null, erro: f.erro, ...progresso },
      })
      return true
    }
    await tx.cartaoDeFecho.update({
      where: { id: cartaoId },
      data: { estado: 'SUBSTITUIDO', confirmandoEm: null, erro: f.erro },
    })
    await tx.cartaoDeFecho.create({
      data: {
        conversaId,
        mensagemSeq: null,
        origem: 'flow',
        conteudo: json(f.refazer.cartao),
        erro: f.erro,
      },
    })
    const contexto = contextoDa(c.conversa.contexto)
    await tx.conversa.update({
      where: { id: conversaId },
      data: { contexto: json({ ...contexto, pr: f.refazer.pr }) },
    })
    return true
  })
  return { resultado: 'recusado', erro: ganhou ? f.erro : REGISTRANDO }
}
