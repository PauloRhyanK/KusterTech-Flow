/**
 * Ciclo de sincronia do Canvas com o Doop (decisão 7), rodado só pelo worker do Flow. O Flow é a fonte de
 * verdade: o que vem do Doop vira versão proposta, e a aprovação do Doop é só espelho da do Flow. As regras
 * estão em `planoDaSincronia`; aqui ficam os efeitos, cada um numa transação curta.
 */
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import {
  htmlComparavel,
  MAX_NOME_DA_TELA,
  MAX_TRILHA,
  normalizarNavegacao,
  planoDaSincronia,
  versaoVigente,
  type AcaoDaSincronia,
  type TelaParaSincronia,
} from './canvas'
import { avisarVersaoNovaDeTelaUsada, reabrirPedidoSobre } from './canvas-service'
import { ErroDoDoop, type ClienteDoop, type FrameNoDoop, type TipoDeErroDoDoop } from './doop'

export const INTERVALO_DA_SINCRONIA_MS = 20_000
export const CANVASES_POR_CICLO = 20

const MENSAGEM_DO_ERRO: Record<TipoDeErroDoDoop, string> = {
  fora_do_ar: 'O Doop não respondeu; mostrando as telas guardadas no Flow.',
  chave_recusada: 'A chave do Doop foi recusada; confira a instalação.',
  limite: 'O Doop pediu para esperar; tento de novo em seguida.',
  resposta_invalida:
    'O Doop respondeu de um jeito inesperado; mostrando as telas guardadas no Flow.',
  grande_demais:
    'Uma tela no Doop passou do tamanho aceito; diminua-a lá para voltar a sincronizar.',
}
const CANVAS_NAO_ENCONTRADO = 'O Doop não encontrou o canvas; confiro de novo no próximo ciclo.'
const CANVAS_APAGADO = 'O canvas foi apagado no Doop; as telas continuam guardadas no Flow.'
const ERRO_INTERNO = 'A sincronia com o Doop falhou; mostrando as telas guardadas no Flow.'

type Tx = Prisma.TransactionClient

const ehUnicoViolado = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'

async function travarTela(tx: Tx, telaId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id = ${telaId} FOR UPDATE`
}

export async function sincronizarCanvases(
  cliente: ClienteDoop,
  agora: Date,
): Promise<{ canvases: number; acoes: number; falhas: number }> {
  // Um canvas `flow` ainda sem par no Doop entra (passa a `doop`); um que voltou a `flow` com externoId
  // (canvas apagado no Doop) fica de fora.
  const canvases = await db.canvas.findMany({
    where: { OR: [{ editor: 'doop' }, { editor: 'flow', externoId: null }] },
    orderBy: [{ sincronizadoEm: { sort: 'asc', nulls: 'first' } }, { criadoEm: 'asc' }],
    take: CANVASES_POR_CICLO,
    select: { id: true, titulo: true, externoId: true, erroDeSincronia: true },
  })
  const resumo = { canvases: 0, acoes: 0, falhas: 0 }
  for (const canvas of canvases) {
    resumo.canvases++
    try {
      const acoes = await sincronizarUm(cliente, canvas, agora)
      if (acoes === null) continue // canvas apagado no Doop: já saiu da sincronia, com o aviso
      resumo.acoes += acoes
      await db.canvas.update({
        where: { id: canvas.id },
        data: { sincronizadoEm: agora, falhasDeSincronia: 0, erroDeSincronia: null },
      })
    } catch (e) {
      resumo.falhas++
      const tipo = e instanceof ErroDoDoop ? e.tipo : null
      if (!tipo) log.warn({ tarefa: 'sincronizar-canvas-doop' }, 'falha interna na sincronia')
      await db.canvas.update({
        where: { id: canvas.id },
        data: {
          sincronizadoEm: agora,
          falhasDeSincronia: { increment: 1 },
          erroDeSincronia: tipo ? MENSAGEM_DO_ERRO[tipo] : ERRO_INTERNO,
        },
      })
      // sem Doop ou sem chave, não insiste nos outros canvases
      if (tipo === 'fora_do_ar' || tipo === 'chave_recusada') break
    }
  }
  return resumo
}

/** Uma rodada de um canvas; devolve quantas ações executou, ou null quando o canvas sumiu do Doop. */
async function sincronizarUm(
  cliente: ClienteDoop,
  canvas: { id: string; titulo: string; externoId: string | null; erroDeSincronia: string | null },
  agora: Date,
): Promise<number | null> {
  if (canvas.externoId === null) {
    const { id } = await cliente.criarCanvas(canvas.titulo)
    await db.canvas.update({ where: { id: canvas.id }, data: { externoId: id, editor: 'doop' } })
    return 1
  }
  const doop = await cliente.lerCanvas(canvas.externoId)
  if (doop === null && canvas.erroDeSincronia !== CANVAS_NAO_ENCONTRADO) {
    // uma leitura só não basta para dar o canvas por apagado: confere de novo no próximo ciclo
    await db.canvas.update({
      where: { id: canvas.id },
      data: {
        erroDeSincronia: CANVAS_NAO_ENCONTRADO,
        falhasDeSincronia: { increment: 1 },
        sincronizadoEm: agora,
      },
    })
    return null
  }
  if (doop === null) {
    await db.canvas.update({
      where: { id: canvas.id },
      data: { editor: 'flow', erroDeSincronia: CANVAS_APAGADO, sincronizadoEm: agora },
    })
    return null
  }
  const telas = await telasParaSincronia(canvas.id)
  const acoes = planoDaSincronia({ canvas, telas, doop })
  for (const acao of acoes) await executar(cliente, canvas.id, acao, agora)
  return acoes.length
}

async function telasParaSincronia(canvasId: string): Promise<TelaParaSincronia[]> {
  const telas = await db.telaDoCanvas.findMany({
    where: { canvasId },
    orderBy: { ordem: 'asc' },
    include: {
      versoes: {
        where: { estado: { not: 'recusada' } },
        orderBy: { numero: 'desc' },
        select: { id: true, numero: true, estado: true, versaoExterna: true },
      },
    },
  })
  return telas.map((t) => {
    // a vigente, nunca uma `antiga`/`substituida` mais nova: a versão desatualizada do parceiro não vai ao Doop
    // por cima da edição do dono (decisão 14), e "Manter" leva a aprovada de volta
    const atual = versaoVigente(t.versoes)
    const aprovada = t.versoes.find((v) => v.estado === 'aprovada') ?? null
    return {
      id: t.id,
      nome: t.nome,
      trilha: t.trilha,
      largura: t.largura,
      altura: t.altura,
      externoId: t.externoId,
      versaoExterna: t.versaoExterna,
      removidaNoDoop: t.removidaNoDoopEm !== null,
      atual: atual && { id: atual.id, numero: atual.numero, versaoExterna: atual.versaoExterna },
      aprovada: aprovada && { id: aprovada.id, versaoExterna: aprovada.versaoExterna },
    }
  })
}

async function executar(
  cliente: ClienteDoop,
  canvasId: string,
  acao: AcaoDaSincronia,
  agora: Date,
): Promise<void> {
  switch (acao.tipo) {
    case 'criar_canvas':
      return
    case 'vincular_frame':
      return vincularFrame(acao.telaId, acao.frame)
    case 'criar_frame':
      return criarFrame(cliente, canvasId, acao.telaId)
    case 'trazer_tela_nova':
      return trazerTelaNova(cliente, canvasId, acao.frame)
    case 'trazer_edicao':
      return trazerEdicao(cliente, acao.telaId, acao.frameId, agora)
    case 'enviar_versao':
      return enviarVersao(cliente, canvasId, acao, agora)
    case 'espelhar_aprovacao':
      return espelharAprovacao(cliente, acao)
    case 'marcar_removida':
      return marcarRemovida(acao.telaId, agora)
  }
}

async function criarFrame(cliente: ClienteDoop, canvasId: string, telaId: string): Promise<void> {
  const [canvas, tela] = await Promise.all([
    db.canvas.findUniqueOrThrow({ where: { id: canvasId }, select: { externoId: true } }),
    db.telaDoCanvas.findUniqueOrThrow({ where: { id: telaId } }),
  ])
  if (!canvas.externoId || tela.externoId) return
  const frame = await cliente.criarFrame(canvas.externoId, {
    nome: tela.nome,
    pagina: tela.trilha,
    largura: tela.largura,
    altura: tela.altura,
  })
  // o frame nasce vazio; a versão atual vai no ciclo seguinte, com If-Match desta versão
  await db.telaDoCanvas.update({
    where: { id: telaId },
    data: {
      externoId: frame.id,
      versaoExterna: frame.versao,
      htmlNoDoop: '',
      aprovacaoExterna: 'draft',
    },
  })
}

/** O frame vazio que o Flow criou e não chegou a gravar: vira o frame da tela (o envio vem no ciclo seguinte). */
async function vincularFrame(telaId: string, frame: FrameNoDoop): Promise<void> {
  try {
    await db.telaDoCanvas.updateMany({
      where: { id: telaId, externoId: null },
      data: {
        externoId: frame.id,
        versaoExterna: frame.versao,
        htmlNoDoop: '',
        aprovacaoExterna: frame.aprovacao,
      },
    })
  } catch (e) {
    if (!ehUnicoViolado(e)) throw e
  }
}

async function trazerTelaNova(
  cliente: ClienteDoop,
  canvasId: string,
  frame: FrameNoDoop,
): Promise<void> {
  const lido = await cliente.lerHtml(frame.id)
  if (!lido) return
  try {
    await db.$transaction(async (tx) => {
      const ultima = await tx.telaDoCanvas.aggregate({ where: { canvasId }, _max: { ordem: true } })
      const tela = await tx.telaDoCanvas.create({
        data: {
          canvasId,
          nome: frame.nome.trim().slice(0, MAX_NOME_DA_TELA) || 'Tela sem nome',
          trilha: frame.pagina.trim().slice(0, MAX_TRILHA),
          ordem: (ultima._max.ordem ?? 0) + 1,
          largura: frame.largura,
          altura: frame.altura,
          externoId: frame.id,
          versaoExterna: lido.versao,
          htmlNoDoop: lido.html,
          aprovacaoExterna: frame.aprovacao,
        },
      })
      await tx.versaoDaTela.create({
        data: {
          telaId: tela.id,
          numero: 1,
          html: lido.html,
          autor: 'dono_no_doop',
          resumo: 'Criada no Doop',
          versaoExterna: lido.versao,
        },
      })
    })
  } catch (e) {
    if (!ehUnicoViolado(e)) throw e // já trazida
  }
}

/**
 * Edição feita no Doop vira a versão proposta mais nova da tela (decisão 14: a edição do dono sempre vence).
 * Versões do Flow ainda não enviadas ao Doop (o parceiro gerou enquanto o dono editava) não vão mais para lá:
 * as propostas viram `antiga` com a nota de que foram feitas sobre versão desatualizada. A aprovada nunca é
 * renumerada nem alterada.
 */
async function trazerEdicao(
  cliente: ClienteDoop,
  telaId: string,
  frameId: string,
  agora: Date,
): Promise<void> {
  const lido = await cliente.lerHtml(frameId)
  if (!lido) return marcarRemovida(telaId, agora)
  try {
    await db.$transaction(async (tx) => {
      await travarTela(tx, telaId)
      const tela = await tx.telaDoCanvas.findUniqueOrThrow({ where: { id: telaId } })
      if (tela.versaoExterna === lido.versao || tela.removidaNoDoopEm) return
      const versoes = await tx.versaoDaTela.findMany({
        where: { telaId },
        orderBy: { numero: 'desc' },
        select: { id: true, numero: true, estado: true, html: true, versaoExterna: true },
      })
      const lembrar = () =>
        tx.telaDoCanvas.update({
          where: { id: telaId },
          data: { versaoExterna: lido.versao, htmlNoDoop: lido.html },
        })
      if (versoes.some((v) => v.versaoExterna === lido.versao)) return void (await lembrar())
      const validas = versoes.filter((v) => v.estado !== 'recusada')
      const atual = validas[0] ?? null
      // só a aprovação, o nome ou os carimbos mudaram no Doop: o conteúdo é o que o Flow já conhece
      const conhecido = tela.htmlNoDoop ?? atual?.html ?? null
      if (conhecido !== null && htmlComparavel(conhecido) === htmlComparavel(lido.html)) {
        if (tela.versaoExterna !== null) {
          await tx.versaoDaTela.updateMany({
            where: { telaId, versaoExterna: tela.versaoExterna },
            data: { versaoExterna: lido.versao },
          })
        } else if (atual) {
          await tx.versaoDaTela.update({
            where: { id: atual.id },
            data: { versaoExterna: lido.versao },
          })
        }
        return void (await lembrar())
      }
      const maior = versoes[0]?.numero ?? 0
      const noDoop = versoes.find(
        (v) => v.versaoExterna !== null && v.versaoExterna === tela.versaoExterna,
      )
      const base = noDoop ?? validas.find((v) => v.versaoExterna !== null) ?? atual
      const nova = await tx.versaoDaTela.create({
        data: {
          telaId,
          numero: maior + 1,
          html: lido.html,
          autor: 'dono_no_doop',
          estado: 'proposta',
          resumo: 'Editada no Doop',
          baseId: base?.id ?? null,
          versaoExterna: lido.versao,
        },
      })
      // propostas do Flow que não chegaram ao Doop: feitas sobre versão desatualizada; o pedido de mudança que
      // gerou alguma delas volta aberto sobre a versão do dono (E8a)
      const desatualizadas = await tx.versaoDaTela.findMany({
        where: { telaId, estado: 'proposta', versaoExterna: null, pedidoId: { not: null } },
        select: { pedidoId: true },
      })
      await tx.versaoDaTela.updateMany({
        where: { telaId, estado: 'proposta', versaoExterna: null },
        data: {
          estado: 'antiga',
          observacao: `Feita sobre uma versão desatualizada: o dono editou a tela no Doop (v${maior + 1}). O parceiro precisa refazer sobre ela.`,
        },
      })
      // as outras propostas sem decisão, superadas pela do dono
      await tx.versaoDaTela.updateMany({
        where: { telaId, estado: 'proposta', id: { not: nova.id } },
        data: { estado: 'antiga' },
      })
      // pedido ainda aberto passa a valer sobre a versão do dono; o em curso é resolvido quando o turno volta
      await tx.pedidoNaTela.updateMany({
        where: { telaId, estado: 'aberto' },
        data: { versaoBaseId: nova.id },
      })
      for (const d of desatualizadas) await reabrirPedidoSobre(tx, d.pedidoId!, nova.id, agora)
      // E10: a aprovada continua valendo nas demandas até o dono aprovar a edição no Flow; a ideia avisa
      await avisarVersaoNovaDeTelaUsada(tx, telaId, nova.numero, agora)
      await lembrar()
    })
  } catch (e) {
    if (!ehUnicoViolado(e)) throw e // já trazida
  }
}

async function enviarVersao(
  cliente: ClienteDoop,
  canvasId: string,
  acao: Extract<AcaoDaSincronia, { tipo: 'enviar_versao' }>,
  agora: Date,
): Promise<void> {
  const [versao, tela, telas] = await Promise.all([
    db.versaoDaTela.findUniqueOrThrow({ where: { id: acao.versaoId }, select: { html: true } }),
    db.telaDoCanvas.findUniqueOrThrow({ where: { id: acao.telaId }, select: { externoId: true } }),
    db.telaDoCanvas.findMany({ where: { canvasId }, select: { id: true, externoId: true } }),
  ])
  if (!tela.externoId) return
  const externoDe = new Map(telas.flatMap((t) => (t.externoId ? [[t.id, t.externoId]] : [])))
  const enviado = normalizarNavegacao(versao.html, externoDe)
  const r = await cliente.gravarHtml(tela.externoId, enviado, acao.seVersao)
  // conflito: o ciclo seguinte traz a edição do dono e reenvia por cima dela
  if (r.tipo === 'conflito') return
  if (r.tipo === 'sumiu') return marcarRemovida(acao.telaId, agora)
  await db.$transaction(async (tx) => {
    await travarTela(tx, acao.telaId)
    await tx.versaoDaTela.update({
      where: { id: acao.versaoId },
      data: { versaoExterna: r.versao },
    })
    await tx.telaDoCanvas.update({
      where: { id: acao.telaId },
      data: { versaoExterna: r.versao, htmlNoDoop: enviado },
    })
  })
}

/**
 * Aprovar ou desfazer no Doop muda a versão do frame. A versão nova só é adotada se o HTML lido depois for o
 * que o Flow sabe que está lá; se o dono editou no meio (entre o get_canvas e o set_frame_approval), nada é
 * adotado e o ciclo seguinte traz a edição dele como versão própria.
 */
async function espelharAprovacao(
  cliente: ClienteDoop,
  acao: Extract<AcaoDaSincronia, { tipo: 'espelhar_aprovacao' }>,
): Promise<void> {
  const antes = await db.telaDoCanvas.findUniqueOrThrow({
    where: { id: acao.telaId },
    select: { versaoExterna: true, htmlNoDoop: true },
  })
  const r = await cliente.definirAprovacao(acao.frameId, acao.estado)
  if (!r) return // o Doop recusou agora (desenho ainda gravando): tenta no próximo ciclo
  const lido = await cliente.lerHtml(acao.frameId)
  if (!lido || antes.htmlNoDoop === null) return
  if (htmlComparavel(lido.html) !== htmlComparavel(antes.htmlNoDoop)) return
  await db.$transaction(async (tx) => {
    await travarTela(tx, acao.telaId)
    const tela = await tx.telaDoCanvas.findUniqueOrThrow({ where: { id: acao.telaId } })
    if (tela.versaoExterna !== antes.versaoExterna) return
    if (antes.versaoExterna !== null) {
      await tx.versaoDaTela.updateMany({
        where: { telaId: acao.telaId, versaoExterna: antes.versaoExterna },
        data: { versaoExterna: lido.versao },
      })
    }
    await tx.telaDoCanvas.update({
      where: { id: acao.telaId },
      data: { versaoExterna: lido.versao, htmlNoDoop: lido.html, aprovacaoExterna: acao.estado },
    })
  })
}

async function marcarRemovida(telaId: string, agora: Date): Promise<void> {
  await db.telaDoCanvas.updateMany({
    where: { id: telaId, removidaNoDoopEm: null },
    data: { removidaNoDoopEm: agora },
  })
}
