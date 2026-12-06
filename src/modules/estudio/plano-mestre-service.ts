/**
 * Escritas do plano mestre (P2, E13a). "Consolidar plano" grava o pedido (`PlanoMestre.estado = 'consolidando'`) e
 * o turno `consolidar` do parceiro responde com uma demanda ou um plano mestre (`turno-plano-mestre.ts`). As
 * decisões do dono sobre a crítica (E15a): decidir um achado, pedir correção e pedir a revisão do crítico. Nada
 * aqui abre demanda. Ordem das travas: TRAVA_DO_PLANEJAMENTO (quem encerra turno ou muda a vez do plano) →
 * TRAVA_DA_IDEIA → linha da ideia → linha do plano mestre.
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { Prisma } from '@prisma/client'
import { herdarFilaDaIdeia } from '@/modules/fabrica-operacao/fila-do-banco'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { texto as textoDoContrato } from '@/modules/fabrica-operacao/contrato-do-planejamento'
import { responderNoPlanejamento } from '@/modules/fabrica-operacao/planejamento'
import { TRAVA_DO_PLANEJAMENTO } from '@/modules/fabrica-operacao/turnos-reserva'
import { moduloAtivo } from '@/lib/modulos'
import { abrirDemanda, TRAVA_DOS_EVENTOS_SQL } from '@/modules/demandas/service'
import { telasParaConsolidar, versoesEscolhidas } from './canvas-consolidacao'
import { respostaDaConsolidacaoSchema } from './contrato'
import { nivelDaTela, podeConsolidar, podeVerIdeia, type EstadoDaIdeia } from './model'
import {
  achadosDaRevisao,
  ehAcaoNoAchado,
  ehEstadoDoPlanoMestre,
  estadoDepoisDaCritica,
  filhasDaAprovacao,
  lerBaseDoPainel,
  lerCritica,
  podeAprovarPlanoMestre,
  PODE_APROVAR,
  type AcaoNoAchado,
} from './plano-mestre'
import {
  conferirClientesDoEscopo,
  conferirEscopo,
  fotoDaConsolidacao,
  MAX_TITULO,
  TRAVA_DA_IDEIA,
  type Consolidacao,
} from './service'
import { cancelarRoteiroAberto, recusarComRoteiroAprovado } from './roteiro-service'
import { painelDoPlano } from './turno-plano-mestre'

type Tx = Prisma.TransactionClient

/** Estados em que o plano está andando sozinho: um pedido novo não muda nada (clique duplo). */
const EM_CURSO = ['consolidando', 'em_critica', 'uma_demanda'] as const
export const PLANO_JA_APROVADO = 'Este plano já foi aprovado.'

/** A ideia e a linha dela presas, na ordem de quem escreve na conversa (ideia → linha). */
async function travarIdeia(tx: Tx, ideiaId: string): Promise<void> {
  await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
  await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
}

/** O que `podeConsolidar` confere, menos a pendência que bloqueia (vai para o `aguarda` das filhas). */
async function podePedir(
  tx: Tx | typeof db,
  ideiaId: string,
  projetoId: string | null,
  agora: Date,
) {
  const ideia = await tx.ideia.findUniqueOrThrow({
    where: { id: ideiaId },
    select: { estado: true },
  })
  const mensagensDoDono = await tx.mensagemDaIdeia.count({ where: { ideiaId, autor: 'dono' } })
  const turnosEmCurso = await tx.turnoDePlanejamento.count({
    where: { ideiaId, encerradoEm: null, reservaExpiraEm: { gt: agora } },
  })
  const projeto =
    projetoId === null
      ? null
      : await tx.projeto.findUnique({ where: { id: projetoId }, select: { motorPadrao: true } })
  return podeConsolidar({
    estado: ideia.estado as EstadoDaIdeia,
    turnoEmCurso: turnosEmCurso > 0,
    mensagensDoDono,
    pendenciasQueBloqueiam: 0,
    projeto,
  })
}

/**
 * "Consolidar plano" (decisão 4): confere como `consolidarIdeia` (projeto, clientes do escopo, motor v2, telas
 * escolhidas), exceto a pendência que bloqueia, e grava o pedido. O turno `consolidar` decide entre uma demanda
 * e um plano mestre. Plano em curso: idempotente; aprovado: recusa; cancelado ou esperando o dono: reabre.
 */
export async function pedirConsolidacao(
  s: Sujeito,
  ideiaId: string,
  e: Consolidacao,
  agora: Date = new Date(),
): Promise<{ planoMestreId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  // a `uma` demanda nasce deste clique (consentimento do dono, decisão 4), como o `criarDemanda`
  exigirPermissao(s, 'projetos.gerenciar')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { titulo: true, clienteId: true, projetoId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
  await recusarComRoteiroAprovado(db, ideiaId)
  if (ideia.projetoId !== null && e.projetoId !== null && e.projetoId !== ideia.projetoId) {
    throw new ErroDeDominio('O projeto desta ideia já foi escolhido.')
  }
  const projetoId = ideia.projetoId ?? e.projetoId
  const antes = await podePedir(db, ideiaId, projetoId, agora)
  if (!antes.ok) throw new ErroDeDominio(antes.motivo)
  if (projetoId === null) throw new ErroDeDominio('Escolha o projeto onde a demanda vai nascer.')
  if (ideia.projetoId === null) {
    await conferirEscopo({ clienteId: ideia.clienteId, projetoId })
    await conferirClientesDoEscopo(db, ideiaId, projetoId)
  }
  if (e.repositorioId !== null) {
    const repo = await db.repositorioGitHub.findFirst({
      where: {
        id: e.repositorioId,
        projetoId,
        removidoDaInstalacaoEm: null,
        arquivadoNoGitHub: false,
      },
      select: { id: true },
    })
    if (!repo) throw new ErroDeDominio('Repositório não encontrado.')
  }
  const escolhidas = [...new Set(e.telas ?? [])]
  const titulo = (e.titulo ?? ideia.titulo).trim().slice(0, MAX_TITULO) || ideia.titulo

  return db.$transaction(async (tx) => {
    await travarIdeia(tx, ideiaId)
    // relido sob a trava: o roteiro pode ter sido aprovado no meio
    await recusarComRoteiroAprovado(tx, ideiaId)
    const agoraNaTrava = await podePedir(tx, ideiaId, projetoId, agora)
    if (!agoraNaTrava.ok) throw new ErroDeDominio(agoraNaTrava.motivo)
    if (ideia.projetoId === null) await conferirClientesDoEscopo(tx, ideiaId, projetoId)
    const existente = await planoPreso(tx, ideiaId)
    if (existente?.estado === 'aprovado') throw new ErroDeDominio(PLANO_JA_APROVADO)
    if (existente && (EM_CURSO as readonly string[]).includes(existente.estado)) {
      return { planoMestreId: existente.id }
    }
    if (escolhidas.length > 0) {
      await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id IN (${Prisma.join(escolhidas)}) ORDER BY id FOR UPDATE`
    }
    const telas = versoesEscolhidas(await telasParaConsolidar(tx, ideiaId), escolhidas)
    if (!telas.ok) throw new ErroDeDominio(telas.motivo)
    // o pedido novo começa do zero: o roteiro antigo (ainda não aprovado) não é retomado
    await cancelarRoteiroAberto(tx, ideiaId)
    const dados = {
      estado: 'consolidando',
      projetoId,
      repositorioId: e.repositorioId,
      telas: escolhidas,
      titulo,
      temTela: e.temTela || escolhidas.length > 0,
      rodadasSemODono: 0,
      pedidoDoDono: null,
      pedidoPorId: s.usuarioId,
    }
    const plano = existente
      ? await tx.planoMestre.update({
          where: { id: existente.id },
          data: dados,
          select: { id: true },
        })
      : await tx.planoMestre.create({ data: { ideiaId, ...dados }, select: { id: true } })
    await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
    return { planoMestreId: plano.id }
  })
}

/** A ideia tem demanda de origem ("Levar ao Estúdio")? Só decide o caminho; o service confere tudo de novo. */
export async function ideiaNasceuDeDemanda(ideiaId: string): Promise<boolean> {
  const ideia = await db.ideia.findUnique({ where: { id: ideiaId }, select: { demandaId: true } })
  return ideia?.demandaId != null
}

/**
 * "Consolidar" de uma ideia que nasceu de uma demanda ("Levar ao Estúdio"): nenhuma demanda nova. O painel da
 * ideia (`descricaoDaIdeia`, até 4000 caracteres) vira a resposta do dono no planejamento da demanda de origem,
 * a ideia fica `consolidada` e os turnos abertos terminam como obsoletos.
 */
export async function consolidarNaDemanda(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<{ demandaId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { clienteId: true, projetoId: true, demandaId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
  // com o roteiro aprovado, consolidar deixaria as etapas vivas órfãs (C1)
  await recusarComRoteiroAprovado(db, ideiaId)
  if (ideia.demandaId === null) throw new ErroDeDominio('Esta ideia não nasceu de uma demanda.')
  const demandaId = ideia.demandaId
  const conferirDemanda = async (tx: Tx | typeof db) => {
    const d = await tx.demanda.findUnique({
      where: { id: demandaId },
      select: { motor: true, encerrada: true, entregueEm: true, projetoId: true },
    })
    if (!d || d.motor !== 'v2') throw new ErroDeDominio('Demanda não encontrada.')
    if (d.encerrada !== null || d.entregueEm !== null) {
      throw new ErroDeDominio('A demanda já foi entregue ou encerrada.')
    }
    return d
  }
  const demanda = await conferirDemanda(db)
  const antes = await fotoDaConsolidacao(db, ideiaId, demanda.projetoId, agora)
  if (!antes.pode.ok) throw new ErroDeDominio(antes.pode.motivo)

  // uma transação só: a resposta na demanda e a ideia consolidada confirmam ou desfazem juntas, e o segundo
  // clique (ou envio simultâneo) espera a trava e encontra a ideia já consolidada, sem gravar outra resposta
  await db.$transaction(async (tx) => {
    // ordem das travas: TRAVA_DO_PLANEJAMENTO → TRAVA_DA_IDEIA → linha da ideia → linha do plano mestre
    await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
    await travarIdeia(tx, ideiaId)
    const atual = await tx.ideia.findUniqueOrThrow({
      where: { id: ideiaId },
      select: { estado: true },
    })
    if (atual.estado === 'consolidada') throw new ErroDeDominio('Esta ideia já virou demanda.')
    await recusarComRoteiroAprovado(tx, ideiaId)
    const naTrava = await conferirDemanda(tx)
    const foto = await fotoDaConsolidacao(tx, ideiaId, naTrava.projetoId, agora)
    if (!foto.pode.ok) throw new ErroDeDominio(foto.pode.motivo)
    // a resposta do dono no planejamento da demanda, na mesma transação (já com a trava do planejamento)
    await responderNoPlanejamento(s, demandaId, { texto: foto.descricao }, agora, tx)
    await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
    await tx.planoMestre.updateMany({
      where: {
        ideiaId,
        etapaId: null,
        estado: { in: ['consolidando', 'em_critica', 'espera_o_dono', 'pronto'] },
      },
      data: { estado: 'cancelado' },
    })
    await cancelarRoteiroAberto(tx, ideiaId)
    await tx.turnoDePlanejamento.updateMany({
      where: { ideiaId, encerradoEm: null },
      data: {
        encerradoEm: agora,
        reservaExpiraEm: null,
        resultado: { tipo: 'obsoleto', motivo: 'a ideia foi consolidada na demanda' },
      },
    })
    await tx.ideia.update({
      where: { id: ideiaId },
      data: { estado: 'consolidada', atualizadaEm: agora },
    })
  })
  return { demandaId }
}

/** A linha do plano mestre da ideia presa (`FOR UPDATE`), depois da ideia. */
async function planoPreso(tx: Tx, ideiaId: string) {
  const linhas = await tx.$queryRaw<{ id: string; estado: string }[]>`
    SELECT "id", "estado" FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} AND "etapaId" IS NULL FOR UPDATE`
  return linhas[0] ?? null
}

/**
 * "Voltar à conversa" com o plano ainda não aprovado: o plano fica `cancelado` (as revisões ficam, histórico) e o
 * turno `consolidar` aberto termina como obsoleto. A conversa segue de onde estava.
 */
export async function cancelarConsolidacao(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  await db.$transaction(async (tx) => {
    // a mesma trava de quem pega e aplica o turno, antes da ideia (ordem das travas)
    await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
    await travarIdeia(tx, ideiaId)
    const ideia = await tx.ideia.findUnique({
      where: { id: ideiaId },
      select: { clienteId: true, projetoId: true },
    })
    if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
    const plano = await planoPreso(tx, ideiaId)
    if (!plano) throw new ErroDeDominio('Esta ideia não tem plano mestre.')
    if (plano.estado === 'aprovado') throw new ErroDeDominio(PLANO_JA_APROVADO)
    if (plano.estado === 'uma_demanda') {
      throw new ErroDeDominio('Esta ideia já vai virar uma demanda.')
    }
    if (plano.estado === 'cancelado') return
    await tx.planoMestre.update({ where: { id: plano.id }, data: { estado: 'cancelado' } })
    await cancelarRoteiroAberto(tx, ideiaId)
    await tx.turnoDePlanejamento.updateMany({
      where: { ideiaId, finalidade: 'consolidar', encerradoEm: null },
      data: {
        encerradoEm: agora,
        reservaExpiraEm: null,
        resultado: { tipo: 'obsoleto', motivo: 'o dono voltou à conversa' },
      },
    })
    await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  })
}

// ---------------------------------------------------------------- crítica (E15a)

export const ACHADO_JA_DECIDIDO = 'Este achado já foi decidido.'
export const REVISAO_SUBSTITUIDA = 'Esta versão do plano já foi substituída.'
export const ESPERE_O_PARCEIRO = 'Espere o parceiro terminar.'
const LIMITE_DA_NOTA = 1000
const LIMITE_DO_PEDIDO = 4000

const notaSchema = textoDoContrato(0, LIMITE_DA_NOTA)
const pedidoSchema = textoDoContrato(1, LIMITE_DO_PEDIDO)

/** A ideia lida pelo leitor (sem acesso: "Ideia não encontrada.", sem dizer que existe). */
async function ideiaDoLeitor(s: Sujeito, ideiaId: string | null) {
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia =
    ideiaId === null
      ? null
      : await db.ideia.findUnique({
          where: { id: ideiaId },
          select: { id: true, clienteId: true, projetoId: true },
        })
  if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
  return ideia
}

/** Planejamento → ideia → linha da ideia → linha do plano: a mesma ordem de quem pega e aplica os turnos. */
async function travarParaODono(tx: Tx, ideiaId: string) {
  await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
  await travarIdeia(tx, ideiaId)
  const preso = await planoPreso(tx, ideiaId)
  return preso ? tx.planoMestre.findUniqueOrThrow({ where: { id: preso.id } }) : null
}

/** Um turno do plano (consolidar ou crítico) ainda correndo: o dono espera para mudar a vez. */
async function turnoDoPlanoEmCurso(tx: Tx, ideiaId: string, agora: Date): Promise<boolean> {
  const n = await tx.turnoDePlanejamento.count({
    where: {
      ideiaId,
      finalidade: { in: ['consolidar', 'criticar_plano'] },
      encerradoEm: null,
      reservaExpiraEm: { gt: agora },
    },
  })
  return n > 0
}

const juntarPedidos = (antes: string | null, novo: string) =>
  antes === null || antes.trim() === '' ? novo : `${antes}\n\n${novo}`

/**
 * O dono decide um achado do crítico (tela 7). A revisão tem de ser a última do plano e já criticada; a ação tem de
 * valer para a classe do achado; cada achado é decidido uma vez (a mesma decisão de novo não muda nada). `corrigir` grava o texto do achado (com a nota)
 * em `pedidoDoDono`, zera as rodadas e o parceiro refaz (rodada nova); `discordar` (bloqueador) e `aceitar_risco`
 * (importante) só registram, e o plano é recalculado: sem bloqueador aberto a revisão vale como `criticada`.
 */
export async function decidirAchado(
  s: Sujeito,
  revisaoId: string,
  e: { indice: number; acao: AcaoNoAchado; nota?: string },
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const lida = await db.revisaoDoPlanoMestre.findUnique({
    where: { id: revisaoId },
    select: { planoMestre: { select: { ideiaId: true } } },
  })
  const ideia = await ideiaDoLeitor(s, lida?.planoMestre.ideiaId ?? null)
  if (!ehAcaoNoAchado(e.acao) || !Number.isInteger(e.indice) || e.indice < 0) {
    throw new ErroDeDominio('Esta ação não vale para este achado.')
  }
  const nota = notaSchema.safeParse(e.nota ?? '')
  if (!nota.success) throw new ErroDeDominio('A nota é longa demais.')
  await db.$transaction(async (tx) => {
    const plano = await travarParaODono(tx, ideia.id)
    const revisao = await tx.revisaoDoPlanoMestre.findUnique({
      where: { id: revisaoId },
      include: { decisoes: true },
    })
    if (!plano || !revisao || revisao.planoMestreId !== plano.id) {
      throw new ErroDeDominio('Ideia não encontrada.')
    }
    if (plano.estado === 'aprovado') throw new ErroDeDominio(PLANO_JA_APROVADO)
    const ultima = await tx.revisaoDoPlanoMestre.findFirst({
      where: { planoMestreId: plano.id },
      orderBy: { numero: 'desc' },
      select: { id: true },
    })
    if (ultima?.id !== revisao.id || revisao.estado === 'substituida') {
      throw new ErroDeDominio(REVISAO_SUBSTITUIDA)
    }
    const decisoes = revisao.decisoes.map((d) => ({
      indice: d.indice,
      acao: d.acao as AcaoNoAchado,
      nota: d.nota,
      por: d.decididoPorId ?? '',
      em: d.decididoEm,
    }))
    // clique duplo: a mesma decisão já gravada não muda nada (nem espera o parceiro)
    const jaDecidido = decisoes.find((d) => d.indice === e.indice)
    if (jaDecidido?.acao === e.acao) return
    if (
      plano.estado === 'cancelado' ||
      plano.estado === 'uma_demanda' ||
      plano.estado === 'consolidando'
    ) {
      throw new ErroDeDominio('Este plano não está esperando decisões.')
    }
    if (await turnoDoPlanoEmCurso(tx, ideia.id, agora)) throw new ErroDeDominio(ESPERE_O_PARCEIRO)
    if (lerCritica(revisao.critica) === null) {
      throw new ErroDeDominio('O crítico ainda não revisou esta versão.')
    }
    const achado = achadosDaRevisao(revisao.critica, decisoes)[e.indice]
    if (!achado) throw new ErroDeDominio('Achado não encontrado.')
    if (achado.decisao !== null) throw new ErroDeDominio(ACHADO_JA_DECIDIDO)
    if (!achado.acoes.includes(e.acao)) {
      throw new ErroDeDominio('Esta ação não vale para este achado.')
    }
    const textoDaNota = nota.data === '' ? null : nota.data
    await tx.decisaoSobreAchado.create({
      data: {
        revisaoId: revisao.id,
        indice: achado.indice,
        gravidade: achado.gravidade,
        texto: achado.texto,
        acao: e.acao,
        nota: textoDaNota,
        decididoPorId: s.usuarioId,
        decididoEm: agora,
      },
    })
    if (e.acao === 'corrigir') {
      const pedido = textoDaNota ? `${achado.texto}\nNota do dono: ${textoDaNota}` : achado.texto
      await tx.planoMestre.update({
        where: { id: plano.id },
        data: {
          estado: 'em_critica',
          pedidoDoDono: juntarPedidos(plano.pedidoDoDono, pedido),
          rodadasSemODono: 0,
        },
      })
    } else {
      const achados = achadosDaRevisao(revisao.critica, [
        ...decisoes,
        { indice: achado.indice, acao: e.acao, nota: textoDaNota, por: s.usuarioId, em: agora },
      ])
      const semBloqueador = !achados.some(
        (a) => a.classe === 'bloqueador' && a.decisao?.acao !== 'discordar',
      )
      if (semBloqueador && revisao.estado === 'validada') {
        await tx.revisaoDoPlanoMestre.update({
          where: { id: revisao.id },
          data: { estado: 'criticada' },
        })
      }
      // um pedido de correção ainda não lido pelo parceiro continua valendo (rodada nova já pedida)
      if (plano.pedidoDoDono === null) {
        const { estado } = estadoDepoisDaCritica({
          achados,
          rodadasSemODono: plano.rodadasSemODono,
        })
        await tx.planoMestre.update({ where: { id: plano.id }, data: { estado } })
      }
    }
    await tx.ideia.update({ where: { id: ideia.id }, data: { atualizadaEm: agora } })
  })
}

/**
 * "Pedir correção ao planejador" (depois da 3ª rodada, ou quando o dono quiser): rodada nova com o pedido do dono,
 * que zera as rodadas do crítico. Só com uma versão do plano mestre na mesa e nenhum turno do plano correndo.
 */
export async function pedirCorrecao(
  s: Sujeito,
  ideiaId: string,
  texto: string,
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  await ideiaDoLeitor(s, ideiaId)
  const pedido = pedidoSchema.safeParse(texto)
  if (!pedido.success) throw new ErroDeDominio('Escreva o que o planejador deve corrigir.')
  await db.$transaction(async (tx) => {
    const plano = await travarParaODono(tx, ideiaId)
    if (!plano) throw new ErroDeDominio('Esta ideia não tem plano mestre.')
    if (plano.estado === 'aprovado') throw new ErroDeDominio(PLANO_JA_APROVADO)
    if (!['em_critica', 'espera_o_dono', 'pronto'].includes(plano.estado)) {
      throw new ErroDeDominio('Este plano não está esperando decisões.')
    }
    if (await turnoDoPlanoEmCurso(tx, ideiaId, agora)) throw new ErroDeDominio(ESPERE_O_PARCEIRO)
    const revisoes = await tx.revisaoDoPlanoMestre.count({ where: { planoMestreId: plano.id } })
    if (revisoes === 0) throw new ErroDeDominio('Ainda não há uma versão do plano para corrigir.')
    await tx.planoMestre.update({
      where: { id: plano.id },
      data: {
        estado: 'em_critica',
        pedidoDoDono: juntarPedidos(plano.pedidoDoDono, pedido.data),
        rodadasSemODono: 0,
      },
    })
    await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  })
}

/**
 * "Pedir revisão do crítico" (tela 6): a última versão válida ainda sem crítica já está na vez (idempotente; se o
 * plano esperava o dono depois de falhas do crítico, volta à crítica); já criticada → recusa.
 */
export async function pedirRevisaoDoCritico(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  await ideiaDoLeitor(s, ideiaId)
  await db.$transaction(async (tx) => {
    const plano = await travarParaODono(tx, ideiaId)
    if (!plano) throw new ErroDeDominio('Esta ideia não tem plano mestre.')
    if (plano.estado === 'aprovado') throw new ErroDeDominio(PLANO_JA_APROVADO)
    const ultima = await tx.revisaoDoPlanoMestre.findFirst({
      where: { planoMestreId: plano.id },
      orderBy: { numero: 'desc' },
      select: { estado: true, critica: true, conteudo: true },
    })
    const ehPlanoMestre = (ultima?.conteudo as { tipo?: unknown } | null)?.tipo === 'plano_mestre'
    if (!ultima || !ehPlanoMestre || !['validada', 'criticada'].includes(ultima.estado)) {
      throw new ErroDeDominio('Ainda não há uma versão válida do plano para o crítico revisar.')
    }
    if (ultima.critica !== null) throw new ErroDeDominio('O crítico já revisou esta versão.')
    if (plano.estado === 'em_critica') return
    if (plano.estado !== 'espera_o_dono') {
      throw new ErroDeDominio('Este plano não está esperando decisões.')
    }
    await tx.planoMestre.update({ where: { id: plano.id }, data: { estado: 'em_critica' } })
    await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  })
}

// ---------------------------------------------------------------- aprovação (E14a)

export const PLANO_MUDOU = (numero: number) =>
  `O plano mudou: veja a versão ${numero} antes de aprovar.`
export const TELA_MUDOU = 'Uma tela mudou depois do plano; consolide de novo.'
export const REPOSITORIO_SAIU = (ordem: number) =>
  `O repositório da demanda ${ordem} não está mais disponível; consolide de novo.`
export const PROJETO_ARQUIVADO = 'Projeto arquivado não recebe demandas.'
export const MENSAGEM_DA_APROVACAO =
  'Plano aprovado. A Fábrica recebeu a demanda 1; as outras começam sozinhas quando as anteriores estiverem no ar.'

/**
 * O núcleo da aprovação de um plano mestre, para o dono (`aprovarPlanoMestre`) e para o plano de uma etapa do
 * roteiro aprovado pelo crítico (`abrirEtapasAprovadas`, `aprovadoPorId = null`): sobre a última revisão (quem chama
 * já a conferiu), presas as telas do plano, lê as telas aprovadas agora (versão nova esperando: `TELA_MUDOU`), abre
 * todas as filhas pelo `abrirDemanda` (motor v2) em ordem topológica, com as dependências por id, o escopo aprovado
 * (a política das filhas lê dele, revisão do #381), os critérios, as telas e a fila de contas e os tetos herdados da
 * ideia; libera quem não depende de nada e marca a revisão e o plano aprovados. Quem chama já segura, nesta ordem,
 * a trava dos eventos, a da ideia, a linha da ideia e a do plano. Qualquer falha desfaz todas as filhas.
 */
export async function abrirFilhasDoPlano(
  tx: Tx,
  planoId: string,
  aprovadoPorId: string | null,
  agora: Date,
  /** Quem fica como autor das filhas (sem ele, ninguém); por padrão, quem aprovou. */
  criadaPorId: string | null = aprovadoPorId,
): Promise<{ id: string; ordem: number; liberada: boolean }[]> {
  const plano = await tx.planoMestre.findUniqueOrThrow({ where: { id: planoId } })
  const ideiaId = plano.ideiaId
  const ideia = await tx.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
  const revisao = await tx.revisaoDoPlanoMestre.findFirstOrThrow({
    where: { planoMestreId: planoId },
    orderBy: { numero: 'desc' },
    include: { decisoes: true },
  })
  const conteudo = respostaDaConsolidacaoSchema.safeParse(revisao.conteudo)
  if (!conteudo.success || conteudo.data.tipo !== 'plano_mestre') {
    throw new ErroDeDominio(PODE_APROVAR.naoPronto)
  }
  // as telas do plano presas depois do plano mestre (ordem das travas; de novo na mesma transação não espera)
  const telasDoPlano = [...new Set(conteudo.data.demandas.flatMap((d) => d.telas))].sort()
  if (telasDoPlano.length > 0) {
    await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id IN (${Prisma.join(telasDoPlano)}) ORDER BY id FOR UPDATE`
  }
  const { ctx } = await painelDoPlano(tx, ideiaId, plano)
  const achados = achadosDaRevisao(
    revisao.critica,
    revisao.decisoes.map((d) => ({
      indice: d.indice,
      acao: d.acao as AcaoNoAchado,
      nota: d.nota,
      por: d.decididoPorId ?? '',
      em: d.decididoEm,
    })),
  )

  // as telas aprovadas lidas agora: cada uma tem de estar na base que o dono viu, sem versão nova esperando
  const lidas = await telasParaConsolidar(tx, ideiaId)
  const versaoDaTela = new Map<string, string>()
  const naBase = new Set(lerBaseDoPainel(revisao.baseDoPainel).telas)
  for (const t of lidas?.telas ?? []) {
    if (t.resultado.ok && naBase.has(t.resultado.versaoId)) {
      versaoDaTela.set(t.id, t.resultado.versaoId)
    }
  }
  if (telasDoPlano.some((t) => !versaoDaTela.has(t))) throw new ErroDeDominio(TELA_MUDOU)

  const painel = await tx.registroDaIdeia.findMany({
    where: { ideiaId, tipo: 'decisao', estado: 'aprovada' },
    orderBy: { criadoEm: 'asc' },
    select: { texto: true },
  })
  const materiais = await tx.materialDaIdeia.findMany({
    where: { ideiaId },
    orderBy: { criadoEm: 'asc' },
    select: { titulo: true },
  })
  const filhas = filhasDaAprovacao({
    plano: conteudo.data,
    tituloDaIdeia: plano.titulo,
    pedidoDoCliente: ideia.pedidoDoCliente,
    nivelDaIdeia: nivelDaTela(ideia.nivelDeExecucao),
    decisoesAprovadas: painel.map((r) => r.texto),
    materiais: materiais.map((m) => m.titulo),
    riscosAceitos: achados
      .filter((a) => a.classe === 'importante' && a.decisao?.acao === 'aceitar_risco')
      .map((a) => a.texto),
    pendenciasAbertas: ctx.pendenciasAbertas.map((p) => ({ id: p.id, texto: p.texto ?? '' })),
  })
  const ativos = new Set(ctx.repositorios)
  const ids = new Map<string, string>()
  const criadas: { id: string; ordem: number; liberada: boolean }[] = []
  const herdada = await herdarFilaDaIdeia(tx, ideia)
  for (const f of filhas) {
    if (!ativos.has(f.repositorioId)) throw new ErroDeDominio(REPOSITORIO_SAIU(f.ordem))
    const { id } = await abrirDemanda(
      tx,
      {
        projetoId: plano.projetoId,
        repositorioId: f.repositorioId,
        titulo: f.titulo,
        descricao: f.descricao,
        tipo: null,
        nivel: f.nivel,
        planejamentoPesado: ideia.planejamentoPesado,
        // o que o dono escolheu para a ideia vale para todas as filhas (Pergunta 10); vazio, a Fábrica escolhe
        modeloEscolhido: ideia.modeloEscolhido,
        // a fila de contas (sem as desligadas) e os tetos também; o gasto é de cada filha, do zero
        filaDeContas: herdada.filaDeContas,
        tetosApiUsd: herdada.tetosApiUsd,
        temTela: f.temTela,
        origem: 'flow',
        ...(criadaPorId ? { usuarioId: criadaPorId } : {}),
        ideiaId,
      },
      agora,
    )
    ids.set(f.chave, id)
    await tx.demanda.update({
      where: { id },
      data: {
        planoMestreId: plano.id,
        ordemNoPlano: f.ordem,
        dependeDe: f.dependeDe.map((c) => ids.get(c)!),
        aguardaDecisao: f.aguarda,
        criteriosDoPlano: f.criterios,
        escopoDoPlano: {
          ...f.escopo,
          foraDoEscopo: f.foraDoEscopo,
          // a política das filhas lê daqui (revisão do #381), não da ideia de agora
          pedidoDoCliente: ideia.pedidoDoCliente,
        },
        telasAprovadas: f.telas.map((t) => versaoDaTela.get(t)!),
        ...(f.liberadaNaAprovacao
          ? {
              liberadaEm: agora,
              liberacao: {
                em: agora.toISOString(),
                motivo: 'aprovacao',
                dependencias: [],
                pendencias: [],
              },
            }
          : {}),
      },
    })
    criadas.push({ id, ordem: f.ordem, liberada: f.liberadaNaAprovacao })
  }
  await tx.revisaoDoPlanoMestre.update({
    where: { id: revisao.id },
    data: { estado: 'aprovada' },
  })
  await tx.planoMestre.update({
    where: { id: plano.id },
    data: {
      estado: 'aprovado',
      aprovadoPorId,
      aprovadoEm: agora,
      revisaoAprovadaId: revisao.id,
      // o plano de uma etapa do roteiro, aprovado pelo crítico, abre sem o dono (spec 3.4)
      aprovadoAutomaticamente: aprovadoPorId === null,
    },
  })
  // o Canvas fica com o projeto (E10) e continua aberto para as próximas evoluções
  await tx.canvas.updateMany({ where: { ideiaId }, data: { projetoId: plano.projetoId } })
  return criadas
}

/**
 * O dono aprova o plano mestre (tela 8, decisão 9): confere de novo, dentro da transação e sob as travas, tudo o
 * que `podeAprovarPlanoMestre` confere (a revisão é a última, criticada, sem bloqueador aberto, importantes
 * decididos, mesmo painel, plano `pronto`, sem turno correndo, Fábrica 2.0 no projeto) e o **hash** do que a tela
 * mostrou; abre todas as filhas pelo núcleo comum (`abrirFilhasDoPlano`: `abrirDemanda` do motor v2, em ordem
 * topológica, com as dependências por id, o escopo aprovado, os critérios e as telas aprovadas lidas agora; libera
 * quem não depende de nada) e consolida a ideia. Qualquer falha
 * desfaz todas as filhas. Ordem das travas: eventos (compartilhada) → ideia → linha da ideia → plano mestre →
 * telas; sem a TRAVA_DO_PLANEJAMENTO (quem abre demanda nunca a pega). Clique duplo: o segundo espera a trava da
 * ideia e recebe "Este plano já foi aprovado.".
 */
export async function aprovarPlanoMestre(
  s: Sujeito,
  ideiaId: string,
  e: { revisaoId: string; hash: string },
  agora: Date = new Date(),
): Promise<{ demandas: { id: string; ordem: number; liberada: boolean }[] }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  // as filhas nascem deste clique, como no `criarDemanda`
  exigirPermissao(s, 'projetos.gerenciar')
  if (!moduloAtivo('estudio')) throw new ErroDeDominio('Ideia não encontrada.')
  await ideiaDoLeitor(s, ideiaId)
  return db.$transaction(async (tx) => {
    // a trava compartilhada dos eventos antes de tudo, como o `abrirDemanda` pega (ordem das travas, P2)
    await tx.$executeRaw(TRAVA_DOS_EVENTOS_SQL)
    await travarIdeia(tx, ideiaId)
    const preso = await planoPreso(tx, ideiaId)
    if (!preso) throw new ErroDeDominio('Esta ideia não tem plano mestre.')
    const plano = await tx.planoMestre.findUniqueOrThrow({ where: { id: preso.id } })
    if (plano.estado === 'aprovado') throw new ErroDeDominio(PLANO_JA_APROVADO)
    const ideia = await tx.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
    if (ideia.estado !== 'explorando') throw new ErroDeDominio(PODE_APROVAR.naoPronto)
    // o escopo pode ter mudado em "Como vamos trabalhar" desde o pedido
    if (ideia.projetoId === null) await conferirClientesDoEscopo(tx, ideiaId, plano.projetoId)
    const revisao = await tx.revisaoDoPlanoMestre.findUnique({
      where: { id: e.revisaoId },
      include: { decisoes: true },
    })
    if (!revisao || revisao.planoMestreId !== plano.id) {
      throw new ErroDeDominio('Esta versão do plano não é desta ideia.')
    }
    const ultima = await tx.revisaoDoPlanoMestre.findFirstOrThrow({
      where: { planoMestreId: plano.id },
      orderBy: { numero: 'desc' },
      select: { id: true, numero: true },
    })
    if (ultima.id !== revisao.id || revisao.hash !== e.hash) {
      throw new ErroDeDominio(PLANO_MUDOU(ultima.numero))
    }
    const conteudo = respostaDaConsolidacaoSchema.safeParse(revisao.conteudo)
    if (!conteudo.success || conteudo.data.tipo !== 'plano_mestre') {
      throw new ErroDeDominio(PODE_APROVAR.naoPronto)
    }
    // as telas do plano presas depois do plano mestre (ordem das travas)
    const telasDoPlano = [...new Set(conteudo.data.demandas.flatMap((d) => d.telas))].sort()
    if (telasDoPlano.length > 0) {
      await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id IN (${Prisma.join(telasDoPlano)}) ORDER BY id FOR UPDATE`
    }
    const { base: baseAgora } = await painelDoPlano(tx, ideiaId, plano)
    const turnos = await tx.turnoDePlanejamento.count({
      where: { ideiaId, encerradoEm: null, reservaExpiraEm: { gt: agora } },
    })
    const projeto = await tx.projeto.findUniqueOrThrow({
      where: { id: plano.projetoId },
      select: { motorPadrao: true, arquivadoEm: true },
    })
    const decisoes = revisao.decisoes.map((d) => ({
      indice: d.indice,
      acao: d.acao as AcaoNoAchado,
      nota: d.nota,
      por: d.decididoPorId ?? '',
      em: d.decididoEm,
    }))
    const achados = achadosDaRevisao(revisao.critica, decisoes)
    const pode = podeAprovarPlanoMestre({
      plano: { estado: ehEstadoDoPlanoMestre(plano.estado) ? plano.estado : 'cancelado' },
      revisao: {
        estado: revisao.estado,
        hash: revisao.hash,
        base: lerBaseDoPainel(revisao.baseDoPainel),
      },
      ultima: true,
      baseAgora,
      achados,
      turnoEmCurso: turnos > 0,
      moduloFabrica: moduloAtivo('fabrica-operacao'),
      motorV2: projeto.motorPadrao === 'v2',
    })
    if (!pode.ok) throw new ErroDeDominio(pode.motivo)
    if (projeto.arquivadoEm !== null) throw new ErroDeDominio(PROJETO_ARQUIVADO)
    const criadas = await abrirFilhasDoPlano(tx, plano.id, s.usuarioId, agora)
    await tx.turnoDePlanejamento.updateMany({
      where: { ideiaId, encerradoEm: null },
      data: {
        encerradoEm: agora,
        reservaExpiraEm: null,
        resultado: { tipo: 'obsoleto', motivo: 'o plano mestre foi aprovado' },
      },
    })
    await tx.ideia.update({
      where: { id: ideiaId },
      data: {
        estado: 'consolidada',
        ...(ideia.projetoId === null ? { projetoId: plano.projetoId } : {}),
        atualizadaEm: agora,
      },
    })
    await tx.mensagemDaIdeia.create({
      data: { ideiaId, autor: 'sistema', texto: MENSAGEM_DA_APROVACAO, criadaEm: agora },
    })
    return { demandas: criadas }
  })
}
