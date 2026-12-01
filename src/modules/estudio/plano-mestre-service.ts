/**
 * Escritas do plano mestre (P2, E13a). "Consolidar plano" grava o pedido (`PlanoMestre.estado = 'consolidando'`) e
 * o turno `consolidar` do parceiro responde com uma demanda ou um plano mestre (`turno-plano-mestre.ts`). Nada
 * aqui abre demanda. Ordem das travas: TRAVA_DO_PLANEJAMENTO (só quem encerra turno) → TRAVA_DA_IDEIA → linha da
 * ideia → linha do plano mestre.
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { TRAVA_DO_PLANEJAMENTO } from '@/modules/fabrica-operacao/turnos-reserva'
import { telasParaConsolidar, versoesEscolhidas } from './canvas-consolidacao'
import { podeConsolidar, podeVerIdeia, type EstadoDaIdeia } from './model'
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
      ultimoAvisoEm: null,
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
