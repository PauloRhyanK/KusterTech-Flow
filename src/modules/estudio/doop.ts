/**
 * Cliente do Doop (D85), usado só pelo worker do Flow: a chave `DOOP_CHAVE` só existe no contêiner `worker`.
 *
 * Contrato gravado no Doop de teste (commit 0c34510, 30/11/2026; respostas em `__fixtures__/doop/`):
 * - REST com `Authorization: Bearer <chave>`: `GET /api/v1/frames/:id/html` devolve o HTML com `ETag: "<versão>"`
 *   (a versão é o `updatedAt` do frame em milissegundos); `PUT` do mesmo caminho com `If-Match: "<versão>"`
 *   responde 200 `{ frame: { version } }`, 409 `conflict` com versão velha e 404 `not_found` sem o frame;
 *   `POST /api/v1/canvases/:id/frames?name=&width=&height=&page=` responde 201 `{ frame: { id, version } }` e
 *   404 quando a página não existe (o `page` aceita o id ou o nome da página).
 * - MCP em `POST /mcp`: **sem estado** (não precisa de `initialize` nem de `Mcp-Session-Id`); responde
 *   `application/json` com `result.content[0].text` = JSON. Ferramentas: `create_canvas {name}` → `{id}`;
 *   `get_canvas {canvas_id}` → `{pages[{id,name}], frames[{id,pageId,name,approvalStatus,width,height,updatedAt}]}`
 *   (sem a versão: ela é derivada do `updatedAt`); `create_canvas_page {canvas_id,name}` → `{page{id,name}}`;
 *   `set_frame_approval {frame_id,status}` → `{ok, frame{updatedAt}}`. Erro de ferramenta vem com HTTP 200 e
 *   `result.isError` (ex.: canvas inexistente; aprovar logo depois de gravar: "the design is still streaming").
 * - **Aprovar muda a versão do frame** (o `updatedAt` anda); por isso `definirAprovacao` devolve a versão nova.
 * - Chave inválida: 401 no REST e no MCP.
 * - A versão é o `updatedAt` em milissegundos (é o que o próprio Doop compara no `If-Match`). Duas gravações no
 *   mesmo milissegundo teriam a mesma versão; o risco é do Doop e vale igual para o editor dele.
 *
 * Nunca registra cabeçalhos nem corpo; as mensagens de erro são fixas (nunca levam a chave).
 */
import { z } from 'zod'
import { LIMITE_DO_HTML_DA_TELA } from './canvas'

export interface FrameNoDoop {
  id: string
  nome: string
  pagina: string
  largura: number
  altura: number
  /** A versão do frame (a mesma do `ETag`). */
  versao: string | null
  aprovacao: 'draft' | 'ready_for_dev' | 'needs_review'
  /** Frame sem HTML (htmlBytes 0): o que o Flow cria antes de enviar a versão. */
  vazio?: boolean
}

export type ResultadoDaGravacao =
  { tipo: 'ok'; versao: string } | { tipo: 'conflito' } | { tipo: 'sumiu' }

export interface ClienteDoop {
  criarCanvas(nome: string): Promise<{ id: string }>
  /** null: o canvas não existe mais no Doop. */
  lerCanvas(canvasId: string): Promise<{ frames: FrameNoDoop[] } | null>
  criarFrame(
    canvasId: string,
    f: { nome: string; pagina: string; largura: number; altura: number },
  ): Promise<{ id: string; versao: string }>
  /** null: o frame não existe mais no Doop. */
  lerHtml(frameId: string): Promise<{ html: string; versao: string } | null>
  gravarHtml(frameId: string, html: string, seVersao: string | null): Promise<ResultadoDaGravacao>
  /** A versão do frame depois de mudar a aprovação; null quando o Doop recusou agora (tenta no próximo ciclo). */
  definirAprovacao(
    frameId: string,
    estado: 'ready_for_dev' | 'draft',
  ): Promise<{ versao: string } | null>
}

export type TipoDeErroDoDoop =
  'fora_do_ar' | 'chave_recusada' | 'resposta_invalida' | 'limite' | 'grande_demais'

export class ErroDoDoop extends Error {
  constructor(
    readonly tipo: TipoDeErroDoDoop,
    mensagem: string,
  ) {
    super(mensagem)
    this.name = 'ErroDoDoop'
  }
}

const AGENTE = 'flow-worker'
const TEMPO_LIMITE_MS = 10_000
/** Teto das respostas JSON do Doop (o get_canvas de 20 telas tem poucos KB). */
export const TETO_DO_JSON = 2_000_000
/** O HTML da tela é limitado em caracteres; em bytes, UTF-8 usa até 4 por caractere. */
const TETO_DO_HTML_EM_BYTES = LIMITE_DO_HTML_DA_TELA * 4

/** Lê o corpo em partes e para no teto, sem carregar o resto. */
async function lerComTeto(r: Response, teto: number, erro: () => ErroDoDoop): Promise<string> {
  if (!r.body) return ''
  const leitor = r.body.getReader()
  const partes: Uint8Array[] = []
  let total = 0
  for (;;) {
    let parte: ReadableStreamReadResult<Uint8Array>
    try {
      parte = await leitor.read()
    } catch {
      throw new ErroDoDoop('fora_do_ar', 'O Doop não respondeu.')
    }
    if (parte.done) break
    total += parte.value.byteLength
    if (total > teto) {
      await leitor.cancel().catch(() => undefined)
      throw erro()
    }
    partes.push(parte.value)
  }
  return new TextDecoder().decode(Buffer.concat(partes))
}

const texto = (v: string | undefined): string => v?.trim() ?? ''

/** DOOP_URL_INTERNA e DOOP_CHAVE presentes: só então a sincronia existe. */
export function doopConfigurado(env: NodeJS.ProcessEnv = process.env): boolean {
  return texto(env.DOOP_URL_INTERNA) !== '' && texto(env.DOOP_CHAVE) !== ''
}

function urlHttp(v: string): string | null {
  try {
    const u = new URL(v)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.toString().replace(/\/+$/, '')
  } catch {
    return null
  }
}

/** Só a URL do editor, para a web (o iframe do Canvas). */
export function urlPublicaDoDoop(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = texto(env.DOOP_URL_PUBLICA)
  return v === '' ? null : urlHttp(v)
}

const versaoDe = (updatedAt: string): string => String(new Date(updatedAt).getTime())

const APROVACAO = z.enum(['draft', 'ready_for_dev', 'needs_review'])
const canvasLido = z.object({
  pages: z.array(z.object({ id: z.string(), name: z.string() })),
  frames: z.array(
    z.object({
      id: z.string().min(1),
      pageId: z.string().optional(),
      name: z.string(),
      approvalStatus: APROVACAO,
      width: z.number(),
      height: z.number(),
      updatedAt: z.iso.datetime(),
      htmlBytes: z.number().optional(),
    }),
  ),
})
const canvasCriado = z.object({ id: z.string().min(1) })
const paginaCriada = z.object({ page: z.object({ id: z.string().min(1), name: z.string() }) })
const aprovacaoDefinida = z.object({ frame: z.object({ updatedAt: z.iso.datetime() }) })
const frameGravado = z.object({
  frame: z.object({ id: z.string().min(1), version: z.string().min(1) }),
})
const respostaRpc = z.object({
  error: z.unknown().optional(),
  result: z
    .object({
      isError: z.boolean().optional(),
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
    })
    .optional(),
})

const invalida = () => new ErroDoDoop('resposta_invalida', 'O Doop respondeu fora do combinado.')
const grandeDemais = () =>
  new ErroDoDoop('grande_demais', 'A tela no Doop passou do tamanho aceito.')
const lerJsonComTeto = async (r: Response) => lerJson(await lerComTeto(r, TETO_DO_JSON, invalida))

function analisar<T>(esquema: z.ZodType<T>, valor: unknown): T {
  const r = esquema.safeParse(valor)
  if (!r.success) throw invalida()
  return r.data
}

function lerJson(corpo: string): unknown {
  try {
    return JSON.parse(corpo)
  } catch {
    throw invalida()
  }
}

/** Resultado de uma ferramenta MCP: `{ erro: texto }` quando o Doop recusou (`isError`). */
type ResultadoDaFerramenta = { erro: false; valor: unknown } | { erro: string }

export function clienteDoop(
  env: NodeJS.ProcessEnv = process.env,
  f: typeof fetch = fetch,
): ClienteDoop {
  if (!doopConfigurado(env)) throw new Error('O Doop não está configurado no worker.')
  const base = urlHttp(texto(env.DOOP_URL_INTERNA))
  if (!base) throw new Error('DOOP_URL_INTERNA inválida.')
  const chave = texto(env.DOOP_CHAVE)

  async function pedir(
    caminho: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ): Promise<Response> {
    let r: Response
    try {
      r = await f(`${base}${caminho}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${chave}` },
        signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
        redirect: 'error',
      })
    } catch {
      throw new ErroDoDoop('fora_do_ar', 'O Doop não respondeu.')
    }
    if (r.status === 401 || r.status === 403) {
      throw new ErroDoDoop('chave_recusada', 'O Doop recusou a chave.')
    }
    if (r.status === 429) throw new ErroDoDoop('limite', 'O Doop pediu para esperar.')
    if (r.status >= 500) throw new ErroDoDoop('fora_do_ar', 'O Doop não respondeu.')
    return r
  }

  let idDoRpc = 0
  async function ferramenta(
    nome: string,
    args: Record<string, unknown>,
  ): Promise<ResultadoDaFerramenta> {
    const r = await pedir('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ++idDoRpc,
        method: 'tools/call',
        params: { name: nome, arguments: { ...args, agent_name: AGENTE } },
      }),
    })
    if (!r.ok) throw invalida()
    const corpo = await lerComTeto(r, TETO_DO_JSON, invalida)
    const tipo = r.headers.get('content-type') ?? ''
    const json = tipo.includes('text/event-stream')
      ? lerJson(
          corpo
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())
            .join(''),
        )
      : lerJson(corpo)
    const rpc = analisar(respostaRpc, json)
    if (rpc.error !== undefined || !rpc.result) throw invalida()
    const conteudo = rpc.result.content.find((c) => c.type === 'text')?.text
    if (rpc.result.isError) return { erro: conteudo ?? '' }
    if (conteudo === undefined) throw invalida()
    return { erro: false, valor: lerJson(conteudo) }
  }

  async function lerCanvasCru(canvasId: string) {
    const r = await ferramenta('get_canvas', { canvas_id: canvasId })
    if (r.erro === false) return analisar(canvasLido, r.valor)
    // só "no canvas with id" quer dizer canvas apagado; outra recusa é resposta fora do combinado
    if (r.erro.includes('no canvas with id')) return null
    throw invalida()
  }

  return {
    async criarCanvas(nome) {
      const r = await ferramenta('create_canvas', { name: nome })
      if (r.erro !== false) throw invalida()
      return { id: analisar(canvasCriado, r.valor).id }
    },

    async lerCanvas(canvasId) {
      const c = await lerCanvasCru(canvasId)
      if (!c) return null
      const paginas = new Map(c.pages.map((p) => [p.id, p.name]))
      return {
        frames: c.frames.map((fr) => ({
          id: fr.id,
          nome: fr.name,
          pagina: (fr.pageId && paginas.get(fr.pageId)) || '',
          largura: fr.width,
          altura: fr.height,
          versao: versaoDe(fr.updatedAt),
          aprovacao: fr.approvalStatus,
          vazio: fr.htmlBytes === 0,
        })),
      }
    },

    async criarFrame(canvasId, e) {
      let pagina: string | null = null
      if (e.pagina.trim() !== '') {
        const c = await lerCanvasCru(canvasId)
        if (!c) throw invalida()
        const nome = e.pagina.trim()
        pagina = c.pages.find((p) => p.name.toLowerCase() === nome.toLowerCase())?.id ?? null
        if (!pagina) {
          const r = await ferramenta('create_canvas_page', { canvas_id: canvasId, name: nome })
          if (r.erro !== false) throw invalida()
          pagina = analisar(paginaCriada, r.valor).page.id
        }
      }
      const q = new URLSearchParams({
        name: e.nome,
        width: String(e.largura),
        height: String(e.altura),
      })
      if (pagina) q.set('page', pagina)
      const r = await pedir(`/api/v1/canvases/${encodeURIComponent(canvasId)}/frames?${q}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
        body: '',
      })
      if (r.status !== 201 && r.status !== 200) throw invalida()
      const { frame } = analisar(frameGravado, await lerJsonComTeto(r))
      return { id: frame.id, versao: frame.version }
    },

    async lerHtml(frameId) {
      const r = await pedir(`/api/v1/frames/${encodeURIComponent(frameId)}/html`)
      if (r.status === 404) return null
      if (!r.ok) throw invalida()
      const versao = (r.headers.get('etag') ?? '').replace(/^W\//, '').replace(/^"|"$/g, '')
      if (!/^\d+$/.test(versao)) throw invalida()
      const html = await lerComTeto(r, TETO_DO_HTML_EM_BYTES, grandeDemais)
      if (html.length > LIMITE_DO_HTML_DA_TELA) throw grandeDemais()
      return { html, versao }
    },

    async gravarHtml(frameId, html, seVersao) {
      const r = await pedir(`/api/v1/frames/${encodeURIComponent(frameId)}/html`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          ...(seVersao === null ? {} : { 'If-Match': `"${seVersao}"` }),
        },
        body: html,
      })
      if (r.status === 409) return { tipo: 'conflito' }
      if (r.status === 404) return { tipo: 'sumiu' }
      if (!r.ok) throw invalida()
      return { tipo: 'ok', versao: analisar(frameGravado, await lerJsonComTeto(r)).frame.version }
    },

    async definirAprovacao(frameId, estado) {
      const r = await ferramenta('set_frame_approval', { frame_id: frameId, status: estado })
      if (r.erro !== false) return null
      return { versao: versaoDe(analisar(aprovacaoDefinida, r.valor).frame.updatedAt) }
    },
  }
}
