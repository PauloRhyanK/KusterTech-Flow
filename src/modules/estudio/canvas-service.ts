/**
 * Escritas do Canvas (P1). Toda escrita exige `configuracoes.gerenciar` e revalida o estado na transação (A16).
 * O Doop é opcional: sem `DOOP_URL_PUBLICA` o canvas nasce `flow` (só o visualizador próprio); a sincronia do
 * worker o passa a `doop` quando o Doop estiver configurado.
 */
import type { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import type { EtapaDefinida } from '@/modules/demandas/model'
import {
  demandasAfetadas,
  LIMITE_DO_HTML_DA_TELA,
  mapaDoCanvas,
  MAX_NOME_DA_TELA,
  MAX_TRILHA,
  TAMANHOS_DE_TELA,
  versaoVigente,
  type AutorDaVersao,
} from './canvas'
import { urlPublicaDoDoop } from './doop'

type Tx = Prisma.TransactionClient

export async function abrirCanvas(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<{ canvasId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const abrir = () => db.$transaction((tx) => abrirCanvasNaTx(tx, ideiaId, agora))
  try {
    return await abrir()
  } catch (e) {
    // dois cliques ao mesmo tempo: o único de ideiaId segura e o segundo devolve o mesmo canvas
    if ((e as { code?: string }).code === 'P2002') return abrir()
    throw e
  }
}

/**
 * Interno (E9: a conversa entrega telas, dentro da transação do resultado do turno). Idempotente; quem chama
 * já autorizou. Ideia em rascunho ou arquivada recusa.
 */
export async function abrirCanvasNaTx(
  tx: Tx,
  ideiaId: string,
  agora: Date,
): Promise<{ canvasId: string }> {
  const ideia = await tx.ideia.findUnique({
    where: { id: ideiaId },
    select: {
      titulo: true,
      estado: true,
      cliente: { select: { nome: true } },
      projeto: { select: { nome: true } },
      canvas: { select: { id: true } },
    },
  })
  if (!ideia) throw new ErroDeDominio('Ideia não encontrada.')
  if (ideia.canvas) return { canvasId: ideia.canvas.id }
  if (ideia.estado === 'rascunho' || ideia.estado === 'arquivada') {
    throw new ErroDeDominio('Comece a conversa antes de abrir o Canvas.')
  }
  const nome = ideia.cliente?.nome ?? ideia.projeto?.nome ?? null
  const canvas = await tx.canvas.create({
    data: {
      ideiaId,
      titulo: ideia.titulo,
      editor: urlPublicaDoDoop() ? 'doop' : 'flow',
      identidade: nome ? { nome } : undefined,
      criadoEm: agora,
    },
    select: { id: true },
  })
  return { canvasId: canvas.id }
}

/** Interno (E9 e testes): tela nova no fim do canvas, com a v1 proposta. */
export async function criarTelaNoCanvas(
  tx: Tx,
  canvasId: string,
  e: {
    nome: string
    trilha: string
    formato: 'computador' | 'celular'
    html: string
    autor: AutorDaVersao
    resumo: string
  },
): Promise<{ telaId: string; versaoId: string }> {
  if (e.html.length > LIMITE_DO_HTML_DA_TELA) {
    throw new ErroDeDominio('A tela passou do tamanho aceito.')
  }
  const { nome, trilha } = conferirNome(e)
  const ultima = await tx.telaDoCanvas.aggregate({ where: { canvasId }, _max: { ordem: true } })
  const tamanho = TAMANHOS_DE_TELA[e.formato]
  const tela = await tx.telaDoCanvas.create({
    data: {
      canvasId,
      nome,
      trilha,
      ordem: (ultima._max.ordem ?? 0) + 1,
      largura: tamanho.largura,
      altura: tamanho.altura,
    },
    select: { id: true },
  })
  const versao = await tx.versaoDaTela.create({
    data: { telaId: tela.id, numero: 1, html: e.html, autor: e.autor, resumo: e.resumo },
    select: { id: true },
  })
  return { telaId: tela.id, versaoId: versao.id }
}

/**
 * Interno (E9): versão nova (proposta) de uma tela que já existe, sobre a vigente (`versaoVigente`). As propostas
 * anteriores sem decisão viram `antiga`; a aprovada nunca muda (só o dono troca, no Flow).
 *
 * Decisão 14: se a mais nova é uma edição do dono no Doop e a versão nova não foi feita sobre ela (`sobre`, o
 * número da base que o parceiro recebeu), a edição do dono vence: a nova entra `antiga`, com a nota, e a do
 * dono continua como está.
 */
export async function novaVersaoDaTela(
  tx: Tx,
  telaId: string,
  e: { html: string; autor: AutorDaVersao; resumo: string; sobre?: number },
  agora: Date = new Date(),
): Promise<{ versaoId: string; numero: number; desatualizada: boolean }> {
  if (e.html.length > LIMITE_DO_HTML_DA_TELA) {
    throw new ErroDeDominio('A tela passou do tamanho aceito.')
  }
  await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id = ${telaId} FOR UPDATE`
  const versoes = await tx.versaoDaTela.findMany({
    where: { telaId },
    orderBy: { numero: 'desc' },
    select: { id: true, numero: true, estado: true, autor: true },
  })
  const numero = (versoes[0]?.numero ?? 0) + 1
  const base = versaoVigente(versoes)
  if (base?.autor === 'dono_no_doop' && e.autor !== 'dono_no_doop' && e.sobre !== base.numero) {
    const antiga = await tx.versaoDaTela.create({
      data: {
        telaId,
        numero,
        html: e.html,
        autor: e.autor,
        resumo: e.resumo,
        estado: 'antiga',
        baseId: base.id,
        observacao: `Feita sobre uma versão desatualizada: o dono editou a tela no Doop (v${base.numero}). O parceiro precisa refazer sobre ela.`,
      },
      select: { id: true },
    })
    return { versaoId: antiga.id, numero, desatualizada: true }
  }
  const versao = await tx.versaoDaTela.create({
    data: {
      telaId,
      numero,
      html: e.html,
      autor: e.autor,
      resumo: e.resumo,
      estado: 'proposta',
      baseId: base?.id ?? null,
    },
    select: { id: true },
  })
  await tx.versaoDaTela.updateMany({
    where: { telaId, estado: 'proposta', id: { not: versao.id } },
    data: { estado: 'antiga' },
  })
  // E10: a tela aprovada que vai numa demanda ganhou versão nova; a demanda continua com a aprovada
  await avisarVersaoNovaDeTelaUsada(tx, telaId, numero, agora)
  return { versaoId: versao.id, numero, desatualizada: false }
}

export async function renomearTela(
  s: Sujeito,
  telaId: string,
  e: { nome: string; trilha: string },
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const { nome, trilha } = conferirNome(e)
  await db.$transaction(async (tx) => {
    const tela = await tx.telaDoCanvas.findUnique({ where: { id: telaId }, select: { id: true } })
    if (!tela) throw new ErroDeDominio('Tela não encontrada.')
    await tx.telaDoCanvas.update({ where: { id: telaId }, data: { nome, trilha } })
  })
}

function conferirNome(e: { nome: string; trilha: string }): { nome: string; trilha: string } {
  const nome = e.nome.trim()
  const trilha = e.trilha.trim()
  if (nome === '') throw new ErroDeDominio('Dê um nome à tela.')
  if (nome.length > MAX_NOME_DA_TELA || trilha.length > MAX_TRILHA) {
    throw new ErroDeDominio('O nome da tela ou da jornada ficou longo demais.')
  }
  return { nome, trilha }
}

// ---------------------------------------------------------------- telas aprovadas nas demandas (E10)

type DemandaQueUsa = {
  id: string
  titulo: string
  telasAprovadas: string[]
  marco: string | null
  encerrada: string | null
}

/** As demandas que levam esta versão em `telasAprovadas`, com o marco da etapa atual. */
async function demandasQueUsam(
  tx: Tx,
  versaoId: string,
  travar: boolean,
): Promise<DemandaQueUsa[]> {
  if (travar) {
    // ordem fixa por id: duas aprovações ao mesmo tempo não se travam
    await tx.$queryRaw`SELECT id FROM "Demanda" WHERE ${versaoId} = ANY("telasAprovadas") ORDER BY id FOR UPDATE`
  }
  const linhas = await tx.demanda.findMany({
    where: { telasAprovadas: { has: versaoId } },
    orderBy: { criadaEm: 'asc' },
    select: {
      id: true,
      titulo: true,
      telasAprovadas: true,
      etapas: true,
      etapaAtual: true,
      encerrada: true,
    },
  })
  return linhas.map((d) => ({
    id: d.id,
    titulo: d.titulo,
    telasAprovadas: d.telasAprovadas,
    encerrada: d.encerrada,
    marco:
      (d.etapas as unknown as EtapaDefinida[]).find((e) => e.chave === d.etapaAtual)?.marco ?? null,
  }))
}

/** O número da tela no mapa do canvas (o "Tela N" do Canvas) e a ideia dele. */
async function telaNoMapa(tx: Tx, telaId: string): Promise<{ n: number; ideiaId: string }> {
  const tela = await tx.telaDoCanvas.findUniqueOrThrow({
    where: { id: telaId },
    select: {
      canvas: {
        select: {
          ideiaId: true,
          telas: { select: { id: true, nome: true, trilha: true, ordem: true } },
        },
      },
    },
  })
  const n =
    mapaDoCanvas(tela.canvas.telas)
      .flatMap((g) => g.telas)
      .find((t) => t.id === telaId)?.n ?? 0
  return { n, ideiaId: tela.canvas.ideiaId }
}

/** As demandas abertas que usam a versão (para o aviso da comparação, E8b: "… e a demanda X usa esta tela."). */
export async function demandasQueUsamAVersao(
  tx: Tx,
  versaoId: string,
): Promise<{ id: string; titulo: string }[]> {
  return (await demandasQueUsam(tx, versaoId, false))
    .filter((d) => d.encerrada === null)
    .map((d) => ({ id: d.id, titulo: d.titulo }))
}

/**
 * Gancho para quem aprova uma versão nova de uma tela que já tinha aprovada (E8b, `aprovarVersaoDaTela`), na
 * mesma transação, depois de a antiga virar `substituida`. Pergunta 4 (padrão): a demanda que ainda não começou o
 * código troca a versão em `telasAprovadas` (sem mexer na máquina de estados); a que já começou só recebe o aviso
 * na ideia e o dono usa "Mudar a demanda" (mudança no meio do caminho). Nada troca em silêncio.
 */
export async function telaAprovadaMudou(
  tx: Tx,
  e: { telaId: string; antigaId: string; novaId: string },
  agora: Date,
): Promise<{
  trocadas: { id: string; titulo: string }[]
  avisadas: { id: string; titulo: string }[]
}> {
  const usam = await demandasQueUsam(tx, e.antigaId, true)
  const { trocar, avisar } = demandasAfetadas(e.antigaId, usam)
  if (trocar.length === 0 && avisar.length === 0) return { trocadas: [], avisadas: [] }
  const versoes = await tx.versaoDaTela.findMany({
    where: { id: { in: [e.antigaId, e.novaId] }, telaId: e.telaId },
    select: { id: true, numero: true },
  })
  const antiga = versoes.find((v) => v.id === e.antigaId)
  const nova = versoes.find((v) => v.id === e.novaId)
  if (!antiga || !nova) throw new ErroDeDominio('Versão não encontrada.')
  const { n, ideiaId } = await telaNoMapa(tx, e.telaId)
  for (const d of trocar) {
    const atual = usam.find((u) => u.id === d.id)!
    await tx.demanda.update({
      where: { id: d.id },
      data: { telasAprovadas: atual.telasAprovadas.map((x) => (x === e.antigaId ? e.novaId : x)) },
    })
    await avisarNaIdeia(
      tx,
      ideiaId,
      `A demanda ${d.titulo} passa a usar a v${nova.numero} da tela ${n}.`,
      agora,
    )
  }
  for (const d of avisar) {
    await avisarNaIdeia(
      tx,
      ideiaId,
      `A demanda ${d.titulo} já está sendo feita com a v${antiga.numero}; para levar a v${nova.numero}, use Mudar a demanda.`,
      agora,
    )
  }
  return { trocadas: trocar, avisadas: avisar }
}

/**
 * Uma versão nova (proposta) chegou numa tela cuja aprovada vai em demandas abertas (edição no Doop, conversa,
 * pedido de mudança): a aprovada continua valendo para elas até o dono aprovar a nova no Flow (Review Focus 4),
 * e a ideia avisa uma vez por versão.
 */
export async function avisarVersaoNovaDeTelaUsada(
  tx: Tx,
  telaId: string,
  numero: number,
  agora: Date,
): Promise<void> {
  const aprovada = await tx.versaoDaTela.findFirst({
    where: { telaId, estado: 'aprovada' },
    select: { id: true, numero: true },
  })
  if (!aprovada || aprovada.numero >= numero) return
  const abertas = (await demandasQueUsam(tx, aprovada.id, false)).filter(
    (d) => d.encerrada === null,
  )
  if (abertas.length === 0) return
  const { n, ideiaId } = await telaNoMapa(tx, telaId)
  const quem =
    abertas.length === 1
      ? `a demanda ${abertas[0]!.titulo} continua`
      : `as demandas ${abertas.map((d) => d.titulo).join(', ')} continuam`
  await avisarNaIdeia(
    tx,
    ideiaId,
    `A tela ${n} tem a v${numero} esperando você no Canvas; ${quem} com a v${aprovada.numero} até você aprovar.`,
    agora,
  )
}

async function avisarNaIdeia(tx: Tx, ideiaId: string, texto: string, agora: Date): Promise<void> {
  await tx.mensagemDaIdeia.create({ data: { ideiaId, autor: 'sistema', texto, criadaEm: agora } })
}
