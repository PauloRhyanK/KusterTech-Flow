/**
 * O roteiro de etapas na fila do Estúdio (pacotes grandes, spec 3.1–3.3): o `consolidar` responde `roteiro` quando
 * o trabalho não cabe em 8 demandas pequenas; a versão é conferida por `validarRoteiro` contra o índice dos pacotes
 * da ideia e segue ao crítico (`criticar_plano`, 3 rodadas) ou volta ao `consolidar` com os problemas; o que o
 * crítico deixa passar (ou a 3ª rodada) espera a aprovação do dono (`aguardando_dono`). Quem chama já segura a
 * TRAVA_DO_PLANEJAMENTO e as linhas da ideia, do plano e do roteiro (`travarIdeiaEPlano`). A vez fica em
 * `turno-plano-mestre.ts`, com a mesma regra do plano mestre (`vezDoPlanoMestre`).
 */
import { Prisma, type Roteiro, type TurnoDePlanejamento } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { converterPapelDoBanco } from '@/lib/auth/papel'
import { db } from '@/lib/db'
import { moduloAtivo } from '@/lib/modulos'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { ErroDeDominio } from '@/lib/erros'
import { respostaDoCriticoSchema } from '@/modules/fabrica-operacao/contrato-do-planejamento'
import { vereditoDaCritica } from '@/modules/fabrica-operacao/turnos'
import { TRAVA_DO_PLANEJAMENTO } from '@/modules/fabrica-operacao/turnos-reserva'
import { respostaDaConsolidacaoSchema, type RoteiroProposto } from './contrato'
import {
  achadosDaRevisao,
  estadoDepoisDaCritica,
  mensagemDaCritica,
  MOTIVOS_DA_CONSOLIDACAO,
  placar,
  type MotivoDaConsolidacao,
} from './plano-mestre'
import { podeVerIdeia } from './model'
import { planoMestreDaIdeia } from './plano-mestre-leitura'
import { etapasParaDetalhar } from './etapas-do-roteiro'
import { validarRoteiro } from './roteiro'
import { TRAVA_DA_IDEIA } from './service'
import { painelDoPlano } from './turno-plano-mestre'

type Tx = Prisma.TransactionClient

export const ESTADOS_DO_ROTEIRO = [
  'consolidando',
  'criticando',
  'aguardando_dono',
  'aprovado',
  'concluido',
  'cancelado',
] as const
export type EstadoDoRoteiro = (typeof ESTADOS_DO_ROTEIRO)[number]

export const mensagemDoRoteiroMontado = (numero: number, etapas: number) =>
  `Montei o roteiro (versão ${numero}): ${etapas} etapas. O crítico vai conferir.`

/** O roteiro ainda se fecha sozinho: o `consolidar` refaz ou o crítico confere. */
export const roteiroEmPlanejamento = (estado: string) =>
  estado === 'consolidando' || estado === 'criticando'

const json = (v: unknown) => v as Prisma.InputJsonValue
const ehMotivo = (v: string | null): v is MotivoDaConsolidacao =>
  v !== null && (MOTIVOS_DA_CONSOLIDACAO as readonly string[]).includes(v)

async function avisar(tx: Tx, ideiaId: string, texto: string, agora: Date): Promise<void> {
  await tx.mensagemDaIdeia.create({ data: { ideiaId, autor: 'sistema', texto, criadaEm: agora } })
}

/** Os caminhos de todos os arquivos dos pacotes ativos da ideia (lidos do banco, nunca do índice agrupado). */
export async function indiceDaIdeia(tx: Tx, ideiaId: string): Promise<string[]> {
  const fontes = await tx.fonteDeConhecimento.findMany({
    where: {
      pacote: { ideiaId, estado: 'ativo' },
      estado: { not: 'removida' },
      caminho: { not: null },
    },
    select: { caminho: true },
  })
  return [...new Set(fontes.map((f) => f.caminho!))].sort()
}

/**
 * Grava a resposta `roteiro` do `consolidar` (turno `turnoId`): cria o roteiro da ideia (ou reabre o cancelado),
 * marca a versão anterior `substituida` e grava a revisão N+1 conferida por `validarRoteiro` contra o índice, as
 * telas aprovadas e as pendências que bloqueiam. Válida: o roteiro vai ao crítico (`criticando`); inválida: volta
 * ao `consolidar` com os `problemas` (3 inválidas seguidas avisam o dono pela vez). Quem chama já conferiu que o
 * plano da ideia aceita a consolidação.
 */
export async function aplicarRoteiro(
  tx: Tx,
  turnoId: string,
  r: RoteiroProposto,
  e: { modelo: string; agora: Date },
): Promise<void> {
  const turno = await tx.turnoDePlanejamento.findUniqueOrThrow({ where: { id: turnoId } })
  const ideiaId = turno.ideiaId!
  const plano = await planoMestreDaIdeia(tx, ideiaId)
  if (!plano) throw new Error('aplicarRoteiro sem o plano mestre da ideia')
  const { ctx } = await painelDoPlano(tx, ideiaId, plano)
  const problemas = validarRoteiro(r, {
    indice: await indiceDaIdeia(tx, ideiaId),
    telasAprovadas: [...ctx.telasAprovadas.keys()],
    pendenciasBloqueantes: ctx.pendenciasAbertas.filter((p) => p.bloqueia).map((p) => p.id),
  })
  const existente = await tx.roteiro.findUnique({ where: { ideiaId } })
  const novo = existente === null || !roteiroEmPlanejamento(existente.estado)
  const roteiro: Roteiro =
    existente === null
      ? await tx.roteiro.create({ data: { ideiaId, estado: 'consolidando' } })
      : novo
        ? // o cancelado (o parceiro trocou por um plano mestre) ou o que esperava o dono recomeça do zero
          await tx.roteiro.update({
            where: { id: existente.id },
            data: {
              estado: 'consolidando',
              rodadasSemODono: 0,
              aprovadoPorId: null,
              aprovadoEm: null,
            },
          })
        : existente
  const ultima = await tx.revisaoDoRoteiro.findFirst({
    where: { roteiroId: roteiro.id },
    orderBy: { numero: 'desc' },
    select: { numero: true },
  })
  const numero = (ultima?.numero ?? 0) + 1
  await tx.revisaoDoRoteiro.updateMany({
    where: { roteiroId: roteiro.id, estado: { in: ['invalida', 'validada', 'criticada'] } },
    data: { estado: 'substituida' },
  })
  const invalida = problemas.length > 0
  await tx.revisaoDoRoteiro.create({
    data: {
      roteiroId: roteiro.id,
      numero,
      conteudo: json(r),
      estado: invalida ? 'invalida' : 'validada',
      problemas: invalida ? json(problemas) : Prisma.DbNull,
      rodada: roteiro.rodadasSemODono + 1,
      // o primeiro roteiro abre a contagem das inválidas, mesmo que o turno refizesse um plano mestre
      motivo: !novo && ehMotivo(turno.motivo) ? turno.motivo : 'inicio',
      modeloPlanejador: e.modelo,
      turnoId,
      criadaEm: e.agora,
    },
  })
  await tx.roteiro.update({
    where: { id: roteiro.id },
    data: { estado: invalida ? 'consolidando' : 'criticando' },
  })
  if (!invalida)
    await avisar(tx, ideiaId, mensagemDoRoteiroMontado(numero, r.etapas.length), e.agora)
  await tx.turnoDePlanejamento.update({
    where: { id: turnoId },
    data: {
      resultado: json({ tipo: 'turno', modelo: e.modelo, resposta: 'roteiro', revisao: numero }),
    },
  })
}

/** Roteiro que ainda não foi aprovado: se fecha sozinho ou espera o dono. */
export const roteiroAberto = (estado: string) =>
  roteiroEmPlanejamento(estado) || estado === 'aguardando_dono'

/**
 * O roteiro ainda não aprovado sai de cena: o `consolidar` trocou por um plano mestre (ou uma demanda), o dono
 * cancelou a consolidação, pediu de novo ou a ideia foi consolidada. Nunca duas coisas esperando o dono; um pedido
 * novo começa do zero. Quem chama já travou a linha do plano (a do roteiro vem depois).
 */
export async function cancelarRoteiroAberto(tx: Tx, ideiaId: string): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM "Roteiro" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
  const roteiro = await tx.roteiro.findUnique({ where: { ideiaId } })
  if (!roteiro || !roteiroAberto(roteiro.estado)) return
  await tx.revisaoDoRoteiro.updateMany({
    where: { roteiroId: roteiro.id, estado: { in: ['invalida', 'validada', 'criticada'] } },
    data: { estado: 'substituida' },
  })
  await tx.roteiro.update({ where: { id: roteiro.id }, data: { estado: 'cancelado' } })
}

export const ROTEIRO_EM_ANDAMENTO =
  'O roteiro desta ideia já foi aprovado: as etapas seguem por ele.'

/** O roteiro aprovado (ou concluído) vale no lugar do plano da ideia: nada a consolidar de novo (C1). */
export const roteiroVale = (estado: string | null | undefined) =>
  estado === 'aprovado' || estado === 'concluido'

/**
 * Recusa consolidar (pedir o plano de novo, virar demanda, responder na demanda de origem) com o roteiro aprovado ou
 * concluído: as etapas seguem por ele e o plano da ideia não volta (o laço de `consolidar` que nunca se aplica).
 */
export async function recusarComRoteiroAprovado(
  tx: Pick<Tx, 'roteiro'>,
  ideiaId: string,
): Promise<void> {
  const roteiro = await tx.roteiro.findUnique({ where: { ideiaId }, select: { estado: true } })
  if (roteiroVale(roteiro?.estado)) throw new ErroDeDominio(ROTEIRO_EM_ANDAMENTO)
}

/** O aviso único do roteiro (3 inválidas, 3 falhas seguidas): mensagem de sistema e o roteiro esperando o dono. */
export async function avisarDoRoteiro(
  tx: Tx,
  roteiro: Pick<Roteiro, 'id' | 'ideiaId'>,
  texto: string,
  agora: Date,
): Promise<void> {
  await tx.roteiro.update({
    where: { id: roteiro.id },
    data: { estado: 'aguardando_dono', ultimoAvisoEm: agora },
  })
  await avisar(tx, roteiro.ideiaId, texto, agora)
}

/**
 * Aplica a resposta do crítico a uma revisão do roteiro (`turno.revisaoId` é de `RevisaoDoRoteiro`), com a mesma
 * política do plano mestre: só `alta` bloqueia; bloqueador antes da 3ª rodada volta ao `consolidar`; na 3ª, ou sem
 * bloqueador, o roteiro espera o dono (`aguardando_dono`) com os achados. Revisão que não é mais a última `validada`
 * sem crítica, roteiro fora do crítico ou ideia fora da conversa: obsoleto, só o turno registra. Fora do contrato:
 * `false` (o turno conta falha).
 */
export async function aplicarCriticaDoRoteiro(
  tx: Tx,
  turno: TurnoDePlanejamento,
  modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  if (turno.ideiaId === null || turno.revisaoId === null) return false
  const ideiaId = turno.ideiaId
  const ideia = await tx.ideia.findUnique({ where: { id: ideiaId }, select: { estado: true } })
  const plano = await planoMestreDaIdeia(tx, ideiaId)
  const roteiro = await tx.roteiro.findUnique({ where: { ideiaId } })
  const revisao = await tx.revisaoDoRoteiro.findUnique({ where: { id: turno.revisaoId } })
  const ultima = roteiro
    ? await tx.revisaoDoRoteiro.findFirst({
        where: { roteiroId: roteiro.id },
        orderBy: { numero: 'desc' },
        select: { id: true },
      })
    : null
  const lida = respostaDoCriticoSchema.safeParse(saida)
  if (
    ideia?.estado !== 'explorando' ||
    !plano ||
    plano.estado === 'cancelado' ||
    !roteiro ||
    roteiro.estado !== 'criticando' ||
    !revisao ||
    revisao.roteiroId !== roteiro.id ||
    revisao.estado !== 'validada' ||
    revisao.critica !== null ||
    ultima?.id !== revisao.id
  ) {
    await tx.turnoDePlanejamento.update({
      where: { id: turno.id },
      data: {
        resultado: json({
          tipo: 'obsoleto',
          motivo: 'a revisão do roteiro mudou',
          modelo,
          ...(lida.success ? { critica: lida.data } : {}),
        }),
      },
    })
    return true
  }
  if (!lida.success) return false
  const veredito = vereditoDaCritica(lida.data)
  const critica = { ...lida.data, veredito, vereditoDoCritico: lida.data.veredito }
  const achados = achadosDaRevisao(critica, [])
  const rodadas = roteiro.rodadasSemODono + 1
  const depois = estadoDepoisDaCritica({ achados, rodadasSemODono: rodadas })
  await tx.revisaoDoRoteiro.update({
    where: { id: revisao.id },
    data: {
      critica: json(critica),
      modeloCritico: modelo,
      estado: achados.some((a) => a.classe === 'bloqueador') ? 'validada' : 'criticada',
    },
  })
  await tx.roteiro.update({
    where: { id: roteiro.id },
    data: {
      // bloqueador antes da 3ª rodada: o parceiro refaz; o resto (aprovado, importantes, 3ª rodada) é do dono
      estado: depois.estado === 'em_critica' ? 'consolidando' : 'aguardando_dono',
      rodadasSemODono: rodadas,
      ...(depois.aviso !== null ? { ultimoAvisoEm: agora } : {}),
    },
  })
  await avisar(tx, ideiaId, mensagemDaCritica(placar(achados)), agora)
  if (depois.aviso !== null) await avisar(tx, ideiaId, depois.aviso, agora)
  await tx.turnoDePlanejamento.update({
    where: { id: turno.id },
    data: {
      resultado: json({ tipo: 'turno', modelo, roteiro: true, revisao: revisao.numero, veredito }),
    },
  })
  await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  return true
}

// o andamento das etapas (detalhar, no ar, parar) mora num módulo leve, que o caminho das demandas também usa
export { etapasParaDetalhar, pararEtapa } from './etapas-do-roteiro'
import { aceitarRiscoDaEtapa, mensagemDoRiscoAceito, retomarNaTransacao } from './etapas-do-roteiro'

const ROTEIRO_NAO_ESPERA = 'Este roteiro não está esperando a sua aprovação.'
const ROTEIRO_MUDOU = (numero: number) =>
  `O roteiro mudou: a versão ${numero} é a atual. Revise antes de aprovar.`
const ROTEIRO_COM_PROBLEMAS = 'Esta versão do roteiro tem problemas e não pode ser aprovada.'

async function sujeitoDoUsuario(usuarioId: string): Promise<Sujeito> {
  const papeis = await db.usuarioPapel.findMany({
    where: { usuarioId },
    select: { papel: true, clienteId: true },
  })
  return {
    usuarioId,
    papeis: papeis.map((p) => ({ papel: converterPapelDoBanco(p.papel), clienteId: p.clienteId })),
  }
}

/**
 * O dono aprova o roteiro (spec 3.3/3.4): a revisão tem de ser a última, o roteiro esperar o dono e a versão não
 * ter problemas de validação (3 inválidas chegam ao dono, mas não se aprovam). Cria uma etapa `aguardando` por
 * etapa da revisão, marca o roteiro `aprovado` e põe o plano mestre da ideia (sem etapa) em `cancelado`: o roteiro
 * vale no lugar dele e a ideia deixa de ser candidata ao turno por ele. Travas: ideia → plano → roteiro.
 */
export async function aprovarRoteiro(
  usuarioId: string,
  roteiroId: string,
  revisaoId: string,
  agora: Date = new Date(),
): Promise<void> {
  const sujeito = await sujeitoDoUsuario(usuarioId)
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  // as etapas abrem demandas sozinhas com o dono como autor: a mesma permissão de `aprovarPlanoMestre` (A16)
  exigirPermissao(sujeito, 'projetos.gerenciar')
  if (!moduloAtivo('estudio')) throw new ErroDeDominio('Ideia não encontrada.')
  const achado = await db.roteiro.findUnique({
    where: { id: roteiroId },
    select: { ideiaId: true },
  })
  const ideia = achado
    ? await db.ideia.findUnique({
        where: { id: achado.ideiaId },
        select: { id: true, clienteId: true, projetoId: true },
      })
    : null
  const leitor = await escopoDoLeitor(sujeito, 'desenvolvimento.ler')
  if (!achado || !ideia || !podeVerIdeia(ideia, leitor)) {
    throw new ErroDeDominio('Ideia não encontrada.')
  }
  const ideiaId = achado.ideiaId
  await db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
    await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} AND "etapaId" IS NULL FOR UPDATE`
    await tx.$executeRaw`SELECT 1 FROM "Roteiro" WHERE "id" = ${roteiroId} FOR UPDATE`
    const roteiro = await tx.roteiro.findUniqueOrThrow({ where: { id: roteiroId } })
    if (roteiro.estado !== 'aguardando_dono') throw new ErroDeDominio(ROTEIRO_NAO_ESPERA)
    const ultima = await tx.revisaoDoRoteiro.findFirstOrThrow({
      where: { roteiroId },
      orderBy: { numero: 'desc' },
    })
    if (ultima.id !== revisaoId) throw new ErroDeDominio(ROTEIRO_MUDOU(ultima.numero))
    const conteudo = respostaDaConsolidacaoSchema.safeParse(ultima.conteudo)
    if (
      ultima.problemas !== null ||
      ultima.estado === 'invalida' ||
      !conteudo.success ||
      conteudo.data.tipo !== 'roteiro'
    ) {
      throw new ErroDeDominio(ROTEIRO_COM_PROBLEMAS)
    }
    const etapas = conteudo.data.etapas
    await tx.etapaDoRoteiro.createMany({
      data: etapas.map((e) => ({
        roteiroId,
        chave: e.chave,
        titulo: e.titulo,
        objetivo: e.objetivo,
        materiais: e.materiais,
        telas: e.telas,
        dependeDe: e.dependeDe,
        criteriosDeSaida: json(e.criteriosDeSaida),
        aguarda: e.aguarda,
        foraDoEscopo: json(e.foraDoEscopo),
        estado: 'aguardando',
      })),
    })
    await tx.revisaoDoRoteiro.update({ where: { id: ultima.id }, data: { estado: 'aprovada' } })
    await tx.roteiro.update({
      where: { id: roteiroId },
      data: { estado: 'aprovado', aprovadoPorId: usuarioId, aprovadoEm: agora },
    })
    // o plano mestre da ideia não segue: o roteiro vale no lugar dele
    await tx.planoMestre.updateMany({
      where: { ideiaId, etapaId: null, estado: { in: ['consolidando', 'em_critica'] } },
      data: { estado: 'cancelado' },
    })
    await avisar(tx, ideiaId, `Roteiro aprovado: ${etapas.length} etapas.`, agora)
    await etapasParaDetalhar(tx, roteiroId, agora)
  })
}

const ETAPA_NAO_PARADA = 'Esta etapa não está parada.'

/**
 * O dono retoma uma etapa parada (spec 3.5): mesma permissão e mesma conferência de leitor de `aprovarRoteiro`;
 * só de `parada`, com o roteiro aprovado. Parada por `importantes_sem_decisao`: retomar aceita o risco dos
 * importantes e o plano fica `pronto` (`aceitarRiscoDaEtapa`). Parada por `base_nao_foi_ao_ar`: grava `retomadaEm`
 * e as encerradas até aqui deixam de contar (Ruling 21). Nos outros casos, a etapa volta a `detalhando` com `detalhandoDesde = agora` (as falhas
 * contam do zero) e o plano dela que não chegou a ser aprovado recomeça (`consolidando`, rodadas do crítico do zero,
 * as revisões em aberto `substituida`): o próximo `detalhar_etapa` é um início. A etapa que já tinha o plano
 * aprovado (parou por uma demanda própria encerrada sem ir ao ar) volta a `em_execucao`. Depois de
 * `divisoes_esgotadas`, a raiz continua com `divisoes >= MAX_DIVISOES`: um novo `dividir` para a etapa de novo
 * (`aplicarDivisao`), e o pacote diz `divisoesRestantes = 0`. O cartão do Decidir sai com a parada. Travas:
 * planejamento → ideia → planos → roteiro (a vez do plano muda).
 */
export async function retomarEtapa(
  usuarioId: string,
  etapaId: string,
  agora: Date = new Date(),
): Promise<void> {
  const sujeito = await sujeitoDoUsuario(usuarioId)
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  exigirPermissao(sujeito, 'projetos.gerenciar')
  if (!moduloAtivo('estudio')) throw new ErroDeDominio('Ideia não encontrada.')
  const achada = await db.etapaDoRoteiro.findUnique({
    where: { id: etapaId },
    select: { roteiro: { select: { ideiaId: true } } },
  })
  const ideia = achada
    ? await db.ideia.findUnique({
        where: { id: achada.roteiro.ideiaId },
        select: { id: true, clienteId: true, projetoId: true },
      })
    : null
  const leitor = await escopoDoLeitor(sujeito, 'desenvolvimento.ler')
  if (!achada || !ideia || !podeVerIdeia(ideia, leitor)) {
    throw new ErroDeDominio('Ideia não encontrada.')
  }
  const ideiaId = ideia.id
  await db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
    await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
    await tx.$executeRaw`SELECT 1 FROM "Roteiro" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
    const etapa = await tx.etapaDoRoteiro.findUniqueOrThrow({
      where: { id: etapaId },
      include: { roteiro: { select: { estado: true } }, planoMestre: true },
    })
    if (etapa.estado !== 'parada' || etapa.roteiro.estado !== 'aprovado') {
      throw new ErroDeDominio(ETAPA_NAO_PARADA)
    }
    // importantes sem decisão: retomar é aceitar o risco deles (Ruling 22); sem esse ponto, recomeça do zero
    const aceitos =
      etapa.motivoDaParada === 'importantes_sem_decisao'
        ? await aceitarRiscoDaEtapa(tx, etapa, usuarioId, agora)
        : null
    if (aceitos === null) await retomarNaTransacao(tx, etapa, agora)
    await avisar(
      tx,
      ideiaId,
      aceitos === null
        ? `Você retomou a etapa ${etapa.chave}.`
        : mensagemDoRiscoAceito(etapa.chave, aceitos),
      agora,
    )
    // a etapa retomada sem a demanda encerrada pode já estar no ar, e a próxima, pronta (Ruling 21)
    await etapasParaDetalhar(tx, etapa.roteiroId, agora)
    await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  })
}
