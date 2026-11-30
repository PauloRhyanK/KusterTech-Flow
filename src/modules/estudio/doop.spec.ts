import { describe, expect, test } from 'vitest'
import { LIMITE_DO_HTML_DA_TELA } from './canvas'
import { clienteDoop, doopConfigurado, ErroDoDoop, TETO_DO_JSON, urlPublicaDoDoop } from './doop'
import getCanvas from './__fixtures__/doop/mcp-get_canvas.json'
import getCanvasAprovada from './__fixtures__/doop/mcp-get_canvas-aprovada.json'
import getCanvasInexistente from './__fixtures__/doop/mcp-get_canvas-inexistente.json'
import createCanvas from './__fixtures__/doop/mcp-create_canvas.json'
import createPage from './__fixtures__/doop/mcp-create_canvas_page.json'
import setApproval from './__fixtures__/doop/mcp-set_frame_approval.json'
import mcpChaveRecusada from './__fixtures__/doop/mcp-chave-recusada.json'
import getHtml from './__fixtures__/doop/rest-get-html.json'
import getHtmlSumiu from './__fixtures__/doop/rest-get-html-sumiu.json'
import getHtmlChave from './__fixtures__/doop/rest-get-html-chave-recusada.json'
import postFrame from './__fixtures__/doop/rest-post-frame.json'
import putOk from './__fixtures__/doop/rest-put-html-ok.json'
import putConflito from './__fixtures__/doop/rest-put-html-conflito.json'

const CHAVE = 'dpk_chave_de_mentira_123'
const ENV = {
  DOOP_URL_INTERNA: 'http://doop:4400',
  DOOP_CHAVE: CHAVE,
} as unknown as NodeJS.ProcessEnv

interface Chamada {
  url: string
  metodo: string
  cabecalhos: Headers
  corpo: string
}

type Resposta = { status: number; headers?: Record<string, string | null>; body: unknown }

/** fetch falso: devolve as respostas na ordem e guarda as chamadas. */
function fetchFalso(...respostas: (Resposta | Error)[]) {
  const chamadas: Chamada[] = []
  const f = (async (url: string | URL, init?: RequestInit) => {
    chamadas.push({
      url: String(url),
      metodo: init?.method ?? 'GET',
      cabecalhos: new Headers(init?.headers),
      corpo: typeof init?.body === 'string' ? init.body : '',
    })
    const r = respostas.shift()
    if (!r) throw new Error('sem resposta gravada')
    if (r instanceof Error) throw r
    const headers = new Headers()
    for (const [k, v] of Object.entries(r.headers ?? {})) if (v) headers.set(k, v)
    const corpo = typeof r.body === 'string' ? r.body : JSON.stringify(r.body)
    return new Response(corpo, { status: r.status, headers })
  }) as typeof fetch
  return { f, chamadas }
}

describe('cliente do Doop', () => {
  test('lerHtml devolve html e a versão do ETag', async () => {
    const { f, chamadas } = fetchFalso(getHtml)
    const r = await clienteDoop(ENV, f).lerHtml('mxNcxqIta8')
    expect(r).toEqual({ html: '<main><h1>Tela Exemplo</h1></main>', versao: '1796057956719' })
    expect(chamadas[0]!.url).toBe('http://doop:4400/api/v1/frames/mxNcxqIta8/html')
  })

  test('gravarHtml manda If-Match entre aspas e devolve a versão nova', async () => {
    const { f, chamadas } = fetchFalso(putOk)
    const r = await clienteDoop(ENV, f).gravarHtml('mxNcxqIta8', '<main>v2</main>', '1796057956719')
    expect(r).toEqual({ tipo: 'ok', versao: '1796057956740' })
    expect(chamadas[0]!.metodo).toBe('PUT')
    expect(chamadas[0]!.cabecalhos.get('if-match')).toBe('"1796057956719"')
    expect(chamadas[0]!.cabecalhos.get('content-type')).toMatch(/^text\/html/)
    expect(chamadas[0]!.corpo).toBe('<main>v2</main>')
  })

  test('gravarHtml com 409 → conflito', async () => {
    const { f } = fetchFalso(putConflito)
    expect(await clienteDoop(ENV, f).gravarHtml('mxNcxqIta8', 'x', '1')).toEqual({
      tipo: 'conflito',
    })
  })

  test('404 → sumiu', async () => {
    const { f } = fetchFalso(getHtmlSumiu, getHtmlSumiu)
    const c = clienteDoop(ENV, f)
    expect(await c.gravarHtml('nao-existe', 'x', null)).toEqual({ tipo: 'sumiu' })
    expect(await c.lerHtml('nao-existe')).toBeNull()
  })

  test('401 → ErroDoDoop chave_recusada', async () => {
    const { f } = fetchFalso(getHtmlChave, mcpChaveRecusada)
    const c = clienteDoop(ENV, f)
    await expect(c.lerHtml('x')).rejects.toMatchObject({ tipo: 'chave_recusada' })
    await expect(c.lerCanvas('x')).rejects.toMatchObject({ tipo: 'chave_recusada' })
  })

  test('429 → limite', async () => {
    const { f } = fetchFalso({ status: 429, body: { error: { code: 'limit' } } })
    await expect(clienteDoop(ENV, f).lerHtml('x')).rejects.toMatchObject({ tipo: 'limite' })
  })

  test('fetch rejeitado → fora_do_ar', async () => {
    const { f } = fetchFalso(new TypeError('fetch failed'), { status: 502, body: 'Bad Gateway' })
    const c = clienteDoop(ENV, f)
    await expect(c.lerHtml('x')).rejects.toMatchObject({ tipo: 'fora_do_ar' })
    await expect(c.lerHtml('x')).rejects.toMatchObject({ tipo: 'fora_do_ar' })
  })

  test('JSON-RPC com error → resposta_invalida', async () => {
    const { f } = fetchFalso({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Invalid params' } },
    })
    await expect(clienteDoop(ENV, f).lerCanvas('x')).rejects.toMatchObject({
      tipo: 'resposta_invalida',
    })
  })

  test('lerCanvas mapeia páginas para pagina e a aprovação', async () => {
    const { f, chamadas } = fetchFalso(getCanvas, getCanvasAprovada)
    const c = clienteDoop(ENV, f)
    expect(await c.lerCanvas('COedUyQGYm')).toEqual({
      frames: [
        {
          id: 'mxNcxqIta8',
          nome: 'Tela Exemplo',
          pagina: 'Paciente',
          largura: 1440,
          altura: 900,
          versao: '1796057956719',
          aprovacao: 'draft',
          vazio: false,
        },
      ],
    })
    expect((await c.lerCanvas('COedUyQGYm'))!.frames[0]!.aprovacao).toBe('ready_for_dev')
    const rpc = JSON.parse(chamadas[0]!.corpo)
    expect(rpc).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {
        name: 'get_canvas',
        arguments: { canvas_id: 'COedUyQGYm', agent_name: 'flow-worker' },
      },
    })
    expect(chamadas[0]!.url).toBe('http://doop:4400/mcp')
  })

  test('lerCanvas de canvas apagado no Doop → null', async () => {
    const { f } = fetchFalso(getCanvasInexistente)
    expect(await clienteDoop(ENV, f).lerCanvas('nao-existe')).toBeNull()
  })

  test('outro erro de ferramenta no get_canvas não vira "canvas apagado"', async () => {
    const outro = structuredClone(getCanvasInexistente)
    outro.body = outro.body.replace('no canvas with id nao-existe', 'database is busy')
    const { f } = fetchFalso(outro)
    await expect(clienteDoop(ENV, f).lerCanvas('x')).rejects.toMatchObject({
      tipo: 'resposta_invalida',
    })
  })

  test('lerCanvas marca o frame vazio (htmlBytes 0)', async () => {
    const vazio = structuredClone(getCanvas)
    vazio.body = vazio.body.replace('htmlBytes\\\": 34', 'htmlBytes\\\": 0')
    const { f } = fetchFalso(getCanvas, vazio)
    const c = clienteDoop(ENV, f)
    expect((await c.lerCanvas('x'))!.frames[0]!.vazio).toBe(false)
    expect((await c.lerCanvas('x'))!.frames[0]!.vazio).toBe(true)
  })

  test('criarCanvas devolve o id', async () => {
    const { f } = fetchFalso(createCanvas)
    expect(await clienteDoop(ENV, f).criarCanvas('Canvas Exemplo')).toEqual({ id: 'COedUyQGYm' })
  })

  test('criarFrame cria a página que falta e cria o frame nela', async () => {
    const semPagina = structuredClone(getCanvas)
    const conteudo = JSON.parse(JSON.parse(semPagina.body).result.content[0].text)
    conteudo.pages = conteudo.pages.filter((p: { name: string }) => p.name !== 'Paciente')
    const rpc = JSON.parse(semPagina.body)
    rpc.result.content[0].text = JSON.stringify(conteudo)
    semPagina.body = JSON.stringify(rpc)
    const { f, chamadas } = fetchFalso(semPagina, createPage, postFrame)
    const r = await clienteDoop(ENV, f).criarFrame('COedUyQGYm', {
      nome: 'Tela Exemplo',
      pagina: 'Paciente',
      largura: 1440,
      altura: 900,
    })
    expect(r).toEqual({ id: 'mxNcxqIta8', versao: '1796057956719' })
    expect(JSON.parse(chamadas[1]!.corpo).params).toMatchObject({
      name: 'create_canvas_page',
      arguments: { canvas_id: 'COedUyQGYm', name: 'Paciente' },
    })
    const url = new URL(chamadas[2]!.url)
    expect(url.pathname).toBe('/api/v1/canvases/COedUyQGYm/frames')
    expect(url.searchParams.get('page')).toBe('rO8ht6dYE5')
    expect(url.searchParams.get('name')).toBe('Tela Exemplo')
    expect(url.searchParams.get('width')).toBe('1440')
  })

  test('criarFrame sem trilha usa a primeira página', async () => {
    const { f, chamadas } = fetchFalso(postFrame)
    await clienteDoop(ENV, f).criarFrame('COedUyQGYm', {
      nome: 'Tela Exemplo',
      pagina: '',
      largura: 390,
      altura: 844,
    })
    expect(chamadas).toHaveLength(1)
    expect(new URL(chamadas[0]!.url).searchParams.has('page')).toBe(false)
  })

  test('definirAprovacao devolve a versão nova do frame (aprovar muda o ETag no Doop)', async () => {
    const { f, chamadas } = fetchFalso(setApproval)
    expect(await clienteDoop(ENV, f).definirAprovacao('mxNcxqIta8', 'ready_for_dev')).toEqual({
      versao: '1796057979344',
    })
    expect(JSON.parse(chamadas[0]!.corpo).params.arguments).toMatchObject({
      frame_id: 'mxNcxqIta8',
      status: 'ready_for_dev',
    })
  })

  test('definirAprovacao recusada pelo Doop agora (desenho ainda gravando) → null', async () => {
    const { f } = fetchFalso({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: {
        jsonrpc: '2.0',
        id: 1,
        result: {
          isError: true,
          content: [{ type: 'text', text: 'Error: the design is still streaming' }],
        },
      },
    })
    expect(await clienteDoop(ENV, f).definirAprovacao('x', 'draft')).toBeNull()
  })

  test('resposta em text/event-stream também é lida', async () => {
    const { f } = fetchFalso({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: `event: message\ndata: ${createCanvas.body}\n\n`,
    })
    expect(await clienteDoop(ENV, f).criarCanvas('Canvas Exemplo')).toEqual({ id: 'COedUyQGYm' })
  })

  test('nenhuma chamada sai sem Authorization', async () => {
    const { f, chamadas } = fetchFalso(getHtml, putOk, getCanvas, createCanvas, setApproval)
    const c = clienteDoop(ENV, f)
    await c.lerHtml('a')
    await c.gravarHtml('a', 'x', null)
    await c.lerCanvas('a')
    await c.criarCanvas('a')
    await c.definirAprovacao('a', 'draft')
    expect(chamadas).toHaveLength(5)
    for (const ch of chamadas) expect(ch.cabecalhos.get('authorization')).toBe(`Bearer ${CHAVE}`)
  })

  test('a mensagem de erro não contém a chave', async () => {
    const respostas = [
      getHtmlChave,
      { status: 429, body: '' },
      new TypeError(`fetch failed ${CHAVE}`),
      { status: 200, body: 'não é json' },
    ]
    const { f } = fetchFalso(...respostas)
    const c = clienteDoop(ENV, f)
    for (let i = 0; i < respostas.length; i++) {
      const erro = await c.lerCanvas('x').catch((e: unknown) => e)
      expect(erro).toBeInstanceOf(ErroDoDoop)
      expect(String((erro as Error).message)).not.toContain(CHAVE)
      expect(JSON.stringify(erro)).not.toContain(CHAVE)
    }
  })

  test('doopConfigurado é false sem DOOP_CHAVE', () => {
    expect(
      doopConfigurado({ DOOP_URL_INTERNA: 'http://doop:4400' } as unknown as NodeJS.ProcessEnv),
    ).toBe(false)
    expect(doopConfigurado({ ...ENV, DOOP_CHAVE: '  ' })).toBe(false)
    expect(doopConfigurado({ DOOP_CHAVE: CHAVE } as unknown as NodeJS.ProcessEnv)).toBe(false)
    expect(doopConfigurado(ENV)).toBe(true)
  })

  test('urlPublicaDoDoop só com endereço http(s) válido', () => {
    expect(urlPublicaDoDoop({} as unknown as NodeJS.ProcessEnv)).toBeNull()
    expect(
      urlPublicaDoDoop({ DOOP_URL_PUBLICA: 'javascript:x' } as unknown as NodeJS.ProcessEnv),
    ).toBeNull()
    expect(
      urlPublicaDoDoop({
        DOOP_URL_PUBLICA: 'https://oficina.exemplo.ts.net:8443/',
      } as unknown as NodeJS.ProcessEnv),
    ).toBe('https://oficina.exemplo.ts.net:8443')
  })

  test('lerHtml acima do limite da tela → ErroDoDoop grande_demais', async () => {
    const { f } = fetchFalso(
      { status: 200, headers: { etag: '"1"' }, body: 'a'.repeat(LIMITE_DO_HTML_DA_TELA + 1) },
      { status: 200, headers: { etag: '"1"' }, body: 'é'.repeat(LIMITE_DO_HTML_DA_TELA) },
    )
    const c = clienteDoop(ENV, f)
    await expect(c.lerHtml('x')).rejects.toMatchObject({ tipo: 'grande_demais' })
    expect((await c.lerHtml('x'))!.html).toHaveLength(LIMITE_DO_HTML_DA_TELA)
  })

  test('resposta JSON acima do teto → resposta_invalida, sem ler tudo', async () => {
    const { f } = fetchFalso({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: ' '.repeat(TETO_DO_JSON + 1),
    })
    await expect(clienteDoop(ENV, f).lerCanvas('x')).rejects.toMatchObject({
      tipo: 'resposta_invalida',
    })
  })
})
