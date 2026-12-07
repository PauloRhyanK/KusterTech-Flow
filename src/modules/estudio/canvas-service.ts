/**
 * Escritas do Canvas (P1). Toda escrita exige `configuracoes.gerenciar` e revalida o estado na transação (A16).
 * O Doop é opcional: sem `DOOP_URL_PUBLICA` o canvas nasce `flow` (só o visualizador próprio); a sincronia do
 * worker o passa a `doop` quando o Doop estiver configurado.
 */
import type { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import type { EtapaDefinida } from '@/modules/demandas/model'
import {
  demandasAfetadas,
  LIMITE_DO_HTML_DA_TELA,
  mapaDoCanvas,
  MAX_NOME_DA_TELA,
  MAX_TRILHA,
  TAMANHOS_DE_TELA,
  efeitoDaAprovacao,
  efeitoDeManter,
  elementoSchema,
  ESTADOS_DA_VERSAO,
  podeAprovar,
  podePedirMudanca,
  versaoVigente,
  type AutorDaVersao,
  type ElementoDaTela,
  type EstadoDaVersao,
} from './canvas'
import { urlPublicaDoDoop } from './doop'
import { podeVerIdeia } from './model'
import { retomarEtapasComTelasAprovadas } from './etapas-do-roteiro'
import { TRAVA_DA_IDEIA } from './service'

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

/**
 * Decisão 14 com o pedido de mudança (E8a): a edição do dono no Doop venceu a versão que o parceiro fez para o
 * pedido. O pedido antigo fica como falho (com a versão desatualizada que gerou) e um pedido novo, igual, nasce
 * aberto sobre a versão do dono, para o parceiro refazer sobre ela. Se a tela já tem outro pedido pendente, nada
 * nasce (o dono já pediu de novo). Interno: quem chama já travou a tela.
 */
export async function reabrirPedidoSobre(
  tx: Tx,
  pedidoId: string,
  novaBaseId: string,
  agora: Date,
): Promise<boolean> {
  const pedido = await tx.pedidoNaTela.findUnique({ where: { id: pedidoId } })
  if (!pedido) return false
  if (pedido.estado === 'aberto' || pedido.estado === 'em_curso') {
    await tx.pedidoNaTela.update({ where: { id: pedidoId }, data: { estado: 'falhou' } })
  }
  const pendente = await tx.pedidoNaTela.count({
    where: { telaId: pedido.telaId, estado: { in: ['aberto', 'em_curso'] } },
  })
  if (pendente > 0) return false
  await tx.pedidoNaTela.create({
    data: {
      telaId: pedido.telaId,
      versaoBaseId: novaBaseId,
      elemento: pedido.elemento as Prisma.InputJsonValue,
      texto: pedido.texto,
      criadoPorId: pedido.criadoPorId,
      criadoEm: agora,
    },
  })
  return true
}

export const MAX_TEXTO_DO_PEDIDO = 1000

/** O número da tela no canvas (1..N, como no mapa). */
async function numeroNoCanvas(tx: Tx, canvasId: string, telaId: string): Promise<number> {
  const telas = await tx.telaDoCanvas.findMany({
    where: { canvasId },
    select: { id: true, nome: true, trilha: true, ordem: true },
  })
  return (
    mapaDoCanvas(telas)
      .flatMap((g) => g.telas)
      .find((t) => t.id === telaId)?.n ?? 0
  )
}

/** `[data-doop-id="<id>"]` existe numa tag do HTML (fora de script e comentário não importa: só lemos). */
function temDoopId(html: string, doopId: string): boolean {
  return new RegExp(`<[A-Za-z][^>]*\\sdata-doop-id\\s*=\\s*(?:"${doopId}"|'${doopId}')`).test(html)
}

/**
 * "Pedir ao parceiro" (tela 4): o pedido de mudança num elemento de uma tela, sobre a versão vigente. O turno
 * `desenhar` o pega na vez da ideia. A mensagem de sistema guarda o pedido na memória da conversa (não acorda o
 * `conversar`: só fala do dono acorda).
 */
export async function pedirMudancaNaTela(
  s: Sujeito,
  telaId: string,
  e: { versaoBaseId: string; elemento: ElementoDaTela; texto: string },
  agora: Date = new Date(),
): Promise<{ pedidoId: string; tela: number; proximaVersao: number }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const elemento = elementoSchema.safeParse(e.elemento)
  if (!elemento.success) throw new ErroDeDominio('Escolha de novo o elemento da tela.')
  const texto = e.texto.trim()
  if (texto.length > MAX_TEXTO_DO_PEDIDO) throw new ErroDeDominio('O pedido ficou longo demais.')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  try {
    return await db.$transaction(async (tx) => {
      const tela = await tx.telaDoCanvas.findUnique({
        where: { id: telaId },
        select: {
          canvasId: true,
          canvas: {
            select: { ideiaId: true, ideia: { select: { clienteId: true, projetoId: true } } },
          },
        },
      })
      if (!tela || !podeVerIdeia(tela.canvas.ideia, leitor)) {
        throw new ErroDeDominio('Tela não encontrada.')
      }
      const ideiaId = tela.canvas.ideiaId
      // a mesma ordem de travas da conversa: a ideia, depois a linha da tela (a da sincronia)
      await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
      await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
      await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id = ${telaId} FOR UPDATE`
      const [ideia, versoes, pendentes] = await Promise.all([
        tx.ideia.findUniqueOrThrow({ where: { id: ideiaId }, select: { estado: true } }),
        tx.versaoDaTela.findMany({
          where: { telaId },
          orderBy: { numero: 'desc' },
          select: { id: true, numero: true, estado: true },
        }),
        tx.pedidoNaTela.count({ where: { telaId, estado: { in: ['aberto', 'em_curso'] } } }),
      ])
      const pode = podePedirMudanca({
        ideiaEstado: ideia.estado,
        versaoBaseEhAtual: versaoVigente(versoes)?.id === e.versaoBaseId,
        pedidoAbertoNaTela: pendentes > 0,
        texto,
      })
      if (!pode.ok) throw new ErroDeDominio(pode.motivo)
      if (elemento.data.doopId !== null) {
        const base = await tx.versaoDaTela.findUniqueOrThrow({
          where: { id: e.versaoBaseId },
          select: { html: true },
        })
        if (!temDoopId(base.html, elemento.data.doopId)) {
          throw new ErroDeDominio('Esse elemento não está na versão atual desta tela.')
        }
      }
      const pedido = await tx.pedidoNaTela.create({
        data: {
          telaId,
          versaoBaseId: e.versaoBaseId,
          elemento: elemento.data,
          texto,
          criadoPorId: s.usuarioId,
          criadoEm: agora,
        },
        select: { id: true },
      })
      const n = await numeroNoCanvas(tx, tela.canvasId, telaId)
      await tx.mensagemDaIdeia.create({
        data: {
          ideiaId,
          autor: 'sistema',
          texto: `Você pediu na tela ${n} · ${elemento.data.nome}: ${texto}`,
          criadaEm: agora,
        },
      })
      return { pedidoId: pedido.id, tela: n, proximaVersao: (versoes[0]?.numero ?? 0) + 1 }
    })
  } catch (erro) {
    // dois cliques ao mesmo tempo: o índice de um pendente por tela segura o segundo
    if ((erro as { code?: string }).code === 'P2002') {
      throw new ErroDeDominio('Já há um pedido nesta tela; espere o parceiro.')
    }
    throw erro
  }
}

// ---------------------------------------------------------------- aprovar (E8b)

/** Trava a ideia (a mesma trava da conversa) e a linha da tela (a da sincronia), nessa ordem. */
async function travarTelaDaIdeia(
  tx: Tx,
  telaId: string,
  leitor: Awaited<ReturnType<typeof escopoDoLeitor>>,
): Promise<{ ideiaId: string; canvasId: string; ideiaEstado: string }> {
  const tela = await tx.telaDoCanvas.findUnique({
    where: { id: telaId },
    select: { canvasId: true, canvas: { select: { ideiaId: true } } },
  })
  if (!tela) throw new ErroDeDominio('Tela não encontrada.')
  // a ordem da consolidação: trava da ideia → linha da ideia → telas por id
  await tx.$executeRaw(TRAVA_DA_IDEIA(tela.canvas.ideiaId))
  await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${tela.canvas.ideiaId} FOR NO KEY UPDATE`
  await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id = ${telaId} FOR UPDATE`
  const ideia = await tx.ideia.findUniqueOrThrow({
    where: { id: tela.canvas.ideiaId },
    select: { estado: true, clienteId: true, projetoId: true },
  })
  // quem não vê a ideia não escreve nela (a mesma resposta de tela inexistente)
  if (!podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Tela não encontrada.')
  return { ideiaId: tela.canvas.ideiaId, canvasId: tela.canvasId, ideiaEstado: ideia.estado }
}

/** Aplica a aprovação numa tela já travada; devolve a aprovada anterior (ou null). */
async function aprovarNaTela(
  tx: Tx,
  s: Sujeito,
  telaId: string,
  versaoId: string,
  agora: Date,
): Promise<{ numero: number; anteriorId: string | null }> {
  const versoes = await tx.versaoDaTela.findMany({
    where: { telaId },
    orderBy: { numero: 'desc' },
    select: { id: true, numero: true, estado: true },
  })
  const v = versoes.find((x) => x.id === versaoId)
  if (!v) throw new ErroDeDominio('Versão não encontrada.')
  const estado = estadoDaVersao(v.estado)
  const pode = podeAprovar({ estado, ehAMaisNova: versaoVigente(versoes)?.id === v.id })
  if (!pode.ok) throw new ErroDeDominio(pode.motivo)
  const anterior = versoes.find((x) => x.estado === 'aprovada') ?? null
  const efeito = efeitoDaAprovacao(
    versoes.map((x) => ({ id: x.id, estado: estadoDaVersao(x.estado) })),
    versaoId,
  )
  // a anterior sai antes de a nova entrar (índice de uma aprovada por tela)
  for (const m of [...efeito].sort(
    (x, y) => Number(x.estado === 'aprovada') - Number(y.estado === 'aprovada'),
  )) {
    await tx.versaoDaTela.update({
      where: { id: m.id },
      data:
        m.estado === 'aprovada'
          ? { estado: m.estado, aprovadaPorId: s.usuarioId, aprovadaEm: agora }
          : { estado: m.estado },
    })
  }
  return { numero: v.numero, anteriorId: anterior?.id ?? null }
}

const estadoDaVersao = (v: string): EstadoDaVersao =>
  (ESTADOS_DA_VERSAO as readonly string[]).includes(v) ? (v as EstadoDaVersao) : 'antiga'

/**
 * "Aprovar a vN" (tela 5): só o dono, no Flow, e só a proposta mais nova; a aprovada anterior vira
 * `substituida`. O Doop espelha pela sincronia (`ready_for_dev` quando a versão do Doop é esta).
 */
export async function aprovarVersaoDaTela(
  s: Sujeito,
  versaoId: string,
  agora: Date = new Date(),
): Promise<{ numero: number }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  return db.$transaction(async (tx) => {
    const versao = await tx.versaoDaTela.findUnique({
      where: { id: versaoId },
      select: { telaId: true },
    })
    if (!versao) throw new ErroDeDominio('Versão não encontrada.')
    const { ideiaId, canvasId, ideiaEstado } = await travarTelaDaIdeia(tx, versao.telaId, leitor)
    if (ideiaEstado === 'arquivada') throw new ErroDeDominio('Esta ideia está arquivada.')
    const r = await aprovarNaTela(tx, s, versao.telaId, versaoId, agora)
    const n = await numeroNoCanvas(tx, canvasId, versao.telaId)
    await tx.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'sistema',
        texto: `Tela ${n} aprovada na v${r.numero}.`,
        criadaEm: agora,
      },
    })
    // E10: as demandas que usavam a aprovada anterior trocam (antes do código) ou são avisadas; o gancho trava
    // as demandas depois da tela, na ordem da consolidação
    if (r.anteriorId !== null) {
      await telaAprovadaMudou(
        tx,
        { telaId: versao.telaId, antigaId: r.anteriorId, novaId: versaoId },
        agora,
      )
    }
    // a etapa do roteiro parada por tela nova segue sozinha com as telas aprovadas (spec 3.5)
    await retomarEtapasComTelasAprovadas(tx, ideiaId, agora)
    return { numero: r.numero }
  })
}

/**
 * "Manter a vN" (tela 5): a proposta é recusada e a aprovada volta a ser a atual; a sincronia leva a aprovada de
 * volta ao Doop (`enviar_versao`).
 */
export async function manterVersaoAprovada(
  s: Sujeito,
  versaoPropostaId: string,
  agora: Date = new Date(),
): Promise<{ numero: number }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  return db.$transaction(async (tx) => {
    const versao = await tx.versaoDaTela.findUnique({
      where: { id: versaoPropostaId },
      select: { telaId: true },
    })
    if (!versao) throw new ErroDeDominio('Versão não encontrada.')
    const { ideiaId, canvasId } = await travarTelaDaIdeia(tx, versao.telaId, leitor)
    const versoes = await tx.versaoDaTela.findMany({
      where: { telaId: versao.telaId },
      orderBy: { numero: 'desc' },
      select: { id: true, numero: true, estado: true },
    })
    const aprovada = versoes.find((v) => v.estado === 'aprovada')
    if (!aprovada) throw new ErroDeDominio('Esta tela ainda não tem versão aprovada.')
    const efeito = efeitoDeManter(
      versoes.map((v) => ({ id: v.id, numero: v.numero, estado: estadoDaVersao(v.estado) })),
      versaoPropostaId,
    )
    if (efeito.length === 0) throw new ErroDeDominio('Só uma versão proposta pode ser recusada.')
    for (const m of efeito) {
      await tx.versaoDaTela.update({ where: { id: m.id }, data: { estado: m.estado } })
    }
    const n = await numeroNoCanvas(tx, canvasId, versao.telaId)
    await tx.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'sistema',
        texto: `Tela ${n}: mantida a v${aprovada.numero}.`,
        criadaEm: agora,
      },
    })
    // sem a versão nova esperando, a aprovada volta a valer para a etapa parada por tela nova
    await retomarEtapasComTelasAprovadas(tx, ideiaId, agora)
    return { numero: aprovada.numero }
  })
}

/**
 * "Aprovar todas" (Pergunta 9): só com "Desenhos: aprovar o conjunto"; aprova a proposta mais nova de cada tela
 * (as que estão no Doop ou não), uma tela por vez com a mesma regra de `aprovarVersaoDaTela`.
 */
export async function aprovarTodas(
  s: Sujeito,
  canvasId: string,
  agora: Date = new Date(),
): Promise<{ aprovadas: number }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  return db.$transaction(async (tx) => {
    const canvas = await tx.canvas.findUnique({
      where: { id: canvasId },
      select: {
        ideiaId: true,
        ideia: { select: { aprovacaoVisual: true } },
        // telas por id: a ordem das travas da consolidação
        telas: { where: { removidaNoDoopEm: null }, orderBy: { id: 'asc' }, select: { id: true } },
      },
    })
    if (!canvas) throw new ErroDeDominio('Canvas não encontrado.')
    if (canvas.ideia.aprovacaoVisual !== 'conjunto') {
      throw new ErroDeDominio('Aprovar todas só vale com "Desenhos: aprovar o conjunto".')
    }
    let aprovadas = 0
    for (const t of canvas.telas) {
      const { ideiaEstado } = await travarTelaDaIdeia(tx, t.id, leitor)
      if (ideiaEstado === 'arquivada') throw new ErroDeDominio('Esta ideia está arquivada.')
      const versoes = await tx.versaoDaTela.findMany({
        where: { telaId: t.id },
        orderBy: { numero: 'desc' },
        select: { id: true, numero: true, estado: true },
      })
      const vigente = versaoVigente(versoes)
      if (vigente?.estado !== 'proposta') continue
      const r = await aprovarNaTela(tx, s, t.id, vigente.id, agora)
      aprovadas++
      if (r.anteriorId !== null) {
        await telaAprovadaMudou(
          tx,
          { telaId: t.id, antigaId: r.anteriorId, novaId: vigente.id },
          agora,
        )
      }
    }
    if (aprovadas > 0) {
      await tx.mensagemDaIdeia.create({
        data: {
          ideiaId: canvas.ideiaId,
          autor: 'sistema',
          texto: aprovadas === 1 ? '1 tela aprovada.' : `${aprovadas} telas aprovadas.`,
          criadaEm: agora,
        },
      })
      // a etapa do roteiro parada por tela nova segue sozinha com as telas aprovadas (spec 3.5)
      await retomarEtapasComTelasAprovadas(tx, canvas.ideiaId, agora)
    }
    return { aprovadas }
  })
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
