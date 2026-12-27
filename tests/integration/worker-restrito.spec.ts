// O Flow restrito (D101), de ponta a ponta no worker: com a lista do piloto e sem nenhuma credencial do GitHub, os
// relatos entram por HTTP e nada de publicação, Fábrica ou GlitchTip acontece.
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { ErroDeModoConsulta } from '@/lib/modo-consulta'
import { resolverModulosAtivos } from '@/lib/modulos'
import { db } from '@/lib/db'
import { criarFonteFixtures } from '@/modules/github/fonte-fixtures'
import { obterFonteGitHub } from '@/modules/github/fonte'
import { sincronizarCatalogo } from '@/modules/github/reconciliacao'
import { definirPausaGeral } from '@/modules/fila-de-publicacao/service'
import { relatoDeExemplo } from '@/modules/relatos/exemplos'
import { criarSistema, revogarSistema } from '@/modules/relatos/sistemas'
import { criarUsuario } from '@/modules/usuarios/service'
import { criarTarefasDoCiclo, executarTarefas } from '@/worker/tarefas'
import { limparBanco } from './banco-de-teste'

const LISTA =
  'buscar-relatos,recuperar-anexos-de-relatos,enviar-andamento,criar-tarefas-de-bug,ler-status-das-tarefas,limpar-arquivos-de-demandas'
const agora = new Date('2026-12-27T15:00:00.000Z')

let app: Server
let dir: string
let pedidos: string[]
let admin: Sujeito
let projetoId: string
let repositorioId: string

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-restrito-'))
  app = createServer((req, res) => {
    pedidos.push(`${req.method} ${req.url?.split('?')[0]}`)
    req.resume()
    res.setHeader('Content-Type', 'application/json')
    res.end(
      req.method === 'GET' ? JSON.stringify({ relatos: [relatoDeExemplo()], cursor: '1' }) : '{}',
    )
  })
  await new Promise<void>((ok) => app.listen(0, '127.0.0.1', ok))
})
afterAll(async () => {
  vi.unstubAllEnvs()
  await new Promise((ok) => app.close(ok))
  await rm(dir, { recursive: true, force: true })
})

beforeEach(async () => {
  pedidos = []
  vi.unstubAllEnvs()
  vi.stubEnv('FLOW_CHAVE_DOS_SEGREDOS', randomBytes(32).toString('base64'))
  vi.stubEnv('FLOW_SISTEMAS_PERMITIR_LOCAL', '1')
  vi.stubEnv('FLOW_ARQUIVOS_DIR', dir)
  for (const v of ['GITHUB_FONTE', 'GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY']) vi.stubEnv(v, '')
  // configurado de propósito: a tarefa do GlitchTip não pode rodar nem com ele ligado
  vi.stubEnv('GLITCHTIP_URL', 'https://erros.exemplo.test')
  vi.stubEnv('GLITCHTIP_ORG', 'org')
  vi.stubEnv('GLITCHTIP_TOKEN', 'token-de-mentira')
  await limparBanco()
  await sincronizarCatalogo(criarFonteFixtures(), agora)
  const repo = await db.repositorioGitHub.findFirstOrThrow({ orderBy: { nomeCompleto: 'asc' } })
  const projeto = await db.projeto.create({
    data: {
      nome: 'Projeto Alfa',
      nomeNormalizado: 'projeto alfa',
      repositorios: { connect: { id: repo.id } },
    },
  })
  projetoId = projeto.id
  repositorioId = repo.id
  const u = await criarUsuario({
    email: 'admin-restrito@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
})

const conectar = () =>
  criarSistema(admin, {
    nome: 'Sistema Alfa',
    url: `http://127.0.0.1:${(app.address() as AddressInfo).port}/v1`,
    projetoId,
    repositorioId,
    token: 'token-de-teste-1234567890',
  })

describe('worker restrito', () => {
  test('sem credencial do GitHub, importa o relato e não toca em publicação, Fábrica nem GlitchTip', async () => {
    vi.stubEnv('FLOW_MODO_CONSULTA', '1')
    vi.stubEnv('FLOW_WORKER_TAREFAS', LISTA)
    const fetchDeFora = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('rede proibida'))
    await conectar()
    // a limpeza de arquivos continua: a cópia velha sai, a recente fica
    const pasta = join(dir, 'demandas', randomUUID())
    await mkdir(pasta, { recursive: true })
    const [velho, novo] = [`${randomUUID()}.parcial`, `${randomUUID()}.parcial`]
    await writeFile(join(pasta, velho), 'x')
    await writeFile(join(pasta, novo), 'x')
    const anteontem = new Date(agora.getTime() - 2 * 24 * 60 * 60_000)
    await utimes(join(pasta, velho), anteontem, anteontem)
    await utimes(join(pasta, novo), agora, agora)
    const pedido = await db.pedidoDePublicacao.create({
      data: { repositorioId, commit: 'a'.repeat(40), modo: 'IMEDIATO' },
    })

    expect(obterFonteGitHub(process.env)).toBeNull()
    const tarefas = criarTarefasDoCiclo({
      obterFonte: () => {
        throw new Error('nenhuma tarefa da lista pode pedir o GitHub')
      },
      intervaloMs: 1,
      ativos: resolverModulosAtivos('fabrica-operacao'),
    })
    expect(tarefas.map((t) => t.nome).sort()).toEqual(LISTA.split(',').sort())
    const r = await executarTarefas(tarefas, agora)

    expect(r.every((t) => t.resultado === 'ok')).toBe(true)
    expect(await db.relato.count()).toBe(1)
    expect(await db.triagemDoRelato.findFirstOrThrow()).toMatchObject({ estado: 'REVISAO' })
    expect(await db.demanda.count()).toBe(0)
    expect(await readdir(pasta)).toEqual([novo])
    expect(pedidos).toContain('GET /v1/relatos')
    expect(await db.pedidoDePublicacao.findUniqueOrThrow({ where: { id: pedido.id } })).toEqual(
      pedido,
    )
    expect(await db.etapaOperacional.count()).toBe(0)
    expect(await db.erroDoGlitchTip.count()).toBe(0)
    expect(fetchDeFora).not.toHaveBeenCalled()
    fetchDeFora.mockRestore()
  })

  test('na tela, o modo consulta deixa mexer nos sistemas conectados e recusa a publicação', async () => {
    vi.stubEnv('FLOW_MODO_CONSULTA', '1')
    const { id } = await conectar()
    await revogarSistema(admin, id, agora)
    expect(await db.sistemaConectado.findUniqueOrThrow({ where: { id } })).toMatchObject({
      estado: 'REVOGADO',
    })
    await expect(definirPausaGeral(admin, true)).rejects.toThrow(ErroDeModoConsulta)
  })
})
