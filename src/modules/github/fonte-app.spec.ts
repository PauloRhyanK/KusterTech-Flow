import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { ErroDeIntegracao } from './erros'
import { criarFonteApp } from './fonte-app'
import type { RefRepositorio } from './fonte'
import issueReaberta from './fixtures/escritas/issue-reaberta.json'
import issueCriada from './fixtures/escritas/issue-criada.json'
import instalacoes from './fixtures/instalacoes.json'
import repositorios from './fixtures/repositorios.json'
import issuesPortal from './fixtures/kustertech-exemplo__portal/issues.json'
import pullsPortal from './fixtures/kustertech-exemplo__portal/pulls.json'
import deploymentsPortal from './fixtures/kustertech-exemplo__portal/deployments.json'
import statusesPortal from './fixtures/kustertech-exemplo__portal/deployment-statuses.json'

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})

const API = 'https://api.exemplo.test'
const TOKEN = 'ghs_TOKEN_DE_INSTALACAO_FICTICIO'
const AGORA = new Date('2026-10-26T15:00:00.000Z')
const repo: RefRepositorio = {
  githubId: BigInt(5001),
  instalacaoId: BigInt(900001),
  nomeCompleto: 'kustertech-exemplo/portal',
}

interface Chamada {
  url: URL
  metodo: string
  cabecalhos: Record<string, string>
  corpo?: string
}
type Resposta = { status?: number; corpo?: unknown; cabecalhos?: Record<string, string> }
type Rota = Resposta | ((c: Chamada) => Resposta)

function json(r: Resposta): Response {
  return new Response(JSON.stringify(r.corpo ?? {}), {
    status: r.status ?? 200,
    headers: r.cabecalhos,
  })
}

function criar(rotas: Record<string, Rota>, relogio: () => Date = () => AGORA) {
  const chamadas: Chamada[] = []
  const fetchFalso = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(entrada))
    const metodo = init?.method ?? 'GET'
    const chamada = {
      url,
      metodo,
      cabecalhos: init?.headers as Record<string, string>,
      corpo: typeof init?.body === 'string' ? init.body : undefined,
    }
    chamadas.push(chamada)
    const rota = rotas[`${metodo} ${url.pathname}`]
    if (!rota) return json({ status: 404, corpo: { message: 'rota inesperada' } })
    return json(typeof rota === 'function' ? rota(chamada) : rota)
  }) as typeof fetch
  const fonte = criarFonteApp(
    { appId: '123456', chavePrivada: privateKey, apiUrl: API },
    fetchFalso,
    relogio,
  )
  return { fonte, chamadas }
}

// O token da instalação responde; qualquer outra chamada rejeita o fetch.
function criarComFetchQueFalha() {
  const fetchFalso = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(entrada))
    if (`${init?.method ?? 'GET'} ${url.pathname}` === TOKEN_PATH) {
      return json({ status: 201, corpo: { token: TOKEN, expires_at: '2026-10-26T16:00:00Z' } })
    }
    throw new TypeError('rede fora do ar')
  }) as typeof fetch
  const fonte = criarFonteApp(
    { appId: '123456', chavePrivada: privateKey, apiUrl: API },
    fetchFalso,
    () => AGORA,
  )
  return { fonte }
}

const tokenRota = (expiraEm = '2026-10-26T16:00:00Z'): Rota => ({
  status: 201,
  corpo: { token: TOKEN, expires_at: expiraEm },
})
const TOKEN_PATH = 'POST /app/installations/900001/access_tokens'

describe('JWT da App', () => {
  test('alg RS256, iss = appId, exp − iat ≤ 600 s; assinatura verifica com a chave pública', async () => {
    const { fonte, chamadas } = criar({
      'GET /app/installations': { corpo: instalacoes },
      [TOKEN_PATH]: tokenRota(),
      'GET /installation/repositories': { corpo: repositorios },
    })
    await fonte.listarRepositorios()
    const auth = chamadas[0]!.cabecalhos.Authorization!
    expect(auth.startsWith('Bearer ')).toBe(true)
    const [cab, corpo, assinatura] = auth.slice(7).split('.') as [string, string, string]
    const cabecalho = JSON.parse(Buffer.from(cab, 'base64url').toString())
    const payload = JSON.parse(Buffer.from(corpo, 'base64url').toString())
    expect(cabecalho).toMatchObject({ alg: 'RS256', typ: 'JWT' })
    expect(payload.iss).toBe('123456')
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(600)
    expect(payload.iat).toBe(Math.floor(AGORA.getTime() / 1000) - 60)
    const ok = createVerify('RSA-SHA256')
      .update(`${cab}.${corpo}`)
      .verify(createPublicKey(publicKey), Buffer.from(assinatura, 'base64url'))
    expect(ok).toBe(true)
  })

  test('cabeçalhos da API REST v2022-11-28 e token de instalação nas chamadas de repositório', async () => {
    const { fonte, chamadas } = criar({
      'GET /app/installations': { corpo: instalacoes },
      [TOKEN_PATH]: tokenRota(),
      'GET /installation/repositories': { corpo: repositorios },
    })
    const repos = await fonte.listarRepositorios()
    expect(repos).toHaveLength(6)
    expect(repos[0]).toMatchObject({
      instalacaoId: BigInt(900001),
      nomeCompleto: 'kustertech-exemplo/portal',
    })
    expect(chamadas.every((c) => c.cabecalhos.Accept === 'application/vnd.github+json')).toBe(true)
    expect(chamadas.every((c) => c.cabecalhos['X-GitHub-Api-Version'] === '2022-11-28')).toBe(true)
    expect(chamadas[2]!.cabecalhos.Authorization).toBe(`Bearer ${TOKEN}`)
  })
})

describe('token de instalação', () => {
  test('é reutilizado até 1 min antes de expires_at e renovado depois', async () => {
    let agora = AGORA
    const { fonte, chamadas } = criar(
      {
        [TOKEN_PATH]: tokenRota('2026-10-26T16:00:00Z'),
        'GET /repos/kustertech-exemplo/portal/issues': { corpo: [] },
      },
      () => agora,
    )
    await fonte.listarIssuesAtualizadas(repo, null)
    await fonte.listarIssuesAtualizadas(repo, null)
    const emissoes = () => chamadas.filter((c) => c.metodo === 'POST').length
    expect(emissoes()).toBe(1)
    agora = new Date('2026-10-26T15:59:30Z')
    await fonte.listarIssuesAtualizadas(repo, null)
    expect(emissoes()).toBe(2)
  })
})

describe('paginação e filtros', () => {
  test('segue Link rel="next" até a última página e concatena', async () => {
    const itens = issuesPortal.filter((i) => !('pull_request' in i))
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      'GET /repos/kustertech-exemplo/portal/issues': (c) =>
        c.url.searchParams.get('page') === '2'
          ? { corpo: itens.slice(2) }
          : {
              corpo: itens.slice(0, 2),
              cabecalhos: {
                Link: `<${API}/repos/kustertech-exemplo/portal/issues?page=2>; rel="next", <${API}/repos/kustertech-exemplo/portal/issues?page=2>; rel="last"`,
              },
            },
    })
    const issues = await fonte.listarIssuesAtualizadas(repo, null)
    expect(issues.map((i) => i.numero)).toEqual([1, 2, 3, 4])
    expect(chamadas.filter((c) => c.metodo === 'GET')).toHaveLength(2)
  })

  test('issues: since em ISO 8601, parâmetros fixos e itens de PR descartados', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      'GET /repos/kustertech-exemplo/portal/issues': { corpo: issuesPortal },
    })
    const desde = new Date('2026-10-10T00:00:00Z')
    const issues = await fonte.listarIssuesAtualizadas(repo, desde)
    expect(issues.map((i) => i.numero)).toEqual([1, 2, 3, 4])
    const q = chamadas.at(-1)!.url.searchParams
    expect(q.get('since')).toBe('2026-10-10T00:00:00.000Z')
    expect(q.get('state')).toBe('all')
    expect(q.get('sort')).toBe('updated')
    expect(q.get('direction')).toBe('asc')
    expect(q.get('per_page')).toBe('100')
  })

  test('PRs param na página com atualização anterior a desde', async () => {
    const [recente, antigo] = pullsPortal as [
      (typeof pullsPortal)[number],
      (typeof pullsPortal)[number],
    ]
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      'GET /repos/kustertech-exemplo/portal/pulls': (c) =>
        c.url.searchParams.get('page') === '2'
          ? {
              corpo: [antigo],
              cabecalhos: {
                Link: `<${API}/repos/kustertech-exemplo/portal/pulls?page=3>; rel="next"`,
              },
            }
          : {
              corpo: [recente],
              cabecalhos: {
                Link: `<${API}/repos/kustertech-exemplo/portal/pulls?page=2>; rel="next"`,
              },
            },
    })
    // p1 (20/10) ≥ desde → segue; p2 tem item de 15/10 < desde → para, sem pedir p3
    const desde = new Date('2026-10-18T00:00:00Z')
    const prs = await fonte.listarPullRequestsAtualizados(repo, desde)
    expect(prs.map((p) => p.numero)).toEqual([6])
    expect(chamadas.filter((c) => c.metodo === 'GET')).toHaveLength(2)
  })

  test('PRs: sem desde, lê todas as páginas', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      'GET /repos/kustertech-exemplo/portal/pulls': (c) =>
        c.url.searchParams.get('page') === '2'
          ? { corpo: [pullsPortal[1]] }
          : {
              corpo: [pullsPortal[0]],
              cabecalhos: {
                Link: `<${API}/repos/kustertech-exemplo/portal/pulls?page=2>; rel="next"`,
              },
            },
    })
    const prs = await fonte.listarPullRequestsAtualizados(repo, null)
    expect(prs.map((p) => p.numero)).toEqual([6, 5])
    expect(chamadas.filter((c) => c.metodo === 'GET')).toHaveLength(2)
  })

  test('checks: envolve check_runs', async () => {
    const sha = 'a'.repeat(40)
    const { fonte } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`GET /repos/kustertech-exemplo/portal/commits/${sha}/check-runs`]: {
        corpo: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'success' }] },
      },
    })
    expect(await fonte.listarChecks(repo, sha)).toEqual([
      { status: 'completed', conclusao: 'success' },
    ])
  })
})

describe('categorias de falha', () => {
  async function falha(rotas: Record<string, Rota>, fetchQuebra = false) {
    const { fonte } = criar(rotas)
    const alvo = fetchQuebra
      ? criarFonteApp(
          { appId: '1', chavePrivada: privateKey, apiUrl: API },
          (async () => {
            throw new TypeError('fetch failed: ' + TOKEN)
          }) as typeof fetch,
          () => AGORA,
        )
      : fonte
    try {
      await alvo.listarIssuesAtualizadas(repo, null)
    } catch (e) {
      return e as ErroDeIntegracao
    }
    throw new Error('esperava falha')
  }
  const ISSUES = 'GET /repos/kustertech-exemplo/portal/issues'

  test('401 → autenticacao', async () => {
    const e = await falha({ [TOKEN_PATH]: { status: 401, corpo: { message: 'Bad credentials' } } })
    expect(e).toBeInstanceOf(ErroDeIntegracao)
    expect(e.categoria).toBe('autenticacao')
  })

  test('403 com x-ratelimit-remaining 0 → limite com tentarApos = x-ratelimit-reset', async () => {
    const reset = Math.floor(AGORA.getTime() / 1000) + 1800
    const e = await falha({
      [TOKEN_PATH]: tokenRota(),
      [ISSUES]: {
        status: 403,
        cabecalhos: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
      },
    })
    expect(e.categoria).toBe('limite')
    expect(e.tentarApos).toEqual(new Date(reset * 1000))
  })

  test('429 com retry-after → limite', async () => {
    const e = await falha({
      [TOKEN_PATH]: tokenRota(),
      [ISSUES]: { status: 429, cabecalhos: { 'retry-after': '120' } },
    })
    expect(e.categoria).toBe('limite')
    expect(e.tentarApos).toEqual(new Date(AGORA.getTime() + 120_000))
  })

  test('403 sem limite e 404 de repo → sem-acesso', async () => {
    expect((await falha({ [TOKEN_PATH]: tokenRota(), [ISSUES]: { status: 403 } })).categoria).toBe(
      'sem-acesso',
    )
    expect((await falha({ [TOKEN_PATH]: tokenRota(), [ISSUES]: { status: 404 } })).categoria).toBe(
      'sem-acesso',
    )
  })

  test('404 ao emitir token de instalação → sem-acesso (instalação removida)', async () => {
    expect((await falha({ [TOKEN_PATH]: { status: 404 } })).categoria).toBe('sem-acesso')
  })

  test('5xx e fetch rejeitado → rede; resposta que não é JSON → resposta-invalida', async () => {
    expect((await falha({ [TOKEN_PATH]: tokenRota(), [ISSUES]: { status: 502 } })).categoria).toBe(
      'rede',
    )
    expect((await falha({}, true)).categoria).toBe('rede')
    expect(
      (await falha({ [TOKEN_PATH]: tokenRota(), [ISSUES]: { corpo: { nao: 'lista' } } })).categoria,
    ).toBe('resposta-invalida')
  })

  test('fetch que não responde estoura o teto da chamada → rede (transitória), com o signal em cada chamada', async () => {
    const sinais: (AbortSignal | null | undefined)[] = []
    const fonte = criarFonteApp(
      { appId: '1', chavePrivada: privateKey, apiUrl: API },
      ((_entrada: string | URL | Request, init?: RequestInit) => {
        sinais.push(init?.signal)
        // Só o signal encerra a espera, como um GitHub que nunca responde.
        return new Promise<Response>((_resolver, rejeitar) => {
          init?.signal?.addEventListener('abort', () => rejeitar(init.signal!.reason))
        })
      }) as typeof fetch,
      () => AGORA,
      20,
    )
    const e = await fonte.listarIssuesAtualizadas(repo, null).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(ErroDeIntegracao)
    expect((e as ErroDeIntegracao).categoria).toBe('rede')
    expect(sinais).toHaveLength(1)
    expect(sinais[0]).toBeInstanceOf(AbortSignal)
  })

  test('corpo que estoura o teto no meio da leitura → rede, não resposta-invalida', async () => {
    const lento = criarFonteApp(
      { appId: '1', chavePrivada: privateKey, apiUrl: API },
      (async (entrada: string | URL | Request, init?: RequestInit) => {
        if (String(entrada).endsWith('/access_tokens')) {
          return json({ status: 201, corpo: { token: TOKEN, expires_at: '2026-10-26T16:00:00Z' } })
        }
        const corpo = new ReadableStream<Uint8Array>({
          start(c) {
            init?.signal?.addEventListener('abort', () => c.error(init.signal!.reason))
          },
        })
        return new Response(corpo, { status: 200 })
      }) as typeof fetch,
      () => AGORA,
      20,
    )
    const e = await lento.lerIssue(repo, 42).catch((x: unknown) => x)
    expect((e as ErroDeIntegracao).categoria).toBe('rede')
  })

  test('nenhuma mensagem de erro contém o token, o JWT ou o corpo da resposta', async () => {
    const CORPO = 'CORPO-SECRETO-DA-RESPOSTA'
    const casos = await Promise.all([
      falha({ [TOKEN_PATH]: { status: 401, corpo: { message: CORPO, token: TOKEN } } }),
      falha({ [TOKEN_PATH]: tokenRota(), [ISSUES]: { status: 500, corpo: { message: CORPO } } }),
      falha({ [TOKEN_PATH]: tokenRota(), [ISSUES]: { corpo: [{ title: CORPO }] } }),
      falha({}, true),
    ])
    for (const e of casos) {
      expect(e).toBeInstanceOf(ErroDeIntegracao)
      const texto = `${e.message} ${e.stack ?? ''} ${JSON.stringify(e)}`
      expect(texto).not.toContain(TOKEN)
      expect(texto).not.toContain(CORPO)
      expect(texto).not.toMatch(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)
      expect(texto).not.toContain('PRIVATE KEY')
      expect((e as Error & { cause?: unknown }).cause).toBeUndefined()
    }
  })
})

describe('deployments e comparação de commits', () => {
  const statuses = statusesPortal as Record<string, unknown[]>
  const rotasDeStatuses = Object.fromEntries(
    deploymentsPortal.map((d) => [
      `GET /repos/kustertech-exemplo/portal/deployments/${d.id}/statuses`,
      { corpo: statuses[String(d.id)]!.slice(0, 1) } as Rota,
    ]),
  )
  const M = '1' + 'c'.repeat(39)
  const V2 = '1' + 'e'.repeat(39)

  test('listarDeployments(portal, null): 1 GET de deployments + 7 GET de statuses (per_page=1); 7 itens; k=3 traz o status success, não o in_progress', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      'GET /repos/kustertech-exemplo/portal/deployments': { corpo: deploymentsPortal },
      ...rotasDeStatuses,
    })
    const itens = await fonte.listarDeployments(repo, null)
    const gets = chamadas.filter((c) => c.metodo === 'GET')
    expect(gets).toHaveLength(8)
    expect(gets[0]!.url.searchParams.get('per_page')).toBe('100')
    expect(gets.slice(1).every((c) => c.url.searchParams.get('per_page') === '1')).toBe(true)
    expect(itens).toHaveLength(7)
    const k3 = itens.find((d) => d.githubId === BigInt(6000003))!
    expect(k3.status).toMatchObject({ githubId: BigInt(5000003), estado: 'success' })
  })

  test('listarDeployments com desde 2026-10-16T11:00:00Z → ids 6000005, 6000004, 6000003, 916002; para na página com item anterior a desde (Link com segunda página não é pedido)', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      'GET /repos/kustertech-exemplo/portal/deployments': {
        corpo: deploymentsPortal,
        cabecalhos: {
          Link: `<${API}/repos/kustertech-exemplo/portal/deployments?page=2>; rel="next"`,
        },
      },
      ...rotasDeStatuses,
    })
    const itens = await fonte.listarDeployments(repo, new Date('2026-10-16T11:00:00Z'))
    expect(itens.map((d) => d.githubId)).toEqual([
      BigInt(6000005),
      BigInt(6000004),
      BigInt(6000003),
      BigInt(916002),
    ])
    expect(
      chamadas.filter(
        (c) => c.url.pathname.endsWith('/deployments') && c.url.search.includes('page=2'),
      ),
    ).toHaveLength(0)
  })

  test('compararCommits: URL .../compare/{M}...{V2}?per_page=100 → ahead, commits [V2]; 404 → commit-desconhecido; 401 → autenticacao; nenhuma mensagem contém o token', async () => {
    const caminho = `GET /repos/kustertech-exemplo/portal/compare/${M}...${V2}`
    const ok = criar({
      [TOKEN_PATH]: tokenRota(),
      [caminho]: { corpo: { status: 'ahead', total_commits: 1, commits: [{ sha: V2 }] } },
    })
    expect(await ok.fonte.compararCommits(repo, M, V2)).toEqual({
      status: 'ahead',
      commits: [V2],
      truncada: false,
    })
    expect(ok.chamadas.at(-1)!.url.searchParams.get('per_page')).toBe('100')

    const falhas: [number, string][] = [
      [404, 'commit-desconhecido'],
      [401, 'autenticacao'],
    ]
    for (const [status, categoria] of falhas) {
      const { fonte } = criar({ [TOKEN_PATH]: tokenRota(), [caminho]: { status } })
      const erro = await fonte.compararCommits(repo, M, V2).catch((e: unknown) => e)
      expect(erro).toBeInstanceOf(ErroDeIntegracao)
      expect((erro as ErroDeIntegracao).categoria).toBe(categoria)
      expect((erro as Error).message).not.toContain(TOKEN)
    }
  })
})

describe('lerArquivo', () => {
  const ARQUIVO = 'GET /repos/kustertech-exemplo/automacao/contents/.seeds/issues.jsonl'
  const automacao: RefRepositorio = {
    githubId: BigInt(5005),
    instalacaoId: BigInt(900001),
    nomeCompleto: 'kustertech-exemplo/automacao',
  }
  function criarComTexto(status: number, texto: string, cabecalhos?: Record<string, string>) {
    const chamadas: Chamada[] = []
    const fetchFalso = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(entrada))
      const metodo = init?.method ?? 'GET'
      chamadas.push({
        url,
        metodo,
        cabecalhos: init?.headers as Record<string, string>,
      })
      if (`${metodo} ${url.pathname}` === TOKEN_PATH) {
        return json({ status: 201, corpo: { token: TOKEN, expires_at: '2026-10-26T16:00:00Z' } })
      }
      return new Response(texto, { status, headers: cabecalhos })
    }) as typeof fetch
    const fonte = criarFonteApp(
      { appId: '123456', chavePrivada: privateKey, apiUrl: API },
      fetchFalso,
      () => AGORA,
    )
    return { fonte, chamadas }
  }

  test('lerArquivo: GET /repos/kustertech-exemplo/automacao/contents/.seeds/issues.jsonl com Accept raw e token de instalação; 200 → texto', async () => {
    const texto = '{"id":"EXEM-a001"}\n{"id":"EXEM-a002"}\n'
    const { fonte, chamadas } = criarComTexto(200, texto)
    expect(await fonte.lerArquivo(automacao, '.seeds/issues.jsonl')).toBe(texto)
    const chamada = chamadas.at(-1)!
    expect(`${chamada.metodo} ${chamada.url.pathname}`).toBe(ARQUIVO)
    expect(chamada.url.searchParams.has('ref')).toBe(false)
    expect(chamada.cabecalhos.Accept).toBe('application/vnd.github.raw+json')
    expect(chamada.cabecalhos.Authorization).toBe(`Bearer ${TOKEN}`)
    expect(chamada.cabecalhos['X-GitHub-Api-Version']).toBe('2022-11-28')
  })

  test('lerArquivoBinario: GET contents com ?ref=<sha> e Accept raw → bytes; 404 → null; acima de 2 MB, caminho com ".." ou ref que não é sha → resposta-invalida', async () => {
    const SHA = 'a'.repeat(40)
    const { fonte, chamadas } = criarComTexto(200, '<svg/>')
    const bytes = await fonte.lerArquivoBinario(automacao, 'docs/anexos/fluxo.svg', SHA)
    expect(new TextDecoder().decode(bytes!)).toBe('<svg/>')
    const chamada = chamadas.at(-1)!
    expect(chamada.url.pathname).toBe(
      '/repos/kustertech-exemplo/automacao/contents/docs/anexos/fluxo.svg',
    )
    expect(chamada.url.searchParams.get('ref')).toBe(SHA)
    expect(chamada.cabecalhos.Accept).toBe('application/vnd.github.raw+json')
    expect(chamada.cabecalhos.Authorization).toBe(`Bearer ${TOKEN}`)

    expect(
      await criarComTexto(404, '{}').fonte.lerArquivoBinario(automacao, 'a.png', SHA),
    ).toBeNull()

    const invalida = async (f: Promise<unknown>) =>
      ((await f.catch((e: unknown) => e)) as ErroDeIntegracao).categoria
    expect(
      await invalida(
        criarComTexto(200, 'x', { 'content-length': '2000001' }).fonte.lerArquivoBinario(
          automacao,
          'a.png',
          SHA,
        ),
      ),
    ).toBe('resposta-invalida')
    expect(
      await invalida(
        criarComTexto(200, 'x'.repeat(2_000_001)).fonte.lerArquivoBinario(automacao, 'a.png', SHA),
      ),
    ).toBe('resposta-invalida')
    for (const [caminho, ref] of [
      ['../a.png', SHA],
      ['a.png', 'main'],
      ['a.png', SHA + '&x=1'],
    ] as const) {
      const c = criarComTexto(200, 'ok')
      expect(await invalida(c.fonte.lerArquivoBinario(automacao, caminho, ref))).toBe(
        'resposta-invalida',
      )
      expect(c.chamadas).toHaveLength(0)
    }
  })

  test('lerArquivo: 404 → null; content-length 2_000_001 → resposta-invalida; caminho com ".." lança sem chamar fetch; mensagem sem o conteúdo', async () => {
    expect(
      await criarComTexto(404, '{"message":"Not Found"}').fonte.lerArquivo(
        automacao,
        '.seeds/issues.jsonl',
      ),
    ).toBeNull()

    const grande = criarComTexto(200, 'x', { 'content-length': '2000001' })
    const e1 = await grande.fonte
      .lerArquivo(automacao, '.seeds/issues.jsonl')
      .catch((e: unknown) => e)
    expect(e1).toBeInstanceOf(ErroDeIntegracao)
    expect((e1 as ErroDeIntegracao).categoria).toBe('resposta-invalida')

    const enorme = criarComTexto(200, 'x'.repeat(2_000_001))
    const e2 = await enorme.fonte
      .lerArquivo(automacao, '.seeds/issues.jsonl')
      .catch((e: unknown) => e)
    expect((e2 as ErroDeIntegracao).categoria).toBe('resposta-invalida')
    expect((e2 as Error).message).not.toContain('xxxx')

    for (const caminho of ['../segredo', '.seeds/../x', 'a b', '', 'a?b=1', '/'.repeat(201)]) {
      const { fonte, chamadas } = criarComTexto(200, 'ok')
      const e = await fonte.lerArquivo(automacao, caminho).catch((x: unknown) => x)
      expect(e).toBeInstanceOf(ErroDeIntegracao)
      expect((e as ErroDeIntegracao).categoria).toBe('resposta-invalida')
      expect(chamadas).toHaveLength(0)
    }

    const falha = criarComTexto(401, `corpo secreto ${TOKEN}`)
    const e3 = await falha.fonte
      .lerArquivo(automacao, '.seeds/issues.jsonl')
      .catch((x: unknown) => x)
    expect((e3 as ErroDeIntegracao).categoria).toBe('autenticacao')
    expect((e3 as Error).message).not.toContain(TOKEN)
    expect((e3 as Error).message).not.toContain('corpo secreto')
  })
})

describe('escrita de issues', () => {
  const ISSUE_4 = 'PATCH /repos/kustertech-exemplo/portal/issues/4'
  const ISSUES_POST = 'POST /repos/kustertech-exemplo/portal/issues'
  const TITULO = 'Correção: Item 2 de portal'
  const CORPO_ENVIADO = 'Correção da issue #2 solicitada na homologação. Segredo-do-corpo'

  test('reabrirIssue: PATCH /repos/kustertech-exemplo/portal/issues/4 com {"state":"open"}, Content-Type json e token da instalação; devolve estado ABERTA e fechadaEm null', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      [ISSUE_4]: { corpo: issueReaberta },
    })
    const issue = await fonte.reabrirIssue(repo, 4)
    const patch = chamadas.find((c) => c.metodo === 'PATCH')!
    expect(patch.url.pathname).toBe('/repos/kustertech-exemplo/portal/issues/4')
    expect(patch.cabecalhos['Content-Type']).toBe('application/json')
    expect(patch.cabecalhos.Authorization).toBe(`Bearer ${TOKEN}`)
    expect(patch.corpo).toBe('{"state":"open"}')
    expect(JSON.parse(patch.corpo!)).toEqual({ state: 'open' })
    expect(issue).toMatchObject({ numero: 4, estado: 'ABERTA', fechadaEm: null })
  })

  test('criarIssue: POST /repos/kustertech-exemplo/portal/issues com {"title":"Correção: Item 2 de portal","body":"…"}; devolve { numero: 41, githubId: BigInt(7000041), urlHtml: "https://github.com/kustertech-exemplo/portal/issues/41" }', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      [ISSUES_POST]: { status: 201, corpo: issueCriada },
    })
    const criada = await fonte.criarIssue(repo, { titulo: TITULO, corpo: CORPO_ENVIADO })
    expect(criada).toEqual({
      numero: 41,
      githubId: BigInt(7000041),
      urlHtml: 'https://github.com/kustertech-exemplo/portal/issues/41',
    })
    const post = chamadas.find((c) => c.url.pathname.endsWith('/portal/issues'))!
    expect(post.cabecalhos['Content-Type']).toBe('application/json')
    expect(JSON.parse(post.corpo!)).toEqual({ title: TITULO, body: CORPO_ENVIADO })
  })

  test('criarIssue: resposta sem number, id ou html_url → resposta-invalida', async () => {
    const { fonte } = criar({
      [TOKEN_PATH]: tokenRota(),
      [ISSUES_POST]: { status: 201, corpo: { id: 1, number: 2 } },
    })
    await expect(fonte.criarIssue(repo, { titulo: TITULO, corpo: 'x' })).rejects.toMatchObject({
      categoria: 'resposta-invalida',
    })
  })

  test('escrita: 401 → autenticacao; 404 e 410 → sem-acesso; 422 → resposta-invalida; 502 e fetch rejeitado → rede', async () => {
    const casos: [number | 'fetch', string][] = [
      [401, 'autenticacao'],
      [404, 'sem-acesso'],
      [410, 'sem-acesso'],
      [422, 'resposta-invalida'],
      [502, 'rede'],
      ['fetch', 'rede'],
    ]
    for (const [status, categoria] of casos) {
      const rotas: Record<string, Rota> =
        status === 'fetch'
          ? { [TOKEN_PATH]: tokenRota() }
          : { [TOKEN_PATH]: tokenRota(), [ISSUES_POST]: { status }, [ISSUE_4]: { status } }
      const { fonte } = status === 'fetch' ? criarComFetchQueFalha() : criar(rotas)
      const criar1 = await fonte
        .criarIssue(repo, { titulo: TITULO, corpo: 'x' })
        .catch((e: unknown) => e)
      const reabrir = await fonte.reabrirIssue(repo, 4).catch((e: unknown) => e)
      for (const erro of [criar1, reabrir]) {
        expect(erro).toBeInstanceOf(ErroDeIntegracao)
        expect((erro as ErroDeIntegracao).categoria).toBe(categoria)
      }
    }
  })

  test('nenhuma mensagem de erro de escrita contém o token, o JWT, o título ou o corpo enviados', async () => {
    const CORPO_RESPOSTA = 'mensagem-secreta-da-resposta'
    const erros: Error[] = []
    for (const status of [401, 404, 422, 502]) {
      const { fonte } = criar({
        [TOKEN_PATH]: tokenRota(),
        [ISSUES_POST]: { status, corpo: { message: CORPO_RESPOSTA, token: TOKEN } },
      })
      erros.push(
        (await fonte
          .criarIssue(repo, { titulo: TITULO, corpo: CORPO_ENVIADO })
          .catch((e: unknown) => e)) as Error,
      )
    }
    erros.push(
      (await criarComFetchQueFalha()
        .fonte.criarIssue(repo, { titulo: TITULO, corpo: CORPO_ENVIADO })
        .catch((e: unknown) => e)) as Error,
    )
    for (const e of erros) {
      expect(e).toBeInstanceOf(ErroDeIntegracao)
      const texto = `${e.message} ${e.stack ?? ''} ${JSON.stringify(e)}`
      for (const proibido of [TOKEN, TITULO, CORPO_ENVIADO, CORPO_RESPOSTA, 'PRIVATE KEY']) {
        expect(texto).not.toContain(proibido)
      }
      expect(texto).not.toMatch(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)
      expect((e as Error & { cause?: unknown }).cause).toBeUndefined()
    }
  })
})

describe('publicação: cabeça, disparo, execuções e log', () => {
  const R = '/repos/kustertech-exemplo/portal'
  const SHA = 'ca00000000000000000000000000000000000004'
  const corpoRun = (id: number, extra: Record<string, unknown> = {}) => ({
    id,
    status: 'completed',
    conclusion: 'success',
    html_url: `https://github.com/kustertech-exemplo/portal/actions/runs/${id}`,
    display_title: `publicar ${SHA}`,
    created_at: '2026-10-26T14:50:00Z',
    updated_at: '2026-10-26T14:55:00Z',
    ...extra,
  })

  test('lerCabecaDoBranchPadrao: GET /repos/o/r → default_branch, depois GET /repos/o/r/commits/main → sha', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`GET ${R}`]: { corpo: { default_branch: 'main' } },
      [`GET ${R}/commits/main`]: { corpo: { sha: SHA } },
    })
    expect(await fonte.lerCabecaDoBranchPadrao(repo)).toEqual({ branch: 'main', sha: SHA })
    expect(chamadas.slice(1).map((c) => `${c.metodo} ${c.url.pathname}`)).toEqual([
      `GET ${R}`,
      `GET ${R}/commits/main`,
    ])
  })

  test('dispararWorkflow: POST …/workflows/deploy.yml/dispatches com { ref: "main", inputs: { commit } }; 204 sem corpo resolve', async () => {
    const chamadas: Chamada[] = []
    // 204 não pode ter corpo: o json() do helper envia "{}", então usa Response direto.
    const fetch204 = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(entrada))
      chamadas.push({
        url,
        metodo: init?.method ?? 'GET',
        cabecalhos: init?.headers as Record<string, string>,
        corpo: typeof init?.body === 'string' ? init.body : undefined,
      })
      if (url.pathname === '/app/installations/900001/access_tokens') {
        return json({ status: 201, corpo: { token: TOKEN, expires_at: '2026-10-26T16:00:00Z' } })
      }
      return new Response(null, { status: 204 })
    }) as typeof fetch
    const f = criarFonteApp(
      { appId: '123456', chavePrivada: privateKey, apiUrl: API },
      fetch204,
      () => AGORA,
    )
    await expect(
      f.dispararWorkflow(repo, 'deploy.yml', 'main', { commit: SHA }),
    ).resolves.toBeUndefined()
    const c = chamadas.at(-1)!
    expect(`${c.metodo} ${c.url.pathname}`).toBe(
      `POST ${R}/actions/workflows/deploy.yml/dispatches`,
    )
    expect(JSON.parse(c.corpo!)).toEqual({ ref: 'main', inputs: { commit: SHA } })
    expect(c.cabecalhos.Authorization).toBe(`Bearer ${TOKEN}`)
  })

  test('dispararWorkflow: 422 → resposta-invalida; 404 → sem-acesso', async () => {
    for (const [status, categoria] of [
      [422, 'resposta-invalida'],
      [404, 'sem-acesso'],
    ] as const) {
      const { fonte } = criar({
        [TOKEN_PATH]: tokenRota(),
        [`POST ${R}/actions/workflows/deploy.yml/dispatches`]: { status, corpo: { message: 'x' } },
      })
      const erro = await fonte
        .dispararWorkflow(repo, 'deploy.yml', 'main', { commit: SHA })
        .catch((e: unknown) => e)
      expect(erro).toBeInstanceOf(ErroDeIntegracao)
      expect((erro as ErroDeIntegracao).categoria).toBe(categoria)
    }
  })

  test('listarExecucoesDoWorkflow: GET …/workflows/deploy.yml/runs?event=workflow_dispatch&created=>=<ISO>&per_page=100 mapeia id, status, conclusion, html_url, display_title', async () => {
    const desde = new Date('2026-10-26T14:00:00.000Z')
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`GET ${R}/actions/workflows/deploy.yml/runs`]: {
        corpo: {
          workflow_runs: [corpoRun(77), corpoRun(76, { conclusion: null, status: 'queued' })],
        },
      },
    })
    const r = await fonte.listarExecucoesDoWorkflow(repo, 'deploy.yml', desde)
    expect(r.map((e) => e.id)).toEqual([BigInt(77), BigInt(76)])
    expect(r[0]).toEqual({
      id: BigInt(77),
      status: 'completed',
      conclusao: 'success',
      urlHtml: 'https://github.com/kustertech-exemplo/portal/actions/runs/77',
      titulo: `publicar ${SHA}`,
      criadaEm: new Date('2026-10-26T14:50:00Z'),
      atualizadaEm: new Date('2026-10-26T14:55:00Z'),
    })
    expect(r[1]!.conclusao).toBeNull()
    const q = chamadas.at(-1)!.url.searchParams
    expect(q.get('event')).toBe('workflow_dispatch')
    expect(q.get('created')).toBe(`>=${desde.toISOString()}`)
    expect(q.get('per_page')).toBe('100')
  })

  test('lerExecucao: 200 mapeia; 404 → null', async () => {
    const ok = criar({
      [TOKEN_PATH]: tokenRota(),
      [`GET ${R}/actions/runs/77`]: { corpo: corpoRun(77) },
    })
    expect((await ok.fonte.lerExecucao(repo, BigInt(77)))?.id).toBe(BigInt(77))
    const ausente = criar({ [TOKEN_PATH]: tokenRota() })
    expect(await ausente.fonte.lerExecucao(repo, BigInt(78))).toBeNull()
  })

  test('lerFimDoLog: …/runs/<id>/jobs, primeiro job failure, …/jobs/<id>/logs como texto, últimos 4000 caracteres', async () => {
    const log = 'x'.repeat(5000) + 'Error: build falhou'
    const chamadas: Chamada[] = []
    const fetchLog = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(entrada))
      chamadas.push({
        url,
        metodo: init?.method ?? 'GET',
        cabecalhos: init?.headers as Record<string, string>,
      })
      if (url.pathname === '/app/installations/900001/access_tokens') {
        return json({ status: 201, corpo: { token: TOKEN, expires_at: '2026-10-26T16:00:00Z' } })
      }
      if (url.pathname.endsWith('/runs/77/jobs')) {
        return json({
          corpo: {
            jobs: [
              { id: 1, conclusion: 'success' },
              { id: 2, conclusion: 'failure' },
            ],
          },
        })
      }
      if (url.pathname.endsWith('/jobs/2/logs')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://blob.exemplo.test/log.txt' },
        })
      }
      if (url.host === 'blob.exemplo.test') {
        return new Response(log, { status: 200 })
      }
      return json({ status: 404 })
    }) as typeof fetch
    const f = criarFonteApp(
      { appId: '123456', chavePrivada: privateKey, apiUrl: API },
      fetchLog,
      () => AGORA,
    )
    const fim = await f.lerFimDoLog(repo, BigInt(77), 4000)
    expect(fim).toHaveLength(4000)
    expect(fim.endsWith('Error: build falhou')).toBe(true)
    const segundo = chamadas.at(-1)!
    expect(segundo.url.host).toBe('blob.exemplo.test')
    expect(segundo.cabecalhos?.Authorization).toBeUndefined()
    const primeiro = chamadas.at(-2)!
    expect(primeiro.cabecalhos.Authorization).toBe(`Bearer ${TOKEN}`)
  })

  test('lerFimDoLog: sem job falho → ""', async () => {
    const { fonte } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`GET ${R}/actions/runs/77/jobs`]: { corpo: { jobs: [{ id: 1, conclusion: 'success' }] } },
    })
    expect(await fonte.lerFimDoLog(repo, BigInt(77), 4000)).toBe('')
  })
})

describe('fila das sessões (F2b): rótulo, comentário e selo', () => {
  const R = '/repos/kustertech-exemplo/portal'
  const HEAD = 'f1a'.padEnd(40, '0')
  const pull = (numero: number, extra: Record<string, unknown> = {}) => ({
    number: numero,
    title: `PR ${numero}`,
    body: 'O que a sessão fez.',
    state: 'open',
    html_url: `https://github.com/kustertech-exemplo/portal/pull/${numero}`,
    head: { sha: HEAD, ref: 'feat/sessao', repo: { full_name: 'kustertech-exemplo/portal' } },
    base: { ref: 'main', repo: { full_name: 'kustertech-exemplo/portal' } },
    ...extra,
  })

  test('listarPrsComRotulo: issues abertas com o rótulo, só os PRs, com head, branch e base', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`GET ${R}/issues`]: {
        corpo: [
          { number: 7, pull_request: { url: 'x' } },
          { number: 8 }, // issue comum com o rótulo: fica de fora
          { number: 9, pull_request: { url: 'y' } },
        ],
      },
      [`GET ${R}/pulls/7`]: { corpo: pull(7) },
      [`GET ${R}/pulls/9`]: {
        corpo: pull(9, {
          body: null,
          draft: true,
          head: { sha: HEAD, ref: 'feat/fork', repo: { full_name: 'outro/portal' } },
        }),
      },
    })
    expect(await fonte.listarPrsComRotulo(repo, 'fila')).toEqual([
      {
        numero: 7,
        titulo: 'PR 7',
        corpo: 'O que a sessão fez.',
        head: HEAD,
        branch: 'feat/sessao',
        base: 'main',
        urlHtml: 'https://github.com/kustertech-exemplo/portal/pull/7',
        doProprioRepositorio: true,
        rascunho: false,
      },
      {
        numero: 9,
        titulo: 'PR 9',
        corpo: '',
        head: HEAD,
        branch: 'feat/fork',
        base: 'main',
        urlHtml: 'https://github.com/kustertech-exemplo/portal/pull/9',
        doProprioRepositorio: false,
        rascunho: true,
      },
    ])
    const lista = chamadas.find((c) => c.url.pathname === `${R}/issues`)!
    expect(lista.url.searchParams.get('labels')).toBe('fila')
    expect(lista.url.searchParams.get('state')).toBe('open')
  })

  test('removerRotulo: DELETE do rótulo; 404 (já sem o rótulo) não é erro', async () => {
    for (const status of [200, 404]) {
      const { fonte, chamadas } = criar({
        [TOKEN_PATH]: tokenRota(),
        [`DELETE ${R}/issues/7/labels/fila`]: { status, corpo: [] },
      })
      await fonte.removerRotulo(repo, 7, 'fila')
      expect(chamadas.some((c) => c.metodo === 'DELETE')).toBe(true)
    }
  })

  test('gravarStatus: POST statuses no sha com state, context e description', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`POST ${R}/statuses/${HEAD}`]: { status: 201, corpo: { id: 1 } },
    })
    await fonte.gravarStatus(repo, HEAD, 'success', 'fabrica/fila', 'Mergeado pela fila da Fábrica')
    const post = chamadas.find((c) => c.metodo === 'POST' && c.url.pathname.includes('statuses'))!
    expect(JSON.parse(post.corpo!)).toEqual({
      state: 'success',
      context: 'fabrica/fila',
      description: 'Mergeado pela fila da Fábrica',
    })
  })

  test('comentarNoPr: POST comments com o corpo, sem fechar', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`POST ${R}/issues/7/comments`]: { status: 201, corpo: { id: 1 } },
    })
    await fonte.comentarNoPr(repo, 7, 'Entrou na fila.')
    const post = chamadas.find((c) => c.metodo === 'POST' && c.url.pathname.endsWith('comments'))!
    expect(JSON.parse(post.corpo!)).toEqual({ body: 'Entrou na fila.' })
    expect(chamadas.some((c) => c.metodo === 'PATCH')).toBe(false)
  })
})

describe('Decidir: issue, PR, status e merge', () => {
  const R = '/repos/kustertech-exemplo/portal'
  const HEAD = 'a41c9e2'.padEnd(40, '0')
  const pull = (extra: Record<string, unknown> = {}) => ({
    state: 'open',
    merged: false,
    html_url: 'https://github.com/kustertech-exemplo/portal/pull/412',
    changed_files: 3,
    head: { sha: HEAD, repo: { full_name: 'fork-exemplo/portal' } },
    base: { ref: 'main', repo: { full_name: 'kustertech-exemplo/portal' } },
    ...extra,
  })

  test('comentarEFecharIssue: POST comments com o corpo e PATCH state closed; com jaComentado só o PATCH', async () => {
    const rotas = {
      [TOKEN_PATH]: tokenRota(),
      [`POST ${R}/issues/41/comments`]: { status: 201, corpo: { id: 1 } },
      [`PATCH ${R}/issues/41`]: { corpo: {} },
    }
    const a = criar(rotas)
    expect(await a.fonte.comentarEFecharIssue(repo, 41, 'Feito.', { jaComentado: false })).toEqual({
      comentado: true,
      fechada: true,
    })
    const post = a.chamadas.find((c) => c.metodo === 'POST' && c.url.pathname.endsWith('comments'))!
    expect(JSON.parse(post.corpo!)).toEqual({ body: 'Feito.' })
    const patch = a.chamadas.find((c) => c.metodo === 'PATCH')!
    expect(JSON.parse(patch.corpo!)).toEqual({ state: 'closed', state_reason: 'completed' })
    const b = criar(rotas)
    await b.fonte.comentarEFecharIssue(repo, 41, 'Feito.', { jaComentado: true })
    expect(b.chamadas.some((c) => c.url.pathname.endsWith('comments'))).toBe(false)
    expect(b.chamadas.some((c) => c.metodo === 'PATCH')).toBe(true)
  })

  test('comentarEFecharIssue: PATCH 500 depois do comentário → ErroDeIntegracao rede com progresso.comentado true', async () => {
    const { fonte } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`POST ${R}/issues/41/comments`]: { status: 201, corpo: { id: 1 } },
      [`PATCH ${R}/issues/41`]: { status: 500 },
    })
    const erro = await fonte
      .comentarEFecharIssue(repo, 41, 'Feito.', { jaComentado: false })
      .catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(ErroDeIntegracao)
    expect(erro).toMatchObject({ categoria: 'rede', progresso: { comentado: true } })
  })

  test('mergearPullRequest manda PUT com sha e merge_method merge; 200 mergeado; 409 head_mudou; 405 e 422 nao_mergeavel', async () => {
    const chave = `PUT ${R}/pulls/412/merge`
    const casos: [number, unknown][] = [
      [200, { resultado: 'mergeado' }],
      [409, { resultado: 'recusado', motivo: 'head_mudou' }],
      [405, { resultado: 'recusado', motivo: 'nao_mergeavel' }],
      [422, { resultado: 'recusado', motivo: 'nao_mergeavel' }],
    ]
    for (const [status, esperado] of casos) {
      const { fonte, chamadas } = criar({ [TOKEN_PATH]: tokenRota(), [chave]: { status } })
      expect(await fonte.mergearPullRequest(repo, 412, HEAD)).toEqual(esperado)
      const put = chamadas.find((c) => c.metodo === 'PUT')!
      expect(JSON.parse(put.corpo!)).toEqual({ sha: HEAD, merge_method: 'merge' })
    }
  })

  test('D17 atualiza pelo SHA esperado e solicita merge nativo sem bypass', async () => {
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`PUT ${R}/pulls/412/update-branch`]: { status: 202 },
      [`PUT ${R}/pulls/412/merge-async`]: { status: 202 },
    })
    expect(await fonte.atualizarBranchDoPr!(repo, 412, HEAD)).toBe(true)
    await fonte.solicitarMergeDaFila!(repo, 412, HEAD)
    const puts = chamadas.filter((c) => c.metodo === 'PUT').map((c) => JSON.parse(c.corpo!))
    expect(puts).toEqual([
      { expected_head_sha: HEAD },
      { sha: HEAD, merge_method: 'merge', merge_action: 'direct_merge', bypass_rules: false },
    ])
  })

  test('D17 exige aprovação atual e CI independente com política estrita na branch', async () => {
    const rules = [
      {
        type: 'pull_request',
        parameters: { required_approving_review_count: 1, dismiss_stale_reviews_on_push: true },
      },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [{ context: 'Qualidade' }],
        },
      },
    ]
    const key = `GET ${R}/rules/branches/main`
    const { fonte } = criar({ [TOKEN_PATH]: tokenRota(), [key]: { corpo: rules } })
    expect(await fonte.lerProtecaoDaFila!(repo, 'main')).toBe(true)
    const { fonte: incompleta } = criar({
      [TOKEN_PATH]: tokenRota(),
      [key]: {
        corpo: [
          rules[0],
          {
            ...rules[1],
            parameters: {
              ...rules[1]?.parameters,
              required_status_checks: [{ context: 'fabrica/fila' }],
            },
          },
        ],
      },
    })
    expect(await incompleta.lerProtecaoDaFila!(repo, 'main')).toBe(false)
  })

  test('403 "Resource not accessible by integration" no PUT ou no POST → categoria sem-permissao com a mensagem da GitHub App', async () => {
    const negado = { status: 403, corpo: { message: 'Resource not accessible by integration' } }
    const { fonte } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`PUT ${R}/pulls/412/merge`]: negado,
      [`POST ${R}/issues/41/comments`]: negado,
    })
    const a = await fonte.mergearPullRequest(repo, 412, HEAD).catch((e: unknown) => e)
    const b = await fonte
      .comentarEFecharIssue(repo, 41, 'x', { jaComentado: false })
      .catch((e: unknown) => e)
    for (const e of [a, b]) {
      expect(e).toMatchObject({ categoria: 'sem-permissao' })
      expect((e as Error).message).toContain('Issues, Contents e Pull requests')
    }
  })

  test('403 sem o texto da App continua sem-acesso', async () => {
    const { fonte } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`PUT ${R}/pulls/412/merge`]: { status: 403, corpo: { message: 'Forbidden' } },
    })
    await expect(fonte.mergearPullRequest(repo, 412, HEAD)).rejects.toMatchObject({
      categoria: 'sem-acesso',
    })
  })

  test('lerPullRequestParaMerge junta filename e previous_filename de duas páginas e confere changed_files', async () => {
    const pagina1 = Array.from({ length: 100 }, (_, i) => ({ filename: `src/a${i}.ts` }))
    const { fonte, chamadas } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`GET ${R}/pulls/412`]: { corpo: pull({ changed_files: 102 }) },
      [`GET ${R}/pulls/412/files`]: (c) =>
        c.url.searchParams.get('page') === '2'
          ? {
              corpo: [
                { filename: 'src/novo.ts', previous_filename: 'src/antigo.ts' },
                { filename: 'src/b.ts' },
              ],
            }
          : {
              corpo: pagina1,
              cabecalhos: { link: `<${API}${R}/pulls/412/files?per_page=100&page=2>; rel="next"` },
            },
    })
    const r = await fonte.lerPullRequestParaMerge(repo, 412)
    expect(r).toMatchObject({
      repositorio: 'kustertech-exemplo/portal',
      estado: 'ABERTO',
      head: HEAD,
      base: 'main',
    })
    expect(r!.arquivos).toHaveLength(103)
    expect(r!.arquivos).toContain('src/antigo.ts')
    expect(r!.arquivos).toContain('src/novo.ts')
    expect(chamadas.filter((c) => c.url.pathname.endsWith('/files'))).toHaveLength(2)
  })

  test('lerPullRequestParaMerge: lista menor que changed_files (truncada) → resposta-invalida; 404 → null', async () => {
    const { fonte } = criar({
      [TOKEN_PATH]: tokenRota(),
      [`GET ${R}/pulls/412`]: { corpo: pull({ changed_files: 3 }) },
      [`GET ${R}/pulls/412/files`]: { corpo: [{ filename: 'a' }, { filename: 'b' }] },
    })
    await expect(fonte.lerPullRequestParaMerge(repo, 412)).rejects.toMatchObject({
      categoria: 'resposta-invalida',
    })
    const { fonte: f2 } = criar({ [TOKEN_PATH]: tokenRota() })
    expect(await f2.lerPullRequestParaMerge(repo, 412)).toBeNull()
  })

  test('lerStatusCombinado: total_count 0 → null; state failure → "failure"', async () => {
    const caminho = `GET ${R}/commits/${HEAD}/status`
    const a = criar({
      [TOKEN_PATH]: tokenRota(),
      [caminho]: { corpo: { state: 'pending', total_count: 0 } },
    })
    expect(await a.fonte.lerStatusCombinado(repo, HEAD)).toBeNull()
    const b = criar({
      [TOKEN_PATH]: tokenRota(),
      [caminho]: { corpo: { state: 'failure', total_count: 2 } },
    })
    expect(await b.fonte.lerStatusCombinado(repo, HEAD)).toBe('failure')
  })

  test('lerIssue: 404 → null', async () => {
    const { fonte } = criar({ [TOKEN_PATH]: tokenRota() })
    expect(await fonte.lerIssue(repo, 41)).toBeNull()
  })
})
