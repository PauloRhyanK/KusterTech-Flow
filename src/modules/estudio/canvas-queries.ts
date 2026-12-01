/**
 * Leituras do Canvas (P1). Exigem `desenvolvimento.ler` e `podeVerIdeia`: leitor sem acesso recebe `null`, e a
 * página dá 404 sem dizer se a ideia existe. O HTML das versões não sai daqui: só pela rota do visualizador.
 */
import type { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import {
  AUTORES_DA_VERSAO,
  ESTADOS_DA_VERSAO,
  mapaDoCanvas,
  situacaoDaTela,
  type AutorDaVersao,
  type EstadoDaVersao,
} from './canvas'
import { urlPublicaDoDoop } from './doop'
import { APROVACOES_VISUAIS, esperaDaConversa, podeVerIdeia, type AprovacaoVisual } from './model'

export interface VersaoNoCanvas {
  id: string
  numero: number
  estado: EstadoDaVersao
  resumo: string
  autor: AutorDaVersao
}

export interface TelaNoCanvas {
  id: string
  nome: string
  trilha: string
  n: number
  largura: number
  altura: number
  frameId: string | null
  situacao: ReturnType<typeof situacaoDaTela>
  /** A mais nova primeiro. */
  versoes: VersaoNoCanvas[]
  /** A versão mais nova que não foi recusada. */
  atualId: string | null
  removida: boolean
  /** O pedido de mudança pendente (aberto ou com o parceiro), com a linha de espera da conversa. */
  pedido: { estado: 'aberto' | 'em_curso'; espera: string } | null
}

export interface CanvasNaTela {
  ideia: { id: string; titulo: string; aprovacaoVisual: AprovacaoVisual }
  canvas: {
    id: string
    titulo: string
    identidade: string | null
    editor: 'doop' | 'flow'
    /** O erro da última sincronia (texto curto para o dono). */
    aviso: string | null
    /**
     * Com o Doop, alguma tela ainda sem frame ou versão atual ainda não enviada; ou um pedido de mudança com o
     * parceiro (a tela se atualiza).
     */
    sincronizando: boolean
  } | null
  /** DOOP_URL_PUBLICA + /c/<externoId>; null sem Doop ou sem o canvas no Doop ainda. */
  doop: { url: string } | null
  mapa: ReturnType<typeof mapaDoCanvas>
  telas: TelaNoCanvas[]
}

const estadoDe = (v: string): EstadoDaVersao =>
  (ESTADOS_DA_VERSAO as readonly string[]).includes(v) ? (v as EstadoDaVersao) : 'antiga'
const autorDe = (v: string): AutorDaVersao =>
  (AUTORES_DA_VERSAO as readonly string[]).includes(v) ? (v as AutorDaVersao) : 'importada'

const TELAS = {
  orderBy: { ordem: 'asc' },
  select: {
    id: true,
    nome: true,
    trilha: true,
    ordem: true,
    largura: true,
    altura: true,
    externoId: true,
    removidaNoDoopEm: true,
    versoes: {
      orderBy: { numero: 'desc' },
      select: {
        id: true,
        numero: true,
        estado: true,
        resumo: true,
        autor: true,
        versaoExterna: true,
      },
    },
    pedidos: {
      where: { estado: { in: ['aberto', 'em_curso'] } },
      take: 1,
      select: { estado: true },
    },
  },
} satisfies Prisma.Canvas$telasArgs

type TelaLida = Prisma.TelaDoCanvasGetPayload<{ select: (typeof TELAS)['select'] }>

function montarTelas(lidas: TelaLida[]): { mapa: CanvasNaTela['mapa']; telas: TelaNoCanvas[] } {
  const mapa = mapaDoCanvas(lidas)
  const numero = new Map(mapa.flatMap((g) => g.telas.map((t) => [t.id, t.n] as const)))
  const telas = lidas
    .map((t): TelaNoCanvas => {
      const versoes = t.versoes.map((v) => ({
        id: v.id,
        numero: v.numero,
        estado: estadoDe(v.estado),
        resumo: v.resumo,
        autor: autorDe(v.autor),
      }))
      return {
        id: t.id,
        nome: t.nome,
        trilha: t.trilha,
        n: numero.get(t.id) ?? 0,
        largura: t.largura,
        altura: t.altura,
        frameId: t.externoId,
        situacao: situacaoDaTela(versoes),
        versoes,
        atualId: versoes.find((v) => v.estado !== 'recusada')?.id ?? null,
        removida: t.removidaNoDoopEm !== null,
        pedido: pedidoPendente(t.pedidos[0]?.estado),
      }
    })
    .sort((a, b) => a.n - b.n)
  return { mapa, telas }
}

function pedidoPendente(estado: string | undefined): TelaNoCanvas['pedido'] {
  if (estado !== 'aberto' && estado !== 'em_curso') return null
  const espera =
    esperaDaConversa(
      { vezDoParceiro: estado === 'aberto', turnoEmCurso: estado === 'em_curso', ocupando: null },
      new Date(),
    ) ?? ''
  return { estado, espera }
}

const identidadeDe = (v: unknown): string | null => {
  if (typeof v !== 'object' || v === null) return null
  const nome = (v as { nome?: unknown }).nome
  return typeof nome === 'string' && nome.trim() !== '' ? nome : null
}

export async function obterCanvas(s: Sujeito, ideiaId: string): Promise<CanvasNaTela | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: {
      id: true,
      titulo: true,
      clienteId: true,
      projetoId: true,
      aprovacaoVisual: true,
      canvas: {
        select: {
          id: true,
          titulo: true,
          editor: true,
          externoId: true,
          identidade: true,
          erroDeSincronia: true,
          telas: TELAS,
        },
      },
    },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const aprovacaoVisual: AprovacaoVisual = (APROVACOES_VISUAIS as readonly string[]).includes(
    ideia.aprovacaoVisual,
  )
    ? (ideia.aprovacaoVisual as AprovacaoVisual)
    : 'cada_tela'
  const base = { id: ideia.id, titulo: ideia.titulo, aprovacaoVisual }
  const c = ideia.canvas
  if (!c) return { ideia: base, canvas: null, doop: null, mapa: [], telas: [] }

  const editor = c.editor === 'doop' ? 'doop' : 'flow'
  const { mapa, telas } = montarTelas(c.telas)
  // um pedido de mudança com o parceiro também atualiza a tela até a versão nova chegar
  const sincronizando =
    c.telas.some((t) => t.pedidos.length > 0) ||
    (editor === 'doop' &&
      c.telas.some((t) => {
        if (t.removidaNoDoopEm !== null) return false
        const atual = t.versoes.find((v) => v.estado !== 'recusada')
        return t.externoId === null || (atual !== undefined && atual.versaoExterna === null)
      }))
  const url = urlPublicaDoDoop()
  return {
    ideia: base,
    canvas: {
      id: c.id,
      titulo: c.titulo,
      identidade: identidadeDe(c.identidade),
      editor,
      aviso: c.erroDeSincronia,
      sincronizando,
    },
    doop: url && c.externoId ? { url: `${url}/c/${encodeURIComponent(c.externoId)}` } : null,
    mapa,
    telas,
  }
}

export interface DesenhosDaConversa {
  telas: number
  aprovadas: number
  emRevisao: number
  /** A versão mais nova entre as telas, para o cartão "Canvas · 4 telas · v3" (E9); null sem versão. */
  versao: number | null
  lista: { id: string; n: number; nome: string; rotulo: string; bola: 'ok' | 'warn' | 'neutra' }[]
}

/** A aba Desenhos da conversa; quem chama já conferiu `podeVerIdeia`. */
export async function desenhosDaIdeia(ideiaId: string): Promise<DesenhosDaConversa | null> {
  const canvas = await db.canvas.findUnique({
    where: { ideiaId },
    select: { telas: TELAS },
  })
  if (!canvas) return null
  const { telas } = montarTelas(canvas.telas)
  return {
    telas: telas.length,
    aprovadas: telas.filter((t) => t.situacao.bola === 'ok').length,
    emRevisao: telas.filter((t) => t.situacao.bola === 'warn').length,
    versao: telas.reduce<number | null>(
      (m, t) =>
        t.situacao.atual !== null && (m === null || t.situacao.atual > m) ? t.situacao.atual : m,
      null,
    ),
    lista: telas.map((t) => ({
      id: t.id,
      n: t.n,
      nome: t.nome,
      rotulo: t.situacao.rotulo,
      bola: t.situacao.bola,
    })),
  }
}

/**
 * O HTML de uma versão, para a rota do visualizador. Só se a versão é de uma tela do canvas da ideia da URL e o
 * leitor pode ver a ideia; senão `null` (a rota responde 404 sem dizer se existe).
 */
export async function obterHtmlDaVersao(
  s: Sujeito,
  ideiaId: string,
  versaoId: string,
): Promise<string | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const versao = await db.versaoDaTela.findUnique({
    where: { id: versaoId },
    select: {
      html: true,
      tela: {
        select: {
          canvas: {
            select: { ideia: { select: { id: true, clienteId: true, projetoId: true } } },
          },
        },
      },
    },
  })
  const ideia = versao?.tela.canvas.ideia
  if (!versao || !ideia || ideia.id !== ideiaId || !podeVerIdeia(ideia, leitor)) return null
  return versao.html
}

const UUID_DO_DIAGRAMA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * O HTML de um diagrama da ideia. `null` quando a ideia não existe, o leitor não pode vê-la
 * (`podeVerIdeia`), o material é de outra ideia ou não tem HTML: a rota responde 404 sem dizer qual.
 */
export async function obterDiagrama(
  s: Sujeito,
  ideiaId: string,
  materialId: string,
): Promise<{ titulo: string; html: string } | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  if (!UUID_DO_DIAGRAMA.test(ideiaId) || !UUID_DO_DIAGRAMA.test(materialId)) return null
  const material = await db.materialDaIdeia.findUnique({
    where: { id: materialId },
    select: {
      ideiaId: true,
      html: true,
      titulo: true,
      ideia: { select: { clienteId: true, projetoId: true } },
    },
  })
  if (!material || material.ideiaId !== ideiaId || material.html === null) return null
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  return podeVerIdeia(material.ideia, leitor)
    ? { titulo: material.titulo, html: material.html }
    : null
}
