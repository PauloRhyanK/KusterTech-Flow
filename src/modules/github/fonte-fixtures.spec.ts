import { describe, expect, test } from 'vitest'
import { criarFonteFixtures } from './fonte-fixtures'
import { resumirChecks } from './model'
import { procurarExecucaoDoCommit } from '../fila-de-publicacao/model'

describe('fonte de fixtures', () => {
  const fonte = criarFonteFixtures()

  test('seis repositórios; issues do portal sem PRs; desde no futuro devolve []', async () => {
    const repos = await fonte.listarRepositorios()
    expect(repos.map((r) => r.nomeCompleto)).toEqual([
      'kustertech-exemplo/portal',
      'kustertech-exemplo/api',
      'kustertech-exemplo/site',
      'kustertech-exemplo/app-mobile',
      'kustertech-exemplo/automacao',
      'kustertech-exemplo/automacao-mobile',
    ])
    expect(new Set(repos.map((r) => r.githubId)).size).toBe(6)
    const portal = repos[0]!
    const issues = await fonte.listarIssuesAtualizadas(portal, null)
    expect(issues).toHaveLength(4)
    expect(issues.filter((i) => i.estado === 'ABERTA')).toHaveLength(3)
    expect(await fonte.listarIssuesAtualizadas(portal, new Date('2030-01-01T00:00:00Z'))).toEqual(
      [],
    )
  })

  test('githubId de issues e PRs é único entre repositórios; PRs e checks coerentes', async () => {
    const repos = (await fonte.listarRepositorios()).slice(0, 4)
    const ids = new Set<bigint>()
    for (const repo of repos) {
      for (const i of await fonte.listarIssuesAtualizadas(repo, null)) ids.add(i.githubId)
      const prs = await fonte.listarPullRequestsAtualizados(repo, null)
      for (const p of prs) ids.add(p.githubId)
      expect(prs.map((p) => p.estado).sort()).toEqual(['ABERTO', 'MERGEADO'])
      const resumos = await Promise.all(
        prs.map(async (p) => resumirChecks(await fonte.listarChecks(repo, p.shaHead))),
      )
      expect(resumos.sort()).toEqual(['FALHA', 'SUCESSO'])
      expect(prs.find((p) => p.estado === 'MERGEADO')?.issuesReferenciadas).toEqual([2])
    }
    expect(ids.size).toBe(4 * (4 + 2))
  })

  test('automacao: lerArquivo(".seeds/issues.jsonl") tem 6 linhas não vazias e plans.jsonl 1; portal → null; repositório desconhecido → sem-acesso', async () => {
    const repos = await fonte.listarRepositorios()
    const linhas = (t: string | null) => (t ?? '').split('\n').filter((l) => l.trim() !== '')
    for (const nome of ['automacao', 'automacao-mobile']) {
      const repo = repos.find((r) => r.nomeCompleto === `kustertech-exemplo/${nome}`)!
      expect(linhas(await fonte.lerArquivo(repo, '.seeds/issues.jsonl'))).toHaveLength(6)
      expect(linhas(await fonte.lerArquivo(repo, '.seeds/plans.jsonl'))).toHaveLength(1)
      expect(await fonte.lerArquivo(repo, '.seeds/inexistente.jsonl')).toBeNull()
    }
    expect(await fonte.lerArquivo(repos[0]!, '.seeds/issues.jsonl')).toBeNull()
    await expect(
      fonte.lerArquivo(
        { githubId: BigInt(1), instalacaoId: BigInt(1), nomeCompleto: 'outro/desconhecido' },
        '.seeds/issues.jsonl',
      ),
    ).rejects.toMatchObject({ categoria: 'sem-acesso' })
  })

  test('automacao e automacao-mobile: 2 issues (1 aberta) e 3 PRs cada; PR #3 autor warren-forge-exemplo[bot] e issuesReferenciadas [1]; checks #3 FALHA, #4 SUCESSO, #5 SEM_CHECKS; githubIds únicos nos 6 repositórios (24 + 10 = 34)', async () => {
    const repos = await fonte.listarRepositorios()
    const ids = new Set<bigint>()
    let total = 0
    for (const repo of repos) {
      const issues = await fonte.listarIssuesAtualizadas(repo, null)
      const prs = await fonte.listarPullRequestsAtualizados(repo, null)
      for (const i of issues) ids.add(i.githubId)
      for (const p of prs) ids.add(p.githubId)
      total += issues.length + prs.length
    }
    expect(ids.size).toBe(34)
    expect(total).toBe(34)

    for (const [nome, prefixo, runs] of [
      ['automacao', '5', ['run_exemplo0001', 'run_exemplo0002', 'run_exemplo0009']],
      ['automacao-mobile', '6', ['run_exemplo1001', 'run_exemplo1002', 'run_exemplo1009']],
    ] as const) {
      const repo = repos.find((r) => r.nomeCompleto === `kustertech-exemplo/${nome}`)!
      const issues = await fonte.listarIssuesAtualizadas(repo, null)
      expect(issues).toHaveLength(2)
      expect(issues.filter((i) => i.estado === 'ABERTA')).toHaveLength(1)
      const prs = (await fonte.listarPullRequestsAtualizados(repo, null)).sort(
        (a, b) => a.numero - b.numero,
      )
      expect(prs.map((p) => p.numero)).toEqual([3, 4, 5])
      expect(prs.map((p) => p.branch)).toEqual(runs.map((r) => `warren/${r}`))
      expect(prs[0]).toMatchObject({
        autor: 'warren-forge-exemplo[bot]',
        issuesReferenciadas: [issues.find((i) => i.estado === 'ABERTA')!.numero],
        estado: 'ABERTO',
        shaHead: prefixo + 'a'.repeat(39),
      })
      expect(prs[0]!.corpo).toContain('## Prompt')
      expect(prs[1]).toMatchObject({ estado: 'MERGEADO', shaHead: prefixo + 'b'.repeat(39) })
      expect(prs[2]).toMatchObject({ autor: 'exemplo-bia', estado: 'ABERTO' })
      const resumos = await Promise.all(
        prs.map(async (p) => resumirChecks(await fonte.listarChecks(repo, p.shaHead))),
      )
      expect(resumos).toEqual(['FALHA', 'SUCESSO', 'SEM_CHECKS'])
      expect(prs.every((p) => p.criadoEm instanceof Date)).toBe(true)
    }
  })

  test('automacao e automacao-mobile: listarDeployments → [] e compararCommits → commit-desconhecido', async () => {
    const repos = await fonte.listarRepositorios()
    for (const repo of repos.slice(4)) {
      expect(await fonte.listarDeployments(repo, null)).toEqual([])
      await expect(
        fonte.compararCommits(repo, '5'.repeat(40), '6'.repeat(40)),
      ).rejects.toMatchObject({ categoria: 'commit-desconhecido' })
    }
  })

  test('sha desconhecido → sem checks', async () => {
    const [repo] = await fonte.listarRepositorios()
    expect(await fonte.listarChecks(repo!, 'f'.repeat(40))).toEqual([])
  })

  test('listarDeployments: 7 por repositório; desde 2026-10-16T11:00:00Z → 4; compararCommits(portal, M, V1/V2/V3) → behind/ahead/diverged; par desconhecido → commit-desconhecido', async () => {
    const repos = (await fonte.listarRepositorios()).slice(0, 4)
    for (const repo of repos) {
      expect(await fonte.listarDeployments(repo, null)).toHaveLength(7)
      expect(await fonte.listarDeployments(repo, new Date('2026-10-16T11:00:00Z'))).toHaveLength(4)
    }
    const portal = repos[0]!
    const M = '1' + 'c'.repeat(39)
    const [V1, V2, V3] = ['d', 'e', 'f'].map((c) => '1' + c.repeat(39)) as [string, string, string]
    expect((await fonte.compararCommits(portal, M, V1)).status).toBe('behind')
    expect(await fonte.compararCommits(portal, M, V2)).toEqual({
      status: 'ahead',
      commits: [V2],
      truncada: false,
    })
    expect((await fonte.compararCommits(portal, M, V3)).status).toBe('diverged')
    await expect(fonte.compararCommits(portal, M, '9'.repeat(40))).rejects.toMatchObject({
      categoria: 'commit-desconhecido',
    })
    expect(await fonte.compararCommits(portal, V2, V2)).toEqual({
      status: 'identical',
      commits: [],
      truncada: false,
    })
  })

  test('deployments: o status mais recente de cada um; k=3 tem success (não o in_progress)', async () => {
    const [portal] = await fonte.listarRepositorios()
    const itens = await fonte.listarDeployments(portal!, null)
    expect(itens.map((d) => d.status?.estado)).toEqual([
      'success',
      'failure',
      'success',
      'success',
      'success',
      'success',
      'success',
    ])
  })

  test('portal tem 916001 producao-publicacao B1 e 916002 qa-publicacao M1; compararCommits(portal, B1, M1) → ahead [M1] não truncada', async () => {
    const [portal] = await fonte.listarRepositorios()
    const B1 = '16b' + '0'.repeat(37)
    const M1 = '1' + 'c'.repeat(39)
    const itens = await fonte.listarDeployments(portal!, null)
    const novos = itens
      .filter((d) => d.githubId < BigInt(1_000_000))
      .sort((a, b) => Number(a.githubId - b.githubId))
    expect(
      novos.map((d) => [d.githubId, d.ambiente, d.sha, d.criadoEm.toISOString(), d.status?.estado]),
    ).toEqual([
      [BigInt(916001), 'producao-publicacao', B1, '2026-10-10T12:00:00.000Z', 'success'],
      [BigInt(916002), 'qa-publicacao', M1, '2026-10-16T12:00:00.000Z', 'success'],
    ])
    expect(novos.map((d) => d.status?.githubId)).toEqual([BigInt(915001), BigInt(915002)])
    expect(await fonte.compararCommits(portal!, B1, M1)).toEqual({
      status: 'ahead',
      commits: [M1],
      truncada: false,
    })
    expect((await fonte.compararCommits(portal!, M1, B1)).status).toBe('behind')
  })

  test('api (n=2) e app-mobile (n=4): 9n6001 producao-publicacao Bn e 9n6003 producao-publicacao Dn; Mn…Bn → behind; Mn…Dn → ahead [Dn]', async () => {
    const repos = await fonte.listarRepositorios()
    for (const [indice, n] of [
      [1, 2],
      [3, 4],
    ] as const) {
      const repo = repos[indice]!
      const M = String(n) + 'c'.repeat(39)
      const B = `${n}6b` + '0'.repeat(37)
      const D = `${n}6d` + '0'.repeat(37)
      const itens = (await fonte.listarDeployments(repo, null))
        .filter((d) => d.githubId < BigInt(1_000_000))
        .sort((a, b) => Number(a.githubId - b.githubId))
      expect(itens.map((d) => [d.githubId, d.ambiente, d.sha, d.criadoEm.toISOString()])).toEqual([
        [BigInt(`9${n}6001`), 'producao-publicacao', B, '2026-10-10T12:00:00.000Z'],
        [BigInt(`9${n}6003`), 'producao-publicacao', D, '2026-10-18T12:00:00.000Z'],
      ])
      expect((await fonte.compararCommits(repo, M, B)).status).toBe('behind')
      expect(await fonte.compararCommits(repo, M, D)).toEqual({
        status: 'ahead',
        commits: [D],
        truncada: false,
      })
    }
  })

  test('PR #5 dos quatro repositórios tem shaMerge n+"c"×39; PR #6 tem null', async () => {
    const repos = (await fonte.listarRepositorios()).slice(0, 4)
    for (const [i, repo] of repos.entries()) {
      const prs = await fonte.listarPullRequestsAtualizados(repo, null)
      expect(prs.find((p) => p.numero === 5)?.shaMerge).toBe(String(i + 1) + 'c'.repeat(39))
      expect(prs.find((p) => p.numero === 6)?.shaMerge).toBeNull()
    }
  })

  test('criarIssue em portal com relógio 2026-10-26T12:00:00Z → { numero: 316000, githubId: BigInt(5001316000), urlHtml: ".../portal/issues/316000" }; segunda chamada → 316001; escritas tem 2 itens; listarIssuesAtualizadas(portal, null) continua com 4', async () => {
    const f = criarFonteFixtures(() => new Date('2026-10-26T12:00:00Z'))
    const [portal] = await f.listarRepositorios()
    expect(await f.criarIssue(portal!, { titulo: 'Correção: x', corpo: 'y' })).toEqual({
      numero: 316000,
      githubId: BigInt(5001316000),
      urlHtml: 'https://github.com/kustertech-exemplo/portal/issues/316000',
    })
    expect((await f.criarIssue(portal!, { titulo: 'Correção: x', corpo: 'y' })).numero).toBe(316001)
    expect(f.escritas).toHaveLength(2)
    expect(f.escritas).toEqual([
      { tipo: 'criar', repositorio: 'kustertech-exemplo/portal', numero: 316000 },
      { tipo: 'criar', repositorio: 'kustertech-exemplo/portal', numero: 316001 },
    ])
    expect(await f.listarIssuesAtualizadas(portal!, null)).toHaveLength(4)
  })

  test('reabrirIssue(portal, 4) → ABERTA, fechadaEm null, atualizadaEm = relógio; reabrirIssue(portal, 99) → ErroDeIntegracao sem-acesso', async () => {
    const agora = new Date('2026-10-26T12:00:00Z')
    const f = criarFonteFixtures(() => agora)
    const [portal] = await f.listarRepositorios()
    const issue = await f.reabrirIssue(portal!, 4)
    expect(issue).toMatchObject({
      numero: 4,
      estado: 'ABERTA',
      fechadaEm: null,
      atualizadaEm: agora,
    })
    await expect(f.reabrirIssue(portal!, 99)).rejects.toMatchObject({ categoria: 'sem-acesso' })
    expect(f.escritas).toEqual([
      { tipo: 'reabrir', repositorio: 'kustertech-exemplo/portal', numero: 4 },
    ])
  })

  describe('publicação', () => {
    const BASE = (c: string) => `${c}${'0'.repeat(37)}`
    const NOVO = `${BASE('ca')}2`.slice(0, 40)
    test('cabeça de portal é QUEBRA; execução de NOVO é success, de QUEBRA é failure; disparar registra escrita', async () => {
      const f = criarFonteFixtures()
      const [portal, , site] = await f.listarRepositorios()
      const quebra = `ca${'0'.repeat(37)}4`
      expect(await f.lerCabecaDoBranchPadrao(portal!)).toEqual({ branch: 'main', sha: quebra })
      expect((await f.lerCabecaDoBranchPadrao(site!)).sha).toBe(`cb${'0'.repeat(37)}4`)
      const execs = await f.listarExecucoesDoWorkflow(portal!, 'deploy.yml', new Date(0))
      expect(procurarExecucaoDoCommit(execs, `ca${'0'.repeat(37)}2`)?.conclusao).toBe('success')
      const q = procurarExecucaoDoCommit(execs, quebra)
      expect(q?.conclusao).toBe('failure')
      expect((await f.lerExecucao(portal!, q!.id))?.titulo).toBe(`publicar ${quebra}`)
      expect(await f.lerExecucao(portal!, BigInt(1))).toBeNull()
      await f.dispararWorkflow(portal!, 'deploy.yml', 'main', { commit: NOVO })
      expect(f.escritas).toEqual([
        {
          tipo: 'disparar',
          repositorio: 'kustertech-exemplo/portal',
          workflow: 'deploy.yml',
          commit: NOVO,
        },
      ])
    })

    test('lerFimDoLog de QUEBRA contém "Error: build falhou"; de execução sem log é ""; respeita o limite', async () => {
      const f = criarFonteFixtures()
      const [portal] = await f.listarRepositorios()
      const execs = await f.listarExecucoesDoWorkflow(portal!, 'deploy.yml', new Date(0))
      const q = procurarExecucaoDoCommit(execs, `ca${'0'.repeat(37)}4`)!
      expect(await f.lerFimDoLog(portal!, q.id, 4000)).toContain('Error: build falhou')
      expect(await f.lerFimDoLog(portal!, q.id, 5)).toHaveLength(5)
      expect(await f.lerFimDoLog(portal!, BigInt(9170001), 4000)).toBe('')
    })

    test('comparações: ANTIGO diverge de NOVO; QUEBRA contém NOVO; NOVO está atrás de BASE', async () => {
      const f = criarFonteFixtures()
      const [portal] = await f.listarRepositorios()
      const h = (n: number) => `ca${'0'.repeat(37)}${n}`
      expect((await f.compararCommits(portal!, h(2), h(3))).status).toBe('diverged')
      expect((await f.compararCommits(portal!, h(3), h(2))).commits).toEqual([h(2)])
      expect((await f.compararCommits(portal!, h(2), h(4))).status).toBe('ahead')
      expect((await f.compararCommits(portal!, h(2), h(1))).status).toBe('behind')
      for (const n of [1, 2, 3]) {
        expect((await f.compararCommits(portal!, h(n), h(4))).status).toBe('ahead')
      }
      expect((await f.compararCommits(portal!, h(4), h(4))).status).toBe('identical')
    })

    test('registrarExecucao e registrarLog controlam o que a fonte devolve', async () => {
      const f = criarFonteFixtures(() => new Date('2026-11-19T12:00:00Z'))
      const [portal] = await f.listarRepositorios()
      const commit = `ca${'0'.repeat(37)}9`
      f.registrarExecucao(portal!.nomeCompleto, {
        id: BigInt(5),
        commit,
        status: 'in_progress',
        conclusao: null,
      })
      const execs = await f.listarExecucoesDoWorkflow(portal!, 'deploy.yml', new Date(0))
      expect(execs[0]).toMatchObject({ id: BigInt(5), status: 'in_progress', conclusao: null })
      expect(procurarExecucaoDoCommit(execs, commit)?.id).toBe(BigInt(5))
      f.registrarLog(portal!.nomeCompleto, BigInt(5), 'fim')
      expect(await f.lerFimDoLog(portal!, BigInt(5), 10)).toBe('fim')
    })
  })
})

describe('fonte de fixtures: Decidir', () => {
  const portal = {
    githubId: BigInt(5001),
    instalacaoId: BigInt(900001),
    nomeCompleto: 'kustertech-exemplo/portal',
  }
  const HEAD = 'a41c9e2' + '0123456789abcdef0123456789abcdef0'

  test('lerIssue 41 traz o corpo com a linha PR; lerPullRequestParaMerge 412 aberto com dois arquivos', async () => {
    const f = criarFonteFixtures()
    const issue = await f.lerIssue(portal, 41)
    expect(issue?.titulo).toBe('[fábrica] orquestrador: aprovar fase')
    expect(issue?.corpo).toMatch(
      /^PR: https:\/\/github\.com\/kustertech-exemplo\/portal\/pull\/412/,
    )
    expect((await f.lerIssue(portal, 42))?.titulo).toBe(
      '[fábrica] orquestrador: pergunta para o Paulo',
    )
    expect(await f.lerIssue(portal, 7777)).toBeNull()
    const pr = await f.lerPullRequestParaMerge(portal, 412)
    expect(pr).toMatchObject({ estado: 'ABERTO', head: HEAD, repositorio: portal.nomeCompleto })
    expect(pr?.arquivos).toEqual(['.fabrica/planos/cadastro.json', '.seeds/issues.jsonl'])
    expect((await f.lerPullRequestParaMerge(portal, 413))?.arquivos).toContain('src/app/page.tsx')
    expect((await f.listarChecks(portal, HEAD)).length).toBeGreaterThan(0)
    expect(await f.lerStatusCombinado(portal, HEAD)).toBeNull()
  })

  test('mergear 412 com o head certo → mergeado e escrita registrada; outro head → head_mudou; 4998 → sem-permissao; issue 4999 → rede no fechamento', async () => {
    const f = criarFonteFixtures()
    expect(await f.mergearPullRequest(portal, 412, HEAD)).toEqual({ resultado: 'mergeado' })
    expect(f.escritas).toContainEqual({
      tipo: 'mergear',
      repositorio: portal.nomeCompleto,
      numero: 412,
    })
    expect(await f.mergearPullRequest(portal, 412, 'f'.repeat(40))).toEqual({
      resultado: 'recusado',
      motivo: 'head_mudou',
    })
    await expect(f.mergearPullRequest(portal, 4998, HEAD)).rejects.toMatchObject({
      categoria: 'sem-permissao',
    })
    expect(await f.comentarEFecharIssue(portal, 41, 'ok', { jaComentado: false })).toEqual({
      comentado: true,
      fechada: true,
    })
    expect(f.escritas.map((e) => e.tipo)).toEqual(['mergear', 'comentar', 'fechar'])
    await expect(
      f.comentarEFecharIssue(portal, 4999, 'ok', { jaComentado: false }),
    ).rejects.toMatchObject({ categoria: 'rede', progresso: { comentado: true } })
  })

  test('F2b: rótulo, arquivo e comentário registrados pelos testes; remover e comentar viram escritas', async () => {
    const f = criarFonteFixtures()
    const [portal] = await f.listarRepositorios()
    expect(await f.listarPrsComRotulo(portal!, 'fila')).toEqual([])
    f.registrarRotulo('kustertech-exemplo/portal', 412, 'fila')
    expect(await f.listarPrsComRotulo(portal!, 'fila')).toMatchObject([
      { numero: 412, branch: 'fabrica/fase-cadastro', base: 'main', doProprioRepositorio: true },
    ])
    f.registrarArquivo('kustertech-exemplo/portal', '.fabrica/config.json', '{}')
    expect(await f.lerArquivo(portal!, '.fabrica/config.json')).toBe('{}')
    await f.comentarNoPr(portal!, 412, 'oi')
    await f.removerRotulo(portal!, 412, 'fila')
    expect(await f.listarPrsComRotulo(portal!, 'fila')).toEqual([])
    await f.gravarStatus(portal!, 'a'.repeat(40), 'success', 'fabrica/fila', 'Mergeado')
    expect(f.escritas.slice(-3)).toEqual([
      { tipo: 'comentar', repositorio: 'kustertech-exemplo/portal', numero: 412 },
      { tipo: 'remover_rotulo', repositorio: 'kustertech-exemplo/portal', numero: 412 },
      { tipo: 'status', repositorio: 'kustertech-exemplo/portal', sha: 'a'.repeat(40) },
    ])
  })
})
