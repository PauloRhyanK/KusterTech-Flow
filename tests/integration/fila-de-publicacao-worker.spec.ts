import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import {
  LIMITE_DA_CONFERENCIA_MS,
  MOTIVOS,
  verificacaoAtrasada,
  type LeituraDaVersao,
} from '@/modules/fila-de-publicacao/model'
import { registrarChegada } from '@/modules/fila-de-publicacao/recepcao'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { registrarEvento } from '@/modules/demandas/service'
import { marcarPartesSemPublicacao } from '@/modules/demandas/worker'
import { commitNoAr, processarFilaDePublicacao } from '@/modules/fila-de-publicacao/worker'
import { ErroDeIntegracao } from '@/modules/github/erros'
import type { ExecucaoDaFonte, FonteGitHub, RefRepositorio } from '@/modules/github/fonte'
import type { CheckDaFonte } from '@/modules/github/model'
import { limparBanco } from './banco-de-teste'

// 12:00 em São Paulo; o lote padrão (22:00 local) é às 01:00Z do dia seguinte.
const AGORA = new Date('2026-11-19T15:00:00.000Z')
const minutos = (n: number) => new Date(AGORA.getTime() + n * 60_000)
const sha = (n: number) => n.toString(16).padStart(40, '0')
const PORTAL = 'kustertech-exemplo/portal'
const SITE = 'kustertech-exemplo/site'

// M1 ← M2 ← M3 ← M4 ← M5 em main; X1 sai de M1 e nunca entra em main;
// B1 sai de M1 e entra em main pelo merge M6 (pais M5 e B1).
const M1 = sha(0x101)
const M2 = sha(0x102)
const M3 = sha(0x103)
const M4 = sha(0x104)
const M5 = sha(0x105)
const M6 = sha(0x106)
const X1 = sha(0x1f1)
const B1 = sha(0x1b1)
// R1 é o main depois de um push forçado que apagou M3 em diante: R1 ← M2.
const R1 = sha(0x1e1)
// Outro repositório: S1 ← S2.
const S1 = sha(0x201)
const S2 = sha(0x202)

type Metodo = keyof Omit<FonteGitHub, 'tipo'>

interface Disparo {
  repositorio: string
  workflow: string
  ref: string
  entradas: Record<string, string>
}

function criarFonteFalsa() {
  const pais = new Map<string, string[]>([
    [M1, []],
    [M2, [M1]],
    [M3, [M2]],
    [M4, [M3]],
    [M5, [M4]],
    [X1, [M1]],
    [B1, [M1]],
    [M6, [M5, B1]],
    [R1, [M2]],
    [S1, []],
    [S2, [S1]],
  ])
  const cabecas = new Map<string, string>([
    [PORTAL, M4],
    [SITE, S2],
  ])
  const execucoes = new Map<string, ExecucaoDaFonte[]>()
  const checks = new Map<string, CheckDaFonte[]>()
  const logs = new Map<bigint, string>()
  const disparos: Disparo[] = []
  const chamadas: { metodo: Metodo; args: unknown[] }[] = []
  let proximoId = 9000
  let relogio = AGORA
  let falhar: (metodo: Metodo, args: unknown[]) => boolean = () => false
  /** cria: o GitHub cria a execução; perde: cria e a resposta se perde; nada: não cria;
   * recusa: o GitHub recusa o disparo (workflow inexistente) e não cria. */
  let aoDisparar: 'cria' | 'perde' | 'nada' | 'recusa' = 'cria'

  const ancestrais = (c: string): Set<string> => {
    if (!pais.has(c)) throw new ErroDeIntegracao('commit-desconhecido')
    const s = new Set<string>()
    const pendentes = [c]
    while (pendentes.length > 0) {
      const atual = pendentes.pop()!
      if (s.has(atual)) continue
      s.add(atual)
      pendentes.push(...(pais.get(atual) ?? []))
    }
    return s
  }
  const registrar = (metodo: Metodo, args: unknown[]) => {
    chamadas.push({ metodo, args })
    if (falhar(metodo, args)) throw new ErroDeIntegracao('rede')
  }
  const lista = (repo: RefRepositorio) => execucoes.get(repo.nomeCompleto) ?? []
  const naoUsado = async (): Promise<never> => {
    throw new Error('não usado neste teste')
  }

  const fonte: FonteGitHub = {
    tipo: 'fixtures',
    listarRepositorios: naoUsado,
    listarIssuesAtualizadas: naoUsado,
    listarPullRequestsAtualizados: naoUsado,
    listarDeployments: naoUsado,
    lerArquivo: naoUsado,
    lerArquivoBinario: naoUsado,
    reabrirIssue: naoUsado,
    criarIssue: naoUsado,
    lerIssue: naoUsado,
    listarComentariosDaIssue: naoUsado,
    comentarEFecharIssue: naoUsado,
    lerPullRequestParaMerge: naoUsado,
    lerStatusCombinado: naoUsado,
    mergearPullRequest: naoUsado,
    listarPrsComRotulo: naoUsado,
    removerRotulo: naoUsado,
    comentarNoPr: naoUsado,
    gravarStatus: naoUsado,
    async listarChecks(repo, s) {
      registrar('listarChecks', [repo.nomeCompleto, s])
      return checks.get(s) ?? []
    },
    async compararCommits(repo, base, cabeca) {
      registrar('compararCommits', [repo.nomeCompleto, base, cabeca])
      if (base === cabeca) return { status: 'identical', commits: [], truncada: false }
      const daBase = ancestrais(base)
      const daCabeca = ancestrais(cabeca)
      const commits = [...daCabeca].filter((c) => !daBase.has(c))
      const status = daCabeca.has(base) ? 'ahead' : daBase.has(cabeca) ? 'behind' : 'diverged'
      return { status, commits, truncada: false }
    },
    async lerCabecaDoBranchPadrao(repo) {
      registrar('lerCabecaDoBranchPadrao', [repo.nomeCompleto])
      return { branch: 'main', sha: cabecas.get(repo.nomeCompleto)! }
    },
    async dispararWorkflow(repo, workflow, ref, entradas) {
      registrar('dispararWorkflow', [repo.nomeCompleto, workflow, ref, entradas])
      disparos.push({ repositorio: repo.nomeCompleto, workflow, ref, entradas })
      if (aoDisparar === 'nada') return
      if (aoDisparar === 'recusa') throw new ErroDeIntegracao('sem-acesso')
      const id = BigInt(proximoId++)
      const commit = Object.values(entradas)[0] ?? ''
      execucoes.set(repo.nomeCompleto, [
        {
          id,
          status: 'in_progress',
          conclusao: null,
          urlHtml: `https://github.com/${repo.nomeCompleto}/actions/runs/${id}`,
          titulo: `publicar ${commit}`,
          criadaEm: relogio,
          atualizadaEm: relogio,
        },
        ...lista(repo),
      ])
      if (aoDisparar === 'perde') throw new ErroDeIntegracao('rede')
    },
    async listarExecucoesDoWorkflow(repo, workflow, desde) {
      registrar('listarExecucoesDoWorkflow', [repo.nomeCompleto, workflow, desde])
      return lista(repo).filter((e) => e.criadaEm >= desde)
    },
    async lerExecucao(repo, id) {
      registrar('lerExecucao', [repo.nomeCompleto, id])
      return lista(repo).find((e) => e.id === id) ?? null
    },
    async lerFimDoLog(repo, id, limite) {
      registrar('lerFimDoLog', [repo.nomeCompleto, id, limite])
      return (logs.get(id) ?? '').slice(-limite)
    },
  }

  return {
    fonte,
    disparos,
    chamadas,
    checks,
    logs,
    set relogio(d: Date) {
      relogio = d
    },
    set falhar(f: (metodo: Metodo, args: unknown[]) => boolean) {
      falhar = f
    },
    set aoDisparar(m: 'cria' | 'perde' | 'nada' | 'recusa') {
      aoDisparar = m
    },
    avancarMain(repositorio: string, commit: string) {
      cabecas.set(repositorio, commit)
    },
    execucaoDe(repositorio: string, commit: string) {
      return execucoes.get(repositorio)?.find((e) => e.titulo === `publicar ${commit}`)
    },
    concluir(repositorio: string, commit: string, conclusao: 'success' | 'failure') {
      const e = execucoes.get(repositorio)?.find((x) => x.titulo === `publicar ${commit}`)
      if (!e) throw new Error(`sem execução de ${commit}`)
      e.status = 'completed'
      e.conclusao = conclusao
    },
    remover(repositorio: string, commit: string) {
      execucoes.set(
        repositorio,
        (execucoes.get(repositorio) ?? []).filter((x) => x.titulo !== `publicar ${commit}`),
      )
    },
  }
}

type FonteFalsa = ReturnType<typeof criarFonteFalsa>

let portalId: string
let siteId: string
let usuarioId: string
let f: FonteFalsa

async function criarRepositorio(nome: string, githubId: number) {
  const projeto = await db.projeto.create({
    data: { nome: `Projeto ${githubId}`, nomeNormalizado: `projeto-${githubId}` },
  })
  const repo = await db.repositorioGitHub.create({
    data: {
      githubId: BigInt(githubId),
      instalacaoId: BigInt(900001),
      nomeCompleto: nome,
      urlHtml: `https://github.com/${nome}`,
      privado: false,
      projetoId: projeto.id,
      vinculadoEm: AGORA,
      catalogadoEm: AGORA,
    },
  })
  await db.configuracaoDePublicacao.create({
    data: { repositorioId: repo.id, workflow: 'deploy.yml' },
  })
  return repo.id
}

let sequencia = 0
async function pedir(
  repositorioId: string,
  commit: string | null,
  o: { modo?: 'IMEDIATO' | 'LOTE'; usuario?: boolean; criadoEm?: Date } = {},
) {
  sequencia += 1
  const p = await db.pedidoDePublicacao.create({
    data: {
      repositorioId,
      commit,
      modo: o.modo ?? 'IMEDIATO',
      usuarioId: o.usuario ? usuarioId : null,
      criadoEm: o.criadoEm ?? new Date(AGORA.getTime() - 60_000 + sequencia),
    },
  })
  return p.id
}

const pedido = (id: string) => db.pedidoDePublicacao.findUniqueOrThrow({ where: { id } })
const config = (repositorioId: string) =>
  db.configuracaoDePublicacao.findUniqueOrThrow({ where: { repositorioId } })
// O que o site responde em versao.json; cada leitura fica registrada.
let noSite: LeituraDaVersao = { tipo: 'fora_do_ar', detalhe: 'sem resposta' }
let leiturasDoSite: string[] = []
const lerVersao = async (url: string) => {
  leiturasDoSite.push(url)
  return noSite
}
const ciclo = (agora: Date = AGORA) => {
  f.relogio = agora
  return processarFilaDePublicacao(f.fonte, agora, lerVersao)
}

/** Publica `commit` no portal do começo ao fim e devolve o id do pedido. */
async function publicar(repositorioId: string, repositorio: string, commit: string, em: Date) {
  const id = await pedir(repositorioId, commit, { criadoEm: new Date(em.getTime() - 1000) })
  await ciclo(em)
  f.concluir(repositorio, commit, 'success')
  await ciclo(new Date(em.getTime() + 60_000))
  expect((await pedido(id)).estado).toBe('PUBLICADO')
  return id
}

beforeEach(async () => {
  await limparBanco()
  sequencia = 0
  noSite = { tipo: 'fora_do_ar', detalhe: 'sem resposta' }
  leiturasDoSite = []
  f = criarFonteFalsa()
  portalId = await criarRepositorio(PORTAL, 5001)
  siteId = await criarRepositorio(SITE, 5002)
  const usuario = await db.usuario.create({
    data: { email: 'admin-fila@local.test', nome: 'Admin', senhaHash: 'hash' },
  })
  usuarioId = usuario.id
})

afterAll(async () => {
  await db.$disconnect()
})

describe('processarFilaDePublicacao', () => {
  test('primeiro pedido do repositório em main → publicado; vira o no ar', async () => {
    const id = await pedir(portalId, M2)

    const r1 = await ciclo()
    expect(r1.disparados).toBe(1)
    expect(f.disparos).toEqual([
      { repositorio: PORTAL, workflow: 'deploy.yml', ref: 'main', entradas: { commit: M2 } },
    ])
    const publicando = await pedido(id)
    expect(publicando.estado).toBe('PUBLICANDO')
    expect(publicando.disparoTentadoEm).toEqual(AGORA)
    expect(publicando.iniciadoEm).toEqual(AGORA)
    expect(publicando.execucaoId).toBe(f.execucaoDe(PORTAL, M2)!.id)
    expect(publicando.execucaoUrl).toBe(f.execucaoDe(PORTAL, M2)!.urlHtml)

    await ciclo(minutos(1))
    expect((await pedido(id)).estado).toBe('PUBLICANDO')

    f.concluir(PORTAL, M2, 'success')
    const r3 = await ciclo(minutos(2))
    expect(r3.publicados).toBe(1)
    const publicado = await pedido(id)
    expect(publicado.estado).toBe('PUBLICADO')
    expect(publicado.concluidoEm).toEqual(minutos(2))
    expect(await commitNoAr(portalId)).toBe(M2)
  })

  test('commitNoAr ignora publicações anteriores a baseRedefinidaEm', async () => {
    await publicar(portalId, PORTAL, M2, AGORA)
    expect(await commitNoAr(portalId)).toBe(M2)
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { baseRedefinidaEm: minutos(5) },
    })
    expect(await commitNoAr(portalId)).toBeNull()
  })

  test('pedido de base antiga → RECUSADO "base antiga: não contém a última publicação" ainda na fila, sem esperar a vez', async () => {
    await publicar(portalId, PORTAL, M3, AGORA)
    const m4 = await pedir(portalId, M4, { criadoEm: minutos(9) })
    await ciclo(minutos(10))
    expect((await pedido(m4)).estado).toBe('PUBLICANDO')

    // B1 entrou em main pelo merge M6, mas não contém M3 (o no ar).
    f.avancarMain(PORTAL, M6)
    const b1 = await pedir(portalId, B1, { criadoEm: minutos(10) })
    const x1 = await pedir(portalId, X1, { criadoEm: minutos(10) })
    const m1 = await pedir(portalId, M1, { criadoEm: minutos(10) })
    const r = await ciclo(minutos(11))
    expect(r.recusados).toBe(2)
    expect(r.dispensados).toBe(1)

    expect((await pedido(m4)).estado).toBe('PUBLICANDO')
    const antigo = await pedido(b1)
    expect(antigo.estado).toBe('RECUSADO')
    expect(antigo.motivo).toBe('base antiga: não contém a última publicação')
    expect(antigo.concluidoEm).toEqual(minutos(11))
    expect((await pedido(x1)).motivo).toBe(MOTIVOS.foraDeMain)
    expect((await pedido(m1)).estado).toBe('DISPENSADO')
    expect((await pedido(m1)).motivo).toBe(MOTIVOS.jaNoAr)
  })

  test('fusão: três pedidos imediatos na fila → um disparo, do commit mais novo; os outros PUBLICADO com atendidoPorId', async () => {
    const a = await pedir(portalId, M2)
    const b = await pedir(portalId, M4)
    const c = await pedir(portalId, M3)

    await ciclo()
    expect(f.disparos.map((d) => d.entradas.commit)).toEqual([M4])
    expect((await pedido(b)).estado).toBe('PUBLICANDO')
    for (const id of [a, c]) {
      const p = await pedido(id)
      expect(p.estado).toBe('PUBLICANDO')
      expect(p.atendidoPorId).toBe(b)
    }

    f.concluir(PORTAL, M4, 'success')
    const r = await ciclo(minutos(1))
    expect(r.publicados).toBe(1)
    for (const id of [a, c]) {
      const p = await pedido(id)
      expect(p.estado).toBe('PUBLICADO')
      expect(p.atendidoPorId).toBe(b)
    }
    expect((await pedido(b)).estado).toBe('PUBLICADO')
    expect(await commitNoAr(portalId)).toBe(M4)
    expect(f.disparos).toHaveLength(1)
  })

  test('um por vez por repositório e dois projetos em paralelo: dois repositórios disparam no mesmo ciclo; o segundo pedido do mesmo repositório espera o primeiro terminar', async () => {
    const p1 = await pedir(portalId, M2)
    const s1 = await pedir(siteId, S2)
    const r = await ciclo()
    expect(r.repositorios).toBe(2)
    expect(r.disparados).toBe(2)
    expect(f.disparos.map((d) => d.repositorio).sort()).toEqual([PORTAL, SITE])

    const p2 = await pedir(portalId, M3, { criadoEm: minutos(1) })
    await ciclo(minutos(2))
    expect((await pedido(p2)).estado).toBe('NA_FILA')
    expect((await pedido(p2)).atendidoPorId).toBeNull()
    expect(f.disparos).toHaveLength(2)

    f.concluir(PORTAL, M2, 'success')
    await ciclo(minutos(3))
    expect((await pedido(p1)).estado).toBe('PUBLICADO')
    expect((await pedido(p2)).estado).toBe('PUBLICANDO')
    expect(
      f.disparos.filter((d) => d.repositorio === PORTAL).map((d) => d.entradas.commit),
    ).toEqual([M2, M3])
    expect((await pedido(s1)).estado).toBe('PUBLICANDO')
  })

  test('Review Focus 2: disparo aceito e resposta perdida (fonte lança rede depois de registrar) → ciclo seguinte acha a execução pelo commit; fonte.disparos.length === 1', async () => {
    const id = await pedir(portalId, M2)
    f.aoDisparar = 'perde'
    await ciclo()
    const depois = await pedido(id)
    expect(depois.estado).toBe('PUBLICANDO')
    expect(depois.disparoTentadoEm).toEqual(AGORA)

    f.aoDisparar = 'cria'
    await ciclo(minutos(1))
    expect(f.disparos).toHaveLength(1)
    expect((await pedido(id)).execucaoId).toBe(f.execucaoDe(PORTAL, M2)!.id)

    f.concluir(PORTAL, M2, 'success')
    await ciclo(minutos(2))
    expect((await pedido(id)).estado).toBe('PUBLICADO')
    expect(f.disparos).toHaveLength(1)
  })

  test('Review Focus 2: sem execução 10 min depois de disparoTentadoEm → FALHOU "a execução não foi encontrada depois do disparo"; nenhum segundo disparo', async () => {
    const id = await pedir(portalId, M2)
    f.aoDisparar = 'nada'
    await ciclo()
    await ciclo(minutos(5))
    expect((await pedido(id)).estado).toBe('PUBLICANDO')
    const r = await ciclo(minutos(11))
    expect(r.falhas).toBe(1)
    const falhou = await pedido(id)
    expect(falhou.estado).toBe('FALHOU')
    expect(falhou.motivo).toBe(MOTIVOS.execucaoNaoEncontrada)
    expect(f.disparos).toHaveLength(1)
    // A busca olhou desde 1 min antes do disparo.
    const busca = f.chamadas.find((c) => c.metodo === 'listarExecucoesDoWorkflow')
    expect(busca?.args[2]).toEqual(minutos(-1))
  })

  test('execução que some no GitHub → FALHOU "a execução sumiu ou foi cancelada no GitHub"', async () => {
    const id = await pedir(portalId, M2)
    await ciclo()
    f.remover(PORTAL, M2)
    await ciclo(minutos(1))
    const p = await pedido(id)
    expect(p.estado).toBe('FALHOU')
    expect(p.motivo).toBe(MOTIVOS.execucaoSumiu)
  })

  test('GitHub fora ao verificar → pedido continua VERIFICANDO e o ciclo seguinte termina a verificação', async () => {
    const a = await pedir(portalId, M2)
    const b = await pedir(portalId, M3)
    // A comparação entre os dois pedidos (para juntar) falha.
    f.falhar = (m, args) => m === 'compararCommits' && args[1] !== M4 && args[2] !== M4
    await ciclo()
    expect(f.disparos).toHaveLength(0)
    const verificando = await pedido(b)
    expect(verificando.estado).toBe('VERIFICANDO')
    expect(verificando.verificandoDesde).toEqual(AGORA)
    expect((await pedido(a)).estado).toBe('NA_FILA')

    f.falhar = () => false
    await ciclo(minutos(1))
    expect(f.disparos.map((d) => d.entradas.commit)).toEqual([M3])
    expect((await pedido(b)).estado).toBe('PUBLICANDO')
    expect((await pedido(a)).atendidoPorId).toBe(b)
  })

  test('GitHub fora ao ler a cabeça → pedido da vez VERIFICANDO, nada dispara e o outro repositório segue', async () => {
    const a = await pedir(portalId, M2)
    await pedir(siteId, S2)
    f.falhar = (m, args) => m === 'lerCabecaDoBranchPadrao' && args[0] === PORTAL
    await ciclo()
    expect((await pedido(a)).estado).toBe('VERIFICANDO')
    expect(f.disparos.map((d) => d.repositorio)).toEqual([SITE])
  })

  test('GitHub fora desde o primeiro ciclo → VERIFICANDO desde a primeira tentativa; 31 min depois a verificação está atrasada; quando volta, publica', async () => {
    const id = await pedir(portalId, M2)
    f.falhar = () => true
    await ciclo()
    const primeiro = await pedido(id)
    expect(primeiro.estado).toBe('VERIFICANDO')
    expect(primeiro.verificandoDesde).toEqual(AGORA)

    await ciclo(minutos(10))
    await ciclo(minutos(31))
    const atrasado = await pedido(id)
    expect(atrasado.estado).toBe('VERIFICANDO')
    expect(atrasado.verificandoDesde).toEqual(AGORA)
    expect(verificacaoAtrasada(atrasado.verificandoDesde!, minutos(31))).toBe(true)
    expect(f.disparos).toHaveLength(0)

    f.falhar = () => false
    await ciclo(minutos(32))
    expect((await pedido(id)).estado).toBe('PUBLICANDO')
    expect(f.disparos.map((d) => d.entradas.commit)).toEqual([M2])
  })

  test('push forçado em main depois da pré-verificação → o pedido já verificado é RECUSADO "o commit não está em main" antes do disparo', async () => {
    await publicar(portalId, PORTAL, M2, AGORA)
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { pausado: true },
    })
    const id = await pedir(portalId, M3, { criadoEm: minutos(5) })
    await ciclo(minutos(6))
    expect((await pedido(id)).verificadoContra).toBe(M2)

    f.avancarMain(PORTAL, R1)
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { pausado: false },
    })
    const r = await ciclo(minutos(7))
    expect(r.recusados).toBe(1)
    const recusado = await pedido(id)
    expect(recusado.estado).toBe('RECUSADO')
    expect(recusado.motivo).toBe(MOTIVOS.foraDeMain)
    expect(f.disparos).toHaveLength(1)
  })

  test('disparo recusado pelo GitHub → 10 min depois FALHOU e o conserto leva a mensagem do GitHub no trecho do log', async () => {
    const id = await pedir(portalId, M2)
    f.aoDisparar = 'recusa'
    await ciclo()
    expect((await pedido(id)).estado).toBe('PUBLICANDO')
    await ciclo(minutos(11))
    const falhou = await pedido(id)
    expect(falhou.estado).toBe('FALHOU')
    expect(falhou.motivo).toBe(MOTIVOS.execucaoNaoEncontrada)
    const conserto = await db.pedidoDeConserto.findUniqueOrThrow({ where: { pedidoId: id } })
    expect(conserto.trechoDoLog).toContain(MOTIVOS.execucaoNaoEncontrada)
    expect(conserto.trechoDoLog).toContain(new ErroDeIntegracao('sem-acesso').message)
    expect(f.disparos).toHaveLength(1)
  })

  test('falha da execução → FALHOU, fila CONSERTANDO, PedidoDeConserto ABERTO com trecho do log e link; outro repositório segue publicando', async () => {
    const a = await pedir(portalId, M2)
    const b = await pedir(portalId, M3)
    await pedir(siteId, S1)
    await ciclo()
    const execucao = f.execucaoDe(PORTAL, M3)!
    f.logs.set(execucao.id, 'x'.repeat(5000) + 'Error: build quebrou')
    f.concluir(PORTAL, M3, 'failure')
    f.concluir(SITE, S1, 'success')
    await pedir(siteId, S2, { criadoEm: minutos(1) })

    const r = await ciclo(minutos(2))
    expect(r.falhas).toBe(1)
    expect(r.consertosAbertos).toBe(1)
    expect((await pedido(b)).estado).toBe('FALHOU')
    expect((await pedido(a)).estado).toBe('FALHOU')
    const cfg = await config(portalId)
    expect(cfg.situacao).toBe('CONSERTANDO')
    expect(cfg.situacaoDesde).toEqual(minutos(2))
    const conserto = await db.pedidoDeConserto.findUniqueOrThrow({ where: { pedidoId: b } })
    expect(conserto.estado).toBe('ABERTO')
    expect(conserto.commit).toBe(M3)
    expect(conserto.execucaoUrl).toBe(execucao.urlHtml)
    expect(conserto.trechoDoLog).toHaveLength(4000)
    expect(conserto.trechoDoLog.endsWith('Error: build quebrou')).toBe(true)

    // O site seguiu: S1 publicado e S2 disparado.
    expect(f.disparos.filter((d) => d.repositorio === SITE).map((d) => d.entradas.commit)).toEqual([
      S1,
      S2,
    ])

    // Com a fila consertando, um pedido comum do portal não sai.
    await pedir(portalId, M4, { criadoEm: minutos(3) })
    await ciclo(minutos(4))
    expect(f.disparos.filter((d) => d.repositorio === PORTAL)).toHaveLength(1)
  })

  test('log ilegível de vez (job que nunca rodou, logs expirados) → FALHOU e conserto ABERTO sem trecho, sem ficar PUBLICANDO', async () => {
    const id = await pedir(portalId, M2)
    await ciclo()
    const execucao = f.execucaoDe(PORTAL, M2)!
    f.concluir(PORTAL, M2, 'failure')
    f.falhar = (metodo) => metodo === 'lerFimDoLog'

    const r = await ciclo(minutos(2))
    expect(r.falhas).toBe(1)
    expect(r.consertosAbertos).toBe(1)
    expect((await pedido(id)).estado).toBe('FALHOU')
    expect((await config(portalId)).situacao).toBe('CONSERTANDO')
    const conserto = await db.pedidoDeConserto.findUniqueOrThrow({ where: { pedidoId: id } })
    expect(conserto.estado).toBe('ABERTO')
    expect(conserto.execucaoUrl).toBe(execucao.urlHtml)
    expect(conserto.trechoDoLog).toBe('')
  })

  describe('falha passageira de rede tenta de novo sozinha', () => {
    const REDE = 'ssh: connect to host 203.0.113.10 port 22: Connection timed out'

    /** A execução mais nova do commit falha com `log` e o ciclo de `em` a processa. */
    async function falharExecucao(commit: string, em: Date, log: string = REDE) {
      const execucao = f.execucaoDe(PORTAL, commit)!
      f.logs.set(execucao.id, log)
      f.concluir(PORTAL, commit, 'failure')
      return ciclo(em)
    }

    test('falha passageira não abre conserto e marca nova tentativa', async () => {
      const id = await pedir(portalId, M2)
      await ciclo()
      const r = await falharExecucao(M2, minutos(2))
      expect(r.falhas).toBe(1)
      expect(r.consertosAbertos).toBe(0)
      const falhou = await pedido(id)
      expect(falhou.estado).toBe('FALHOU')
      expect(falhou.novaTentativaEm).toEqual(minutos(4))
      expect((await config(portalId)).situacao).toBe('NORMAL')
      expect(await db.pedidoDeConserto.count()).toBe(0)
      const evento = await db.eventoOperacional.findUniqueOrThrow({
        where: { idExterno: `plantao-publicacao:${id}` },
      })
      expect(evento).toMatchObject({
        entidade: 'repositorio',
        entidadeId: portalId,
        tipo: 'plantao_nova_tentativa',
      })
    })

    test('no horário, cria o pedido de novo com o mesmo commit e tentativa 1', async () => {
      const id = await pedir(portalId, M2)
      await ciclo()
      await falharExecucao(M2, minutos(2))
      await ciclo(minutos(3))
      expect(await db.pedidoDePublicacao.count({ where: { commit: M2 } })).toBe(1)

      await ciclo(minutos(4))
      const novos = await db.pedidoDePublicacao.findMany({
        where: { repositorioId: portalId, id: { not: id } },
      })
      expect(novos).toHaveLength(1)
      expect(novos[0]).toMatchObject({ commit: M2, tentativa: 1, usuarioId: null, fonteId: null })
      expect((await pedido(id)).novaTentativaEm).toBeNull()
    })

    test('quarta falha passageira segue para o conserto', async () => {
      await pedir(portalId, M2)
      await ciclo()
      await falharExecucao(M2, minutos(2))
      for (const [chega, falha] of [
        [4, 6],
        [16, 18],
        [48, 50],
      ] as const) {
        await ciclo(minutos(chega))
        await ciclo(minutos(chega))
        const r = await falharExecucao(M2, minutos(falha))
        expect(r.falhas).toBe(1)
        if (chega < 48) expect(r.consertosAbertos).toBe(0)
      }
      expect(await db.pedidoDeConserto.count()).toBe(1)
      expect((await config(portalId)).situacao).toBe('CONSERTANDO')
      const tentativas = await db.pedidoDePublicacao.findMany({
        where: { repositorioId: portalId },
        orderBy: { criadoEm: 'asc' },
        select: { tentativa: true },
      })
      expect(tentativas.map((t) => t.tentativa)).toEqual([0, 1, 2, 3])
    })

    test('falha que não é de rede abre o conserto direto', async () => {
      const id = await pedir(portalId, M2)
      await ciclo()
      const r = await falharExecucao(M2, minutos(2), 'npm ERR! code ELIFECYCLE')
      expect(r.consertosAbertos).toBe(1)
      expect((await pedido(id)).novaTentativaEm).toBeNull()
    })

    test('pedido mais novo na fila cancela a nova tentativa do commit velho', async () => {
      const id = await pedir(portalId, M2)
      await ciclo()
      await falharExecucao(M2, minutos(2))
      await pedir(portalId, M3, { criadoEm: minutos(3) })
      await ciclo(minutos(4))
      expect((await pedido(id)).novaTentativaEm).toBeNull()
      expect(await db.pedidoDePublicacao.count({ where: { commit: M2, tentativa: 1 } })).toBe(0)
    })

    const commits = () => f.disparos.map((d) => d.entradas.commit)

    test('nova tentativa de um pedido do lote sai no horário dela, sem esperar o lote seguinte (I3)', async () => {
      const lote = new Date('2026-11-20T01:00:00.000Z') // 22:00 em São Paulo
      const depoisDoLote = (min: number) => new Date(lote.getTime() + min * 60_000)
      await pedir(portalId, M2, { modo: 'LOTE' })
      await ciclo()
      expect(commits()).toEqual([])
      await ciclo(depoisDoLote(0))
      expect(commits()).toEqual([M2])
      await falharExecucao(M2, depoisDoLote(2))
      // o lote que espera a próxima noite não segura a nova tentativa
      const doLote = await pedir(portalId, M3, { modo: 'LOTE', criadoEm: depoisDoLote(3) })

      await ciclo(depoisDoLote(4))
      expect(commits()).toEqual([M2, M2])
      expect(
        await db.pedidoDePublicacao.findFirstOrThrow({ where: { tentativa: 1 } }),
      ).toMatchObject({ estado: 'PUBLICANDO', commit: M2 })
      expect(await pedido(doLote)).toMatchObject({ estado: 'NA_FILA', atendidoPorId: null })
    })

    test('nova tentativa do pedido testado na rodada sai no horário dela e segue testada (I3)', async () => {
      await db.eventoOperacional.create({
        data: {
          idExterno: 'rodada:teste:verde',
          entidade: 'repositorio',
          entidadeId: portalId,
          tipo: 'rodada_verde',
          origem: 'worker',
          dados: {},
          em: AGORA,
        },
      })
      const id = await pedir(portalId, M2, { modo: 'LOTE' })
      await db.pedidoDePublicacao.update({ where: { id }, data: { testadoNaRodada: true } })
      await ciclo()
      expect(commits()).toEqual([M2])
      await falharExecucao(M2, minutos(2))

      await ciclo(minutos(4))
      expect(commits()).toEqual([M2, M2])
      expect(
        await db.pedidoDePublicacao.findFirstOrThrow({ where: { tentativa: 1 } }),
      ).toMatchObject({ estado: 'PUBLICANDO', testadoNaRodada: true })
    })

    test('fila manual: a nova tentativa do "Publicar agora" sai no horário dela, sem levar o que chegou depois (I3)', async () => {
      await db.configuracaoDePublicacao.update({
        where: { repositorioId: portalId },
        data: { automatico: false },
      })
      await pedir(portalId, M2, { usuario: true })
      await ciclo()
      expect(commits()).toEqual([M2])
      await falharExecucao(M2, minutos(2))
      // na fila manual, o pedido da fonte espera o dono: ele não assume a nova tentativa
      const daFonte = await pedir(portalId, M3, { criadoEm: minutos(3) })

      await ciclo(minutos(4))
      expect(commits()).toEqual([M2, M2])
      expect(await pedido(daFonte)).toMatchObject({ estado: 'NA_FILA', atendidoPorId: null })
    })

    test('nova tentativa de um commit velho depois de um mais novo já publicado é dispensada, não publicada por cima (M6)', async () => {
      const id = await pedir(portalId, M2)
      await ciclo()
      await falharExecucao(M2, minutos(2))
      await pedir(portalId, M3, { criadoEm: minutos(2) })
      await ciclo(minutos(2.5))
      f.concluir(PORTAL, M3, 'success')
      await ciclo(minutos(3))
      expect(await commitNoAr(portalId)).toBe(M3)

      await ciclo(minutos(4))
      await ciclo(minutos(5))
      expect(commits()).toEqual([M2, M3])
      expect(await commitNoAr(portalId)).toBe(M3)
      expect((await pedido(id)).novaTentativaEm).toBeNull()
      expect(
        await db.pedidoDePublicacao.findFirstOrThrow({ where: { tentativa: 1 } }),
      ).toMatchObject({ estado: 'DISPENSADO', motivo: MOTIVOS.jaNoAr })
    })
  })

  test('falha de novo com a fila consertando → fila PARADO "a publicação seguinte falhou de novo"', async () => {
    await pedir(portalId, M2)
    await ciclo()
    f.concluir(PORTAL, M2, 'failure')
    await ciclo(minutos(1))
    const conserto = await db.pedidoDeConserto.findFirstOrThrow({
      where: { repositorioId: portalId },
    })
    const correcao = await db.pedidoDePublicacao.create({
      data: {
        repositorioId: portalId,
        commit: M3,
        modo: 'IMEDIATO',
        consertoId: conserto.id,
        criadoEm: minutos(2),
      },
    })
    await ciclo(minutos(3))
    expect((await pedido(correcao.id)).estado).toBe('PUBLICANDO')
    f.concluir(PORTAL, M3, 'failure')
    const r = await ciclo(minutos(4))
    expect(r.parados).toBe(1)
    const cfg = await config(portalId)
    expect(cfg.situacao).toBe('PARADO')
    expect(cfg.situacaoMotivo).toBe(MOTIVOS.falhouDeNovo)
  })

  test('conserto ABERTO há 31 min → DESISTIU "a Fábrica não pegou o conserto em 30 min" e fila PARADO', async () => {
    await pedir(portalId, M2)
    await ciclo()
    f.concluir(PORTAL, M2, 'failure')
    await ciclo(minutos(1))
    await ciclo(minutos(30))
    expect((await config(portalId)).situacao).toBe('CONSERTANDO')

    const r = await ciclo(minutos(32))
    expect(r.parados).toBe(1)
    const conserto = await db.pedidoDeConserto.findFirstOrThrow({
      where: { repositorioId: portalId },
    })
    expect(conserto.estado).toBe('DESISTIU')
    expect(conserto.motivo).toBe(MOTIVOS.semFabrica)
    expect(conserto.encerradoEm).toEqual(minutos(32))
    const cfg = await config(portalId)
    expect(cfg.situacao).toBe('PARADO')
    expect(cfg.situacaoMotivo).toBe(MOTIVOS.semFabrica)
  })

  test('lote: pedidos LOTE esperam; na hora do lote, uma publicação só do mais novo, loteEm igual para todos, ultimoLoteEm gravado; o ciclo seguinte não refaz o lote', async () => {
    const a = await pedir(portalId, M2, { modo: 'LOTE' })
    const b = await pedir(portalId, M3, { modo: 'LOTE' })
    await ciclo()
    await ciclo(minutos(60 * 9))
    expect(f.disparos).toHaveLength(0)
    expect((await pedido(a)).estado).toBe('NA_FILA')

    const hora = new Date('2026-11-20T01:00:00.000Z') // 22:00 em São Paulo
    const r = await ciclo(new Date(hora.getTime() + 60_000))
    expect(r.disparados).toBe(1)
    expect(f.disparos.map((d) => d.entradas.commit)).toEqual([M3])
    for (const id of [a, b]) expect((await pedido(id)).loteEm).toEqual(hora)
    expect((await pedido(a)).atendidoPorId).toBe(b)
    expect((await config(portalId)).ultimoLoteEm).toEqual(hora)

    f.concluir(PORTAL, M3, 'success')
    await ciclo(new Date(hora.getTime() + 2 * 60_000))
    const c = await pedir(portalId, M4, {
      modo: 'LOTE',
      criadoEm: new Date(hora.getTime() + 3 * 60_000),
    })
    await ciclo(new Date(hora.getTime() + 4 * 60_000))
    expect(f.disparos).toHaveLength(1)
    expect((await pedido(c)).estado).toBe('NA_FILA')
  })

  test('lote da noite: o pedido da Fábrica (de usuário, em lote) espera; "publicar agora" continua furando', async () => {
    const daFabrica = await pedir(portalId, M2, { modo: 'LOTE', usuario: true })
    await ciclo()
    expect(f.disparos).toHaveLength(0)
    expect((await pedido(daFabrica)).estado).toBe('NA_FILA')

    await pedir(portalId, M3, { usuario: true, criadoEm: minutos(1) })
    const r = await ciclo(minutos(2))
    expect(r.disparados).toBe(1)
    expect(f.disparos.map((d) => d.entradas.commit)).toEqual([M3])
  })

  test('lote da noite: com a rodada no repositório, o relógio das 22h não publica; o pedido testado publica o commit dele e só o que ele contém', async () => {
    const a = await pedir(portalId, M2, { modo: 'LOTE', usuario: true })
    const depois = await pedir(portalId, M4, { modo: 'LOTE', usuario: true })
    // a rodada da noite rodou e ficou vermelha: o repositório está no lote testado
    await db.eventoOperacional.create({
      data: {
        idExterno: 'rodada:teste:vermelha',
        entidade: 'repositorio',
        entidadeId: portalId,
        tipo: 'rodada_vermelha',
        origem: 'worker',
        dados: {},
        em: AGORA,
      },
    })
    const hora = new Date('2026-11-20T01:00:00.000Z') // 22:00 em São Paulo
    await ciclo(new Date(hora.getTime() + 60_000))
    expect(f.disparos).toHaveLength(0)

    // o conserto entrou e a rodada passou no M3, de madrugada
    const madrugada = new Date(hora.getTime() + 4 * 3_600_000)
    const testado = (
      await db.pedidoDePublicacao.create({
        data: {
          repositorioId: portalId,
          commit: M3,
          modo: 'LOTE',
          testadoNaRodada: true,
          criadoEm: madrugada,
        },
      })
    ).id
    const r = await ciclo(new Date(madrugada.getTime() + 60_000))
    expect(r.disparados).toBe(1)
    expect(f.disparos.map((d) => d.entradas.commit)).toEqual([M3])
    expect((await pedido(a)).atendidoPorId).toBe(testado)
    // o que entrou depois do commit testado fica para a próxima rodada
    expect(await pedido(depois)).toMatchObject({ estado: 'NA_FILA', atendidoPorId: null })
  })

  test('lote da noite: a última rodada vermelha segura o lote sem prazo; rodada verde parada há dias devolve o relógio', async () => {
    await pedir(portalId, M2, { modo: 'LOTE', usuario: true })
    const rodada = (tipo: string, em: Date) =>
      db.eventoOperacional.create({
        data: {
          idExterno: `rodada:teste:${tipo}:${em.getTime()}`,
          entidade: 'repositorio',
          entidadeId: portalId,
          tipo,
          origem: 'worker',
          dados: {},
          em,
        },
      })
    const dias = (n: number) => new Date(AGORA.getTime() + n * 86_400_000)
    const noite = (n: number) =>
      new Date(new Date('2026-11-20T01:01:00.000Z').getTime() + n * 86_400_000)
    // vermelha há dez dias e nada mais: continua segurando
    await rodada('rodada_vermelha', dias(-10))
    await ciclo(noite(0))
    expect(f.disparos).toHaveLength(0)
    // a última passou a ser uma verde antiga (a máquina da rodada parou): o relógio das 22h volta a valer
    await rodada('rodada_verde', dias(-5))
    const r = await ciclo(noite(1))
    expect(r.disparados).toBe(1)
  })

  test('lote da noite: o pedido testado que seguia a cabeça de main perde a marca quando o main anda', async () => {
    const p = await db.pedidoDePublicacao.create({
      data: {
        repositorioId: portalId,
        commit: M2,
        segueMain: true,
        modo: 'LOTE',
        testadoNaRodada: true,
        criadoEm: AGORA,
      },
    })
    await ciclo()
    const depois = await pedido(p.id)
    // a cabeça de main do cenário é mais nova que M2: o commit do pedido muda e o teste não vale mais
    expect(depois.commit).not.toBe(M2)
    expect(depois.testadoNaRodada).toBe(false)
  })

  test('pausado ou pausa geral → nada dispara, mas pedidos continuam entrando e sendo pré-verificados', async () => {
    await publicar(portalId, PORTAL, M2, AGORA)
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { pausado: true },
    })
    const bom = await pedir(portalId, M3, { criadoEm: minutos(5) })
    const fora = await pedir(portalId, X1, { criadoEm: minutos(5) })
    await ciclo(minutos(6))
    expect(f.disparos).toHaveLength(1)
    expect((await pedido(bom)).estado).toBe('NA_FILA')
    expect((await pedido(bom)).verificadoContra).toBe(M2)
    expect((await pedido(fora)).estado).toBe('RECUSADO')

    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { pausado: false },
    })
    await db.pausaGeralDePublicacao.create({ data: { id: 1, pausadaEm: minutos(6) } })
    const s = await pedir(siteId, S1, { criadoEm: minutos(6) })
    await ciclo(minutos(7))
    expect(f.disparos).toHaveLength(1)
    expect((await pedido(s)).verificadoContra).toBe('inicio')

    await db.pausaGeralDePublicacao.update({ where: { id: 1 }, data: { pausadaEm: null } })
    await ciclo(minutos(8))
    expect(f.disparos.map((d) => d.entradas.commit).sort()).toEqual([M2, M3, S1].sort())
  })

  test('automatico false → pedido da fonte espera; pedido do usuário publica e atende os anteriores', async () => {
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { automatico: false },
    })
    const daFonte = await pedir(portalId, M2)
    await ciclo()
    expect(f.disparos).toHaveLength(0)

    const doUsuario = await pedir(portalId, M3, { usuario: true, criadoEm: minutos(1) })
    await ciclo(minutos(2))
    expect(f.disparos.map((d) => d.entradas.commit)).toEqual([M3])
    expect((await pedido(doUsuario)).estado).toBe('PUBLICANDO')
    expect((await pedido(daFonte)).atendidoPorId).toBe(doUsuario)
  })

  test('checks do commit gravados (SUCESSO/FALHA/SEM_CHECKS) e FALHA não impede publicar', async () => {
    f.checks.set(M2, [{ status: 'completed', conclusao: 'success' }])
    f.checks.set(M3, [{ status: 'completed', conclusao: 'failure' }])
    f.checks.set(S1, [{ status: 'in_progress', conclusao: null }])
    const a = await pedir(portalId, M2)
    const b = await pedir(portalId, M3)
    const c = await pedir(portalId, M4)
    const s = await pedir(siteId, S1)
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { automatico: false },
    })
    await ciclo()
    expect((await pedido(a)).checks).toBe('SUCESSO')
    expect((await pedido(b)).checks).toBe('FALHA')
    expect((await pedido(c)).checks).toBe('SEM_CHECKS')
    expect((await pedido(s)).checks).toBe('PENDENTE')

    // PENDENTE é relido; SUCESSO não.
    f.checks.set(S1, [{ status: 'completed', conclusao: 'success' }])
    const antes = f.chamadas.filter((x) => x.metodo === 'listarChecks').length
    await ciclo(minutos(1))
    expect((await pedido(s)).checks).toBe('SUCESSO')
    const lidas = f.chamadas.filter((x) => x.metodo === 'listarChecks').length - antes
    expect(lidas).toBe(1)

    // FALHA não impede publicar.
    await db.pedidoDePublicacao.deleteMany({ where: { id: { in: [a, c] } } })
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { automatico: true },
    })
    await ciclo(minutos(2))
    expect((await pedido(b)).estado).toBe('PUBLICANDO')
  })

  test('repositório desvinculado do projeto → pendentes CANCELADO "o repositório saiu do projeto"', async () => {
    const a = await pedir(portalId, M2)
    const b = await pedir(portalId, null)
    await db.repositorioGitHub.update({ where: { id: portalId }, data: { projetoId: null } })
    await ciclo()
    for (const id of [a, b]) {
      const p = await pedido(id)
      expect(p.estado).toBe('CANCELADO')
      expect(p.motivo).toBe(MOTIVOS.repositorioDesvinculado)
      expect(p.concluidoEm).toEqual(AGORA)
    }
    expect(f.disparos).toHaveLength(0)
  })

  test('commit null (Publicar agora) → resolvido para a cabeça de main antes da verificação', async () => {
    const id = await pedir(portalId, null, { usuario: true })
    await ciclo()
    const p = await pedido(id)
    expect(p.commit).toBe(M4)
    expect(p.estado).toBe('PUBLICANDO')
    expect(f.disparos.map((d) => d.entradas.commit)).toEqual([M4])
  })

  test('commit null que espera a vez segue main: dispara a cabeça do momento do disparo', async () => {
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { pausado: true },
    })
    const daCabeca = await pedir(portalId, null)
    const escolhido = await pedir(portalId, M3)
    await ciclo()
    expect((await pedido(daCabeca)).commit).toBe(M4)

    f.avancarMain(PORTAL, M5)
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { pausado: false },
    })
    await ciclo(minutos(1))
    const p = await pedido(daCabeca)
    expect(p.commit).toBe(M5)
    expect(p.estado).toBe('PUBLICANDO')
    expect(f.disparos.map((d) => d.entradas.commit)).toEqual([M5])
    // O commit escolhido por quem pediu não muda; o M5 o contém e o atende.
    expect(await pedido(escolhido)).toMatchObject({
      commit: M3,
      estado: 'PUBLICANDO',
      atendidoPorId: daCabeca,
    })
  })

  test('sem fonte → nada do GitHub roda, sem erro', async () => {
    const id = await pedir(portalId, M2)
    const r = await processarFilaDePublicacao(null, AGORA)
    expect(r.disparados).toBe(0)
    expect((await pedido(id)).estado).toBe('NA_FILA')
  })
})

describe('versão no ar conferida', () => {
  const URL_DA_VERSAO = 'https://portal.exemplo.test/versao.json'
  const curto = (c: string) => c.slice(0, 7)
  const comVersao = () =>
    db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { urlDaVersao: URL_DA_VERSAO },
    })

  test('sem urlDaVersao o site não é lido e o verde publica como antes', async () => {
    await publicar(portalId, PORTAL, M2, AGORA)
    expect(leiturasDoSite).toEqual([])
    expect((await config(portalId)).versaoNoAr).toBeNull()
  })

  test('workflow verde e o site mostra o commit → PUBLICADO; a versão conferida vira o no ar', async () => {
    await comVersao()
    const id = await pedir(portalId, M2)
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    noSite = { tipo: 'lida', commit: M2 }
    const r = await ciclo(minutos(2))
    expect(r.publicados).toBe(1)
    expect(leiturasDoSite).toEqual([URL_DA_VERSAO])
    const p = await pedido(id)
    expect(p.estado).toBe('PUBLICADO')
    expect(p.conferindoDesde).toEqual(minutos(2))
    const cfg = await config(portalId)
    expect(cfg.versaoNoAr).toBe(M2)
    expect(cfg.versaoConferidaEm).toEqual(minutos(2))
    expect(await commitNoAr(portalId)).toBe(M2)
  })

  test('o site mostra um commit que contém o pedido → PUBLICADO, e o no ar é o do site', async () => {
    await comVersao()
    const id = await pedir(portalId, M2)
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    noSite = { tipo: 'lida', commit: M3 }
    await ciclo(minutos(2))
    expect((await pedido(id)).estado).toBe('PUBLICADO')
    expect((await config(portalId)).versaoNoAr).toBe(M3)
  })

  test('o site demora: fora do ar no primeiro ciclo, certo no seguinte → PUBLICADO', async () => {
    await comVersao()
    const id = await pedir(portalId, M2)
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    await ciclo(minutos(2))
    expect((await pedido(id)).estado).toBe('PUBLICANDO')
    noSite = { tipo: 'lida', commit: M2 }
    await ciclo(minutos(3))
    const p = await pedido(id)
    expect(p.estado).toBe('PUBLICADO')
    expect(p.conferindoDesde).toEqual(minutos(2))
  })

  test('o site segue no build antigo por 3 min → FALHOU com os dois sha, fila PARADO, sem conserto e sem novo disparo', async () => {
    await comVersao()
    const id = await pedir(portalId, M2)
    const lote = await pedir(portalId, M3, { modo: 'LOTE', criadoEm: minutos(-2) })
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    noSite = { tipo: 'lida', commit: M1 }
    await ciclo(minutos(2))
    expect((await pedido(id)).estado).toBe('PUBLICANDO')
    await ciclo(new Date(minutos(2).getTime() + LIMITE_DA_CONFERENCIA_MS - 1000))
    expect((await pedido(id)).estado).toBe('PUBLICANDO')

    const r = await ciclo(new Date(minutos(2).getTime() + LIMITE_DA_CONFERENCIA_MS))
    expect(r.falhas).toBe(1)
    expect(r.parados).toBe(1)
    const motivo = `o deploy terminou, mas o site no ar mostra a versão ${curto(M1)}, não ${curto(M2)}`
    const p = await pedido(id)
    expect(p.estado).toBe('FALHOU')
    expect(p.motivo).toBe(motivo)
    expect(p.execucaoUrl).toBe(f.execucaoDe(PORTAL, M2)!.urlHtml)
    const cfg = await config(portalId)
    expect(cfg.situacao).toBe('PARADO')
    expect(cfg.situacaoMotivo).toBe(motivo)
    expect(cfg.versaoNoAr).toBeNull()
    expect(await db.pedidoDeConserto.count()).toBe(0)
    // O pedido do lote não é dispensado pelo "publicado" que não se confirmou.
    expect((await pedido(lote)).estado).toBe('NA_FILA')
    await ciclo(minutos(10))
    expect(f.disparos).toHaveLength(1)
  })

  test('o site fora do ar por 3 min → FALHOU "a versão no ar não respondeu"', async () => {
    await comVersao()
    const id = await pedir(portalId, M2)
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    noSite = { tipo: 'fora_do_ar', detalhe: 'HTTP 502' }
    await ciclo(minutos(2))
    await ciclo(new Date(minutos(2).getTime() + LIMITE_DA_CONFERENCIA_MS))
    expect((await pedido(id)).motivo).toBe(
      'o deploy terminou, mas a versão no ar não respondeu (HTTP 502)',
    )
  })

  test('"já está no ar" só com a versão conferida: publicado sem conferência não dispensa; conferido dispensa', async () => {
    // M3 publicado antes de a conferência existir: não vale como no ar quando ela é ligada.
    await publicar(portalId, PORTAL, M3, AGORA)
    await comVersao()
    expect(await commitNoAr(portalId)).toBeNull()
    const loteM2 = await pedir(portalId, M2, { modo: 'LOTE', criadoEm: minutos(4) })
    const chegada = await registrarChegada(
      portalId,
      { usuarioId },
      // imediato: o pedido de usuário em lote passou a esperar o lote (lote da noite)
      { commit: M3, modo: 'imediato' },
      null,
      { modoPadrao: 'IMEDIATO', baseRedefinidaEm: null },
      minutos(4),
    )
    expect(chegada.tipo).toBe('criado')
    // Sem conferência nada sai como "já está no ar": M3 sobe de novo e leva M2 junto.
    await ciclo(minutos(5))
    const m2 = await pedido(loteM2)
    expect(m2.estado).toBe('PUBLICANDO')
    expect(m2.atendidoPorId).toBe(chegada.id)

    f.concluir(PORTAL, M3, 'success')
    noSite = { tipo: 'lida', commit: M3 }
    await ciclo(minutos(6))
    expect((await pedido(loteM2)).estado).toBe('PUBLICADO')
    expect((await config(portalId)).versaoNoAr).toBe(M3)

    // Conferido M3: um pedido de M2 (contido nele) sai como "já está no ar".
    const depois = await pedir(portalId, M2, { modo: 'LOTE', criadoEm: minutos(7) })
    await ciclo(minutos(8))
    const p = await pedido(depois)
    expect(p.estado).toBe('DISPENSADO')
    expect(p.motivo).toBe(MOTIVOS.jaNoAr)
  })

  test('chegada igual ao commit conferido → DISPENSADO na hora', async () => {
    await comVersao()
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { versaoNoAr: M2, versaoConferidaEm: AGORA },
    })
    const chegada = await registrarChegada(
      portalId,
      { usuarioId },
      { commit: M2, modo: 'imediato' },
      null,
      { modoPadrao: 'IMEDIATO', baseRedefinidaEm: null },
      AGORA,
    )
    expect(chegada).toMatchObject({ tipo: 'dispensado', motivo: MOTIVOS.jaNoAr })
  })
})

describe('partes da demanda', () => {
  const URL_DA_VERSAO = 'https://portal.exemplo.test/versao.json'
  const comVersao = (repositorioId = portalId) =>
    db.configuracaoDePublicacao.update({
      where: { repositorioId },
      data: { urlDaVersao: URL_DA_VERSAO },
    })

  const concluidasAntesDe = (etapa: string) =>
    MODELO_PADRAO.slice(
      0,
      MODELO_PADRAO.findIndex((e) => e.chave === etapa),
    ).map((e) => e.chave)

  async function demandaNoAr(repositorioId: string, etapa = 'no_ar') {
    const repo = await db.repositorioGitHub.findUniqueOrThrow({ where: { id: repositorioId } })
    return db.demanda.create({
      data: {
        projetoId: repo.projetoId!,
        repositorioId,
        titulo: 'Demanda de exemplo',
        nivel: 'APROVAR_DESENHO',
        temTela: false,
        origem: 'FLOW',
        etapas: MODELO_PADRAO as unknown as object,
        etapaAtual: etapa,
        concluidas: concluidasAntesDe(etapa),
      },
    })
  }

  let ordem = 0
  const parte = (
    demandaId: string,
    repositorioId: string,
    commitAlvo: string,
    estado: 'FEITA' | 'PUBLICANDO' = 'PUBLICANDO',
  ) =>
    db.parteDaDemanda.create({
      data: {
        demandaId,
        repositorioId,
        chave: `p${ordem++}`,
        ordem,
        commitAlvo,
        estado,
        feitaEm: AGORA,
      },
    })
  const lerParte = (id: string) => db.parteDaDemanda.findUniqueOrThrow({ where: { id } })
  const lerDemanda = (id: string) => db.demanda.findUniqueOrThrow({ where: { id } })
  const pedirDaParte = async (
    repositorioId: string,
    commit: string,
    p: { id: string; demandaId: string },
    modo: 'IMEDIATO' | 'LOTE' = 'IMEDIATO',
    criadoEm?: Date,
  ) => {
    const id = await pedir(repositorioId, commit, { modo, criadoEm })
    await db.pedidoDePublicacao.update({
      where: { id },
      data: { parteId: p.id, demandaId: p.demandaId },
    })
    await db.parteDaDemanda.update({ where: { id: p.id }, data: { pedidoId: id } })
    return id
  }

  test('PUBLICADO conferido fecha a parte e a demanda de uma parte só', async () => {
    await comVersao()
    const d = await demandaNoAr(portalId)
    const p = await parte(d.id, portalId, M2)
    await db.demanda.update({ where: { id: d.id }, data: { naoChegouDesde: AGORA } })
    await pedirDaParte(portalId, M2, p)
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    noSite = { tipo: 'lida', commit: M3 }
    await ciclo(minutos(2))

    expect(await lerParte(p.id)).toMatchObject({
      estado: 'NO_AR',
      commitNoAr: M3,
      noArEm: expect.any(Date),
    })
    expect(await lerDemanda(d.id)).toMatchObject({
      encerrada: 'no_ar',
      noArEm: expect.any(Date),
      naoChegouDesde: null,
    })
    const evento = await db.eventoDaDemanda.findFirstOrThrow({
      where: { demandaId: d.id, tipo: 'no_ar' },
    })
    expect(evento.origem).toBe('flow')
  })

  test('fecha parte atendida por pedido de outra demanda', async () => {
    await comVersao()
    const a = await demandaNoAr(portalId)
    const b = await demandaNoAr(portalId)
    const pa = await parte(a.id, portalId, M2)
    const pb = await parte(b.id, portalId, M3)
    const idB = await pedirDaParte(portalId, M3, pb)
    await ciclo()
    // O pedido da outra demanda foi atendido pelo de M3, que leva o M2 junto.
    const idA = await pedirDaParte(portalId, M2, pa, 'LOTE')
    await db.pedidoDePublicacao.update({
      where: { id: idA },
      data: { estado: 'PUBLICANDO', atendidoPorId: idB },
    })
    f.concluir(PORTAL, M3, 'success')
    noSite = { tipo: 'lida', commit: M3 }
    await ciclo(minutos(2))
    expect((await lerParte(pa.id)).estado).toBe('NO_AR')
    expect((await lerParte(pb.id)).estado).toBe('NO_AR')
    expect((await lerDemanda(a.id)).encerrada).toBe('no_ar')
    expect((await lerDemanda(b.id)).encerrada).toBe('no_ar')
  })

  test('DISPENSADO conferido contendo o commit fecha a parte', async () => {
    await comVersao()
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { versaoNoAr: M3, versaoConferidaEm: AGORA },
    })
    const d = await demandaNoAr(portalId)
    const p = await parte(d.id, portalId, M2, 'FEITA')
    const id = await pedirDaParte(portalId, M2, p, 'LOTE')
    await ciclo(minutos(1))
    expect((await pedido(id)).estado).toBe('DISPENSADO')
    expect(await lerParte(p.id)).toMatchObject({ estado: 'NO_AR', commitNoAr: M3 })
    expect((await lerDemanda(d.id)).encerrada).toBe('no_ar')
  })

  test('DISPENSADO sem conferência leva a nao_chegou com "Publicação dispensada"', async () => {
    await publicar(portalId, PORTAL, M3, AGORA)
    const d = await demandaNoAr(portalId)
    const p = await parte(d.id, portalId, M2, 'FEITA')
    const id = await pedirDaParte(portalId, M2, p, 'LOTE')
    await ciclo(minutos(5))
    expect((await pedido(id)).estado).toBe('DISPENSADO')
    expect(await lerParte(p.id)).toMatchObject({
      estado: 'NAO_CHEGOU',
      motivo: 'Publicação dispensada',
      naoChegouEm: minutos(5),
    })
    expect((await lerDemanda(d.id)).naoChegouDesde).toEqual(minutos(5))
  })

  test('PUBLICADO sem urlDaVersao leva a nao_chegou com "Publicada sem conferir o site"', async () => {
    const d = await demandaNoAr(portalId)
    const p = await parte(d.id, portalId, M2)
    await pedirDaParte(portalId, M2, p)
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    await ciclo(minutos(2))
    expect(await lerParte(p.id)).toMatchObject({
      estado: 'NAO_CHEGOU',
      motivo: 'Publicada sem conferir o site',
    })
    expect(await lerDemanda(d.id)).toMatchObject({ encerrada: null, naoChegouDesde: minutos(2) })
  })

  describe('nova tentativa por falha de rede não deixa parte parada', () => {
    const REDE = 'ssh: connect to host 203.0.113.10 port 22: Connection timed out'

    async function falharPorRede(commit: string, em: Date) {
      f.logs.set(f.execucaoDe(PORTAL, commit)!.id, REDE)
      f.concluir(PORTAL, commit, 'failure')
      return ciclo(em)
    }

    test('a nova tentativa publica e a parte a segue até no ar', async () => {
      await comVersao()
      const d = await demandaNoAr(portalId)
      const p = await parte(d.id, portalId, M2)
      const id = await pedirDaParte(portalId, M2, p)
      await ciclo()
      await falharPorRede(M2, minutos(2))
      expect((await pedido(id)).estado).toBe('FALHOU')
      expect(await lerParte(p.id)).toMatchObject({ estado: 'PUBLICANDO', pedidoId: id })

      await ciclo(minutos(4))
      await ciclo(minutos(4))
      const novo = await db.pedidoDePublicacao.findFirstOrThrow({
        where: { repositorioId: portalId, tentativa: 1 },
      })
      expect(novo.parteId).toBe(p.id)
      expect(await lerParte(p.id)).toMatchObject({ estado: 'PUBLICANDO', pedidoId: novo.id })

      f.concluir(PORTAL, M2, 'success')
      noSite = { tipo: 'lida', commit: M2 }
      await ciclo(minutos(6))
      expect(await lerParte(p.id)).toMatchObject({ estado: 'NO_AR' })
    })

    test('pedido mais novo cancela a nova tentativa e a parte passa a segui-lo', async () => {
      await comVersao()
      const d = await demandaNoAr(portalId)
      const p = await parte(d.id, portalId, M2)
      const id = await pedirDaParte(portalId, M2, p)
      await ciclo()
      await falharPorRede(M2, minutos(2))
      const maisNovo = await pedir(portalId, M3, { criadoEm: minutos(3) })
      await ciclo(minutos(4))

      expect((await pedido(id)).novaTentativaEm).toBeNull()
      const parada = await lerParte(p.id)
      expect(parada.estado).toBe('PUBLICANDO')
      expect(parada.pedidoId).toBe(maisNovo)

      await ciclo(minutos(4))
      f.concluir(PORTAL, M3, 'success')
      noSite = { tipo: 'lida', commit: M3 }
      await ciclo(minutos(6))
      expect(await lerParte(p.id)).toMatchObject({ estado: 'NO_AR' })
    })

    test('a parte de um pedido que o falho atendia não fica órfã', async () => {
      await comVersao()
      const a = await demandaNoAr(portalId)
      const b = await demandaNoAr(portalId)
      const pa = await parte(a.id, portalId, M2)
      const pb = await parte(b.id, portalId, M3)
      const fundido = await pedirDaParte(portalId, M2, pa)
      const atendente = await pedirDaParte(portalId, M3, pb)
      await ciclo()
      expect((await pedido(fundido)).atendidoPorId).toBe(atendente)
      await falharPorRede(M3, minutos(2))

      await ciclo(minutos(4))
      await ciclo(minutos(4))
      const novo = await db.pedidoDePublicacao.findFirstOrThrow({
        where: { repositorioId: portalId, tentativa: 1 },
      })
      expect(await pedido(fundido)).toMatchObject({ estado: 'DISPENSADO', atendidoPorId: novo.id })

      f.concluir(PORTAL, M3, 'success')
      noSite = { tipo: 'lida', commit: M3 }
      await ciclo(minutos(6))
      expect(await lerParte(pa.id)).toMatchObject({ estado: 'NO_AR' })
      expect(await lerParte(pb.id)).toMatchObject({ estado: 'NO_AR' })
    })

    /** A vigia das partes (a cada 10 min) não leva nenhuma parte nem demanda para "não chegou". */
    async function nadaNaoChegou(em: Date, demandas: readonly { id: string }[]) {
      expect(await marcarPartesSemPublicacao(em)).toBe(0)
      for (const d of demandas) {
        expect(await lerDemanda(d.id)).toMatchObject({ naoChegouDesde: null })
        const partes = await db.parteDaDemanda.findMany({ where: { demandaId: d.id } })
        for (const p of partes) expect(p.estado).toBe('PUBLICANDO')
      }
    }

    test('na espera da nova tentativa, nenhuma parte vira "não chegou", nem a de quem o falho atendia (I1)', async () => {
      await comVersao()
      const a = await demandaNoAr(portalId)
      const b = await demandaNoAr(portalId)
      const pa = await parte(a.id, portalId, M2)
      const pb = await parte(b.id, portalId, M3)
      await pedirDaParte(portalId, M2, pa)
      await pedirDaParte(portalId, M3, pb)
      await ciclo()
      await falharPorRede(M3, minutos(2))
      await nadaNaoChegou(minutos(3), [a, b])

      await ciclo(minutos(4))
      await nadaNaoChegou(minutos(5), [a, b])
      f.concluir(PORTAL, M3, 'success')
      noSite = { tipo: 'lida', commit: M3 }
      await ciclo(minutos(6))
      expect(await lerParte(pa.id)).toMatchObject({ estado: 'NO_AR' })
      expect(await lerParte(pb.id)).toMatchObject({ estado: 'NO_AR' })
    })

    test('na espera, e depois que o pedido mais novo assume, a parte não vira "não chegou" (I1)', async () => {
      await comVersao()
      const d = await demandaNoAr(portalId)
      const p = await parte(d.id, portalId, M2)
      await pedirDaParte(portalId, M2, p)
      await ciclo()
      await falharPorRede(M2, minutos(2))
      const maisNovo = await pedir(portalId, M3, { criadoEm: minutos(3) })
      await nadaNaoChegou(minutos(3), [d])

      await ciclo(minutos(4))
      expect(await lerParte(p.id)).toMatchObject({ estado: 'PUBLICANDO', pedidoId: maisNovo })
      await nadaNaoChegou(minutos(5), [d])
    })

    test('parte que já estava em "não chegou" volta a publicando com o pedido mais novo que assume (I1)', async () => {
      await comVersao()
      const d = await demandaNoAr(portalId)
      const p = await parte(d.id, portalId, M2)
      await pedirDaParte(portalId, M2, p)
      await ciclo()
      await falharPorRede(M2, minutos(2))
      const maisNovo = await pedir(portalId, M3, { criadoEm: minutos(3) })
      // como a vigia antiga deixava: a parte foi para "não chegou" durante a espera
      await db.parteDaDemanda.update({
        where: { id: p.id },
        data: { estado: 'NAO_CHEGOU', motivo: 'Publicação falhou', naoChegouEm: minutos(3) },
      })
      await db.demanda.update({ where: { id: d.id }, data: { naoChegouDesde: minutos(3) } })

      await ciclo(minutos(4))
      expect(await lerParte(p.id)).toMatchObject({
        estado: 'PUBLICANDO',
        pedidoId: maisNovo,
        motivo: null,
      })
      expect(await lerDemanda(d.id)).toMatchObject({ naoChegouDesde: null })
    })

    test('A e B falham por rede um depois do outro: o commit de B é o publicado e A segue B (I2)', async () => {
      await comVersao()
      const a = await demandaNoAr(portalId)
      const b = await demandaNoAr(portalId)
      const pa = await parte(a.id, portalId, M2)
      const pb = await parte(b.id, portalId, M3)
      const pedidoA = await pedirDaParte(portalId, M2, pa)
      await ciclo()
      await falharPorRede(M2, minutos(2)) // A tenta de novo às 4 min
      await pedirDaParte(portalId, M3, pb, 'IMEDIATO', minutos(2))
      await ciclo(minutos(2.5))
      await falharPorRede(M3, minutos(3)) // B tenta de novo às 5 min

      // A não volta enquanto B, mais novo, espera a nova tentativa dele
      await ciclo(minutos(4))
      expect(f.disparos.map((x) => x.entradas.commit)).toEqual([M2, M3])
      await ciclo(minutos(5))
      expect(f.disparos.map((x) => x.entradas.commit)).toEqual([M2, M3, M3])
      const deB = await db.pedidoDePublicacao.findFirstOrThrow({
        where: { repositorioId: portalId, commit: M3, tentativa: 1 },
      })
      expect(await db.pedidoDePublicacao.count({ where: { commit: M2, tentativa: 1 } })).toBe(0)
      expect((await pedido(pedidoA)).novaTentativaEm).toBeNull()
      expect(await lerParte(pa.id)).toMatchObject({ estado: 'PUBLICANDO', pedidoId: deB.id })
      expect(await lerParte(pb.id)).toMatchObject({ estado: 'PUBLICANDO', pedidoId: deB.id })

      f.concluir(PORTAL, M3, 'success')
      noSite = { tipo: 'lida', commit: M3 }
      await ciclo(minutos(6))
      expect(await lerParte(pa.id)).toMatchObject({ estado: 'NO_AR' })
      expect(await lerParte(pb.id)).toMatchObject({ estado: 'NO_AR' })
    })

    test('pedido mais novo que não contém o commit não assume a parte: a nova tentativa sai depois dele (I2)', async () => {
      await comVersao()
      const d = await demandaNoAr(portalId)
      const p = await parte(d.id, portalId, M3)
      await pedirDaParte(portalId, M3, p)
      await ciclo()
      await falharPorRede(M3, minutos(2))
      // pedido mais novo de um commit mais velho: ele não contém o M3
      const velho = await pedir(portalId, M2, { criadoEm: minutos(3) })
      await ciclo(minutos(3))
      expect((await pedido(velho)).estado).toBe('PUBLICANDO')

      await ciclo(minutos(4))
      const novo = await db.pedidoDePublicacao.findFirstOrThrow({
        where: { repositorioId: portalId, commit: M3, tentativa: 1 },
      })
      expect(await lerParte(p.id)).toMatchObject({ estado: 'PUBLICANDO', pedidoId: novo.id })

      f.concluir(PORTAL, M2, 'success')
      noSite = { tipo: 'lida', commit: M2 }
      await ciclo(minutos(5))
      expect(f.disparos.map((x) => x.entradas.commit)).toEqual([M3, M2, M3])
      f.concluir(PORTAL, M3, 'success')
      noSite = { tipo: 'lida', commit: M3 }
      await ciclo(minutos(6))
      expect(await lerParte(p.id)).toMatchObject({ estado: 'NO_AR' })
    })

    test('a parte de um pedido que chegou repetido do que falhou segue a nova tentativa (M4)', async () => {
      await comVersao()
      const a = await demandaNoAr(portalId)
      const b = await demandaNoAr(portalId)
      const pa = await parte(a.id, portalId, M2)
      const pb = await parte(b.id, portalId, M2)
      const id = await pedirDaParte(portalId, M2, pa)
      await ciclo()
      const repetido = await registrarChegada(
        portalId,
        { usuarioId },
        { commit: M2 },
        b.id,
        { modoPadrao: 'IMEDIATO', baseRedefinidaEm: null },
        minutos(1),
        pb.id,
      )
      expect(repetido).toMatchObject({ tipo: 'dispensado', atendidoPor: id })
      expect(await lerParte(pb.id)).toMatchObject({ pedidoId: id })
      await falharPorRede(M2, minutos(2))

      await ciclo(minutos(4))
      const novo = await db.pedidoDePublicacao.findFirstOrThrow({
        where: { repositorioId: portalId, tentativa: 1 },
      })
      expect(await lerParte(pa.id)).toMatchObject({ estado: 'PUBLICANDO', pedidoId: novo.id })
      expect(await lerParte(pb.id)).toMatchObject({ estado: 'PUBLICANDO', pedidoId: novo.id })
      await nadaNaoChegou(minutos(5), [a, b])

      f.concluir(PORTAL, M2, 'success')
      noSite = { tipo: 'lida', commit: M2 }
      await ciclo(minutos(6))
      expect(await lerParte(pa.id)).toMatchObject({ estado: 'NO_AR' })
      expect(await lerParte(pb.id)).toMatchObject({ estado: 'NO_AR' })
    })
  })

  test('FALHOU abre conserto com demandaId e parteId e a parte fica publicando com "Consertando a publicação"', async () => {
    const d = await demandaNoAr(portalId)
    const p = await parte(d.id, portalId, M2)
    const id = await pedirDaParte(portalId, M2, p)
    await ciclo()
    f.concluir(PORTAL, M2, 'failure')
    await ciclo(minutos(2))
    expect((await pedido(id)).estado).toBe('FALHOU')
    const conserto = await db.pedidoDeConserto.findFirstOrThrow({ where: { pedidoId: id } })
    expect(conserto).toMatchObject({ demandaId: d.id, parteId: p.id })
    expect(await lerParte(p.id)).toMatchObject({
      estado: 'PUBLICANDO',
      motivo: 'Consertando a publicação',
    })
  })

  const pedirRepetido = async (p: { id: string; demandaId: string }) => {
    const chegada = await registrarChegada(
      portalId,
      { usuarioId },
      { commit: M2, modo: 'imediato' },
      p.demandaId,
      { modoPadrao: 'IMEDIATO', baseRedefinidaEm: null },
      AGORA,
      p.id,
    )
    expect(chegada.tipo).toBe('dispensado')
    return chegada.id
  }

  test('pedido repetido de outra parte recebe o resultado do atendente: publicado sem conferir → nao_chegou nas duas', async () => {
    const d1 = await demandaNoAr(portalId)
    const d2 = await demandaNoAr(portalId)
    const a = await parte(d1.id, portalId, M2)
    const b = await parte(d2.id, portalId, M2)
    const atendente = await pedirDaParte(portalId, M2, a)
    const repetido = await pedirRepetido(b)
    expect(await lerParte(b.id)).toMatchObject({ estado: 'PUBLICANDO', pedidoId: atendente })
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    await ciclo(minutos(2))
    expect((await pedido(repetido)).estado).toBe('DISPENSADO')
    for (const p of [a, b]) {
      expect(await lerParte(p.id)).toMatchObject({
        estado: 'NAO_CHEGOU',
        motivo: 'Publicada sem conferir o site',
      })
    }
  })

  test('pedido repetido de outra parte fecha junto com o atendente quando a versão é conferida', async () => {
    await comVersao()
    const d1 = await demandaNoAr(portalId)
    const d2 = await demandaNoAr(portalId)
    const a = await parte(d1.id, portalId, M2)
    const b = await parte(d2.id, portalId, M2)
    await pedirDaParte(portalId, M2, a)
    await pedirRepetido(b)
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    noSite = { tipo: 'lida', commit: M2 }
    await ciclo(minutos(2))
    expect((await lerParte(a.id)).estado).toBe('NO_AR')
    expect((await lerParte(b.id)).estado).toBe('NO_AR')
  })

  test('pedido repetido de outra parte acompanha o conserto do atendente que falhou', async () => {
    const d1 = await demandaNoAr(portalId)
    const d2 = await demandaNoAr(portalId)
    const a = await parte(d1.id, portalId, M2)
    const b = await parte(d2.id, portalId, M2)
    await pedirDaParte(portalId, M2, a)
    await pedirRepetido(b)
    await ciclo()
    f.concluir(PORTAL, M2, 'failure')
    await ciclo(minutos(2))
    for (const p of [a, b]) {
      expect(await lerParte(p.id)).toMatchObject({
        estado: 'PUBLICANDO',
        motivo: 'Consertando a publicação',
      })
    }
  })

  test('GitHub fora não fecha a parte; no ciclo seguinte fecha', async () => {
    await comVersao()
    const d1 = await demandaNoAr(portalId)
    const d2 = await demandaNoAr(portalId)
    const velha = await parte(d1.id, portalId, M2)
    const p = await parte(d2.id, portalId, M3)
    await pedirDaParte(portalId, M3, p)
    await ciclo()
    f.concluir(PORTAL, M3, 'success')
    noSite = { tipo: 'lida', commit: M3 }
    f.falhar = (m, args) => m === 'compararCommits' && args[1] === M2 && args[2] === M3
    await ciclo(minutos(2))
    expect((await lerParte(p.id)).estado).toBe('NO_AR')
    expect((await lerParte(velha.id)).estado).toBe('PUBLICANDO')
    expect((await lerDemanda(d1.id)).encerrada).toBeNull()

    f.falhar = () => false
    await ciclo(minutos(3))
    expect((await lerParte(velha.id)).estado).toBe('NO_AR')
    expect((await lerDemanda(d1.id)).encerrada).toBe('no_ar')
  })

  test('back no ar e front publicando não fecha a demanda', async () => {
    await comVersao()
    await comVersao(siteId)
    const d = await demandaNoAr(portalId)
    const back = await parte(d.id, portalId, M2)
    const front = await parte(d.id, siteId, S2)
    await pedirDaParte(portalId, M2, back)
    await ciclo()
    f.concluir(PORTAL, M2, 'success')
    noSite = { tipo: 'lida', commit: M2 }
    await ciclo(minutos(2))
    expect((await lerParte(back.id)).estado).toBe('NO_AR')
    expect((await lerParte(front.id)).estado).toBe('PUBLICANDO')
    expect((await lerDemanda(d.id)).encerrada).toBeNull()

    await pedirDaParte(siteId, S2, front)
    await ciclo(minutos(3))
    f.concluir(SITE, S2, 'success')
    noSite = { tipo: 'lida', commit: S2 }
    await ciclo(minutos(5))
    expect((await lerParte(front.id)).estado).toBe('NO_AR')
    expect((await lerDemanda(d.id)).encerrada).toBe('no_ar')
  })

  test('demanda com todas as partes no ar fecha quando a etapa chega ao no ar', async () => {
    const d = await demandaNoAr(portalId, 'entregue')
    const p = await parte(d.id, portalId, M2)
    await db.parteDaDemanda.update({
      where: { id: p.id },
      data: { estado: 'NO_AR', noArEm: AGORA, commitNoAr: M2 },
    })
    await pedir(portalId, M2)
    await ciclo()
    expect((await lerDemanda(d.id)).encerrada).toBeNull()

    await db.demanda.update({
      where: { id: d.id },
      data: { etapaAtual: 'no_ar', concluidas: concluidasAntesDe('no_ar') },
    })
    await ciclo(minutos(1))
    expect(await lerDemanda(d.id)).toMatchObject({ encerrada: 'no_ar', noArEm: minutos(1) })
  })

  test('o lado das demandas que falha não desfaz nem trava a fila', async () => {
    try {
      const d = await demandaNoAr(portalId)
      const p = await parte(d.id, portalId, M2)
      const id = await pedirDaParte(portalId, M2, p)
      await ciclo()
      await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION falha_na_parte() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'falha de teste'; END; $$ LANGUAGE plpgsql`)
      await db.$executeRawUnsafe(
        `CREATE TRIGGER falha_na_parte BEFORE UPDATE ON "ParteDaDemanda" FOR EACH ROW EXECUTE FUNCTION falha_na_parte()`,
      )
      f.concluir(PORTAL, M2, 'success')
      const r = await ciclo(minutos(2))
      expect(r.publicados).toBe(1)
      expect((await pedido(id)).estado).toBe('PUBLICADO')
      expect((await lerParte(p.id)).estado).toBe('PUBLICANDO')

      // A reconciliação também falha sem derrubar o ciclo.
      await comVersao()
      await db.configuracaoDePublicacao.update({
        where: { repositorioId: portalId },
        data: { versaoNoAr: M3, versaoConferidaEm: AGORA },
      })
      await expect(ciclo(minutos(3))).resolves.toBeDefined()
      expect((await lerParte(p.id)).estado).toBe('PUBLICANDO')
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS falha_na_parte ON "ParteDaDemanda"')
      await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS falha_na_parte()')
    }
  })

  test('kit v1: pede a publicação sem commit, depois entrega; o worker publica, confere e a demanda fecha no ar', async () => {
    await comVersao()
    const d = await demandaNoAr(portalId, 'entregue')
    const entrada = await db.parteDaDemanda.create({
      data: {
        demandaId: d.id,
        repositorioId: portalId,
        chave: 'portal',
        ordem: 1,
        estado: 'EM_CURSO',
      },
    })
    const chegada = await registrarChegada(
      portalId,
      { usuarioId },
      { modo: 'imediato' },
      d.id,
      { modoPadrao: 'IMEDIATO', baseRedefinidaEm: null },
      AGORA,
      entrada.id,
    )
    expect(chegada.tipo).toBe('criado')
    const r = await registrarEvento({
      demandaId: d.id,
      idExterno: 'v1-entregue',
      evento: {
        tipo: 'entregue',
        ator: 'fabrica',
        dados: { prs: [`https://github.com/${PORTAL}/pull/3`] },
      },
      origem: 'fabrica',
      em: AGORA,
    })
    expect(r.resultado).toBe('aplicado')
    expect(await lerParte(entrada.id)).toMatchObject({
      estado: 'PUBLICANDO',
      pedidoId: chegada.id,
      commitAlvo: null,
    })

    await ciclo()
    // O worker resolve o commit do pedido (HEAD de main) e a parte o herda.
    expect((await pedido(chegada.id)).commit).toBe(M4)
    expect((await lerParte(entrada.id)).commitAlvo).toBe(M4)
    f.concluir(PORTAL, M4, 'success')
    noSite = { tipo: 'lida', commit: M4 }
    await ciclo(minutos(2))
    expect(await lerParte(entrada.id)).toMatchObject({ estado: 'NO_AR', commitNoAr: M4 })
    expect(await lerDemanda(d.id)).toMatchObject({ encerrada: 'no_ar', noArEm: minutos(2) })
  })

  test('kit v1: a parte acompanha o pedido que segue main enquanto ele espera a vez', async () => {
    await db.configuracaoDePublicacao.update({
      where: { repositorioId: portalId },
      data: { pausado: true },
    })
    const d = await demandaNoAr(portalId, 'entregue')
    const entrada = await db.parteDaDemanda.create({
      data: {
        demandaId: d.id,
        repositorioId: portalId,
        chave: 'portal',
        ordem: 1,
        estado: 'EM_CURSO',
      },
    })
    const chegada = await registrarChegada(
      portalId,
      { usuarioId },
      { modo: 'imediato' },
      d.id,
      { modoPadrao: 'IMEDIATO', baseRedefinidaEm: null },
      AGORA,
      entrada.id,
    )
    if (chegada.tipo !== 'criado') throw new Error('pedido não criado')
    await ciclo()
    expect((await lerParte(entrada.id)).commitAlvo).toBe(M4)

    // Push forçado: a cabeça nova não contém M4; a parte segue o pedido, não fica no commit apagado.
    f.avancarMain(PORTAL, R1)
    await ciclo(minutos(1))
    expect((await pedido(chegada.id)).commit).toBe(R1)
    expect((await lerParte(entrada.id)).commitAlvo).toBe(R1)
  })

  test('pedido antigo da parte que termina não move a parte do pedido novo', async () => {
    await publicar(portalId, PORTAL, M3, AGORA)
    const d = await demandaNoAr(portalId)
    const p = await parte(d.id, portalId, M2, 'PUBLICANDO')
    const antigo = await pedirDaParte(portalId, M2, p, 'LOTE')
    const novo = await db.pedidoDePublicacao.create({
      data: { repositorioId: portalId, commit: M2, modo: 'LOTE', estado: 'CANCELADO' },
    })
    await db.parteDaDemanda.update({ where: { id: p.id }, data: { pedidoId: novo.id } })
    await ciclo(minutos(5))
    expect((await pedido(antigo)).estado).toBe('DISPENSADO')
    expect(await lerParte(p.id)).toMatchObject({ estado: 'PUBLICANDO', motivo: null })
  })
})
