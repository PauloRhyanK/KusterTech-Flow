/**
 * Escritas do plano mestre (P2, E13a). "Consolidar plano" grava o pedido (`PlanoMestre.estado = 'consolidando'`) e
 * o turno `consolidar` do parceiro responde com uma demanda ou um plano mestre (`turno-plano-mestre.ts`). As
 * decisões do dono sobre a crítica (E15a): decidir um achado, pedir correção e pedir a revisão do crítico. Nada
 * aqui abre demanda. Ordem das travas: TRAVA_DO_PLANEJAMENTO (quem encerra turno ou muda a vez do plano) →
 * TRAVA_DA_IDEIA → linha da ideia → linha do plano mestre.
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { texto as textoDoContrato } from '@/modules/fabrica-operacao/contrato-do-planejamento'
import { TRAVA_DO_PLANEJAMENTO } from '@/modules/fabrica-operacao/turnos-reserva'
import { telasParaConsolidar, versoesEscolhidas } from './canvas-consolidacao'
import { podeConsolidar, podeVerIdeia, type EstadoDaIdeia } from './model'
import {
  achadosDaRevisao,
  ehAcaoNoAchado,
  estadoDepoisDaCritica,
  lerCritica,
  type AcaoNoAchado,
} from './plano-mestre'
import {
  conferirClientesDoEscopo,
  conferirEscopo,
  MAX_TITULO,
  TRAVA_DA_IDEIA,
  type Consolidacao,
} from './service'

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

/** A linha do plano mestre da ideia presa (`FOR UPDATE`), depois da ideia. */
async function planoPreso(tx: Tx, ideiaId: string) {
  const linhas = await tx.$queryRaw<{ id: string; estado: string }[]>`
    SELECT "id", "estado" FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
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
