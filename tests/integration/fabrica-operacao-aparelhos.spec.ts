import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import {
  autenticarWorker,
  criarAparelho,
  criarWorker,
  pegarTarefa,
  registrarPlanoAprovado,
  revogarAparelho,
  sinalizar,
  type EtapaDoPlano,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

process.env.FLOW_MODULOS_EXTRAS = 'fabrica-operacao'

const AGORA = new Date('2026-12-06T15:00:00.000Z')
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

let admin: Sujeito
let leitor: Sujeito
let demandaId: string
let repositorioId: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-aparelhos@local.test',
    nome: 'Admin Aparelhos',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  leitor = { usuarioId: usuario.id, papeis: [{ papel: 'LEITOR', clienteId: null }] }
  const projeto = await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9301),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/flow',
        urlHtml: 'https://github.com/exemplo/flow',
        privado: false,
        projetoId: projeto.id,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  demandaId = (
    await db.demanda.create({
      data: {
        projetoId: projeto.id,
        repositorioId,
        titulo: 'Aparelhos',
        nivel: 'VAI_SOZINHO',
        temTela: false,
        origem: 'FLOW',
        etapas: MODELO_PADRAO as never,
        etapaAtual: 'recebida',
      } as never,
    })
  ).id
})

const etapa = (chave: string): EtapaDoPlano => ({
  chave,
  tipo: 'implementacao',
  papel: 'backend',
  instrucoes: `Faça ${chave}.`,
  verificacao: 'pnpm test',
  repositorioId,
  arquivos: [`src/${chave}/**`],
  dependeDe: [],
  prioridade: 0,
})

const plano = (etapas: EtapaDoPlano[]) =>
  registrarPlanoAprovado(admin, {
    demandaId,
    conteudo: { objetivo: 'x', triagem: { risco: 'baixo' } },
    etapas,
  })

type Tarefa = { execucaoId: string; geracao: number; tipo: string; conta: string | null }
const tarefaDe = (r: { corpo: unknown }) => (r.corpo as { tarefa: Tarefa | null }).tarefa

afterAll(async () => {
  await db.$disconnect()
})

describe('aparelho da Fábrica', () => {
  test('o token do aparelho registra um worker por vaga, uma vez só', async () => {
    const { id, token } = await criarAparelho(admin, 'mac', true)
    expect(token.startsWith('fa_')).toBe(true)

    const um = await autenticarWorker(`Bearer ${token}.1`)
    const deNovo = await autenticarWorker(`Bearer ${token}.1`)
    const dois = await autenticarWorker(`Bearer ${token}.2`)

    expect(um).not.toBeNull()
    expect(deNovo).toEqual(um)
    expect(dois!.id).not.toBe(um!.id)
    const workers = await db.workerDaFabrica.findMany({ orderBy: { nome: 'asc' } })
    expect(workers.map((w) => [w.nome, w.aparelhoId])).toEqual([
      ['mac-1', id],
      ['mac-2', id],
    ])
  })

  test('vaga inválida ou token desconhecido não autentica nem cria worker', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    for (const sufixo of ['', '.0', '.13', '.x']) {
      expect(await autenticarWorker(`Bearer ${token}${sufixo}`)).toBeNull()
    }
    expect(await autenticarWorker('Bearer fa_naoexiste.1')).toBeNull()
    expect(await db.workerDaFabrica.count()).toBe(0)
  })

  test('aparelho revogado: os workers dele param de autenticar', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    await autenticarWorker(`Bearer ${token}.1`)
    await revogarAparelho(admin, 'mac')
    expect(await autenticarWorker(`Bearer ${token}.1`)).toBeNull()
    expect(await autenticarWorker(`Bearer ${token}.2`)).toBeNull()
    expect(await db.workerDaFabrica.count({ where: { revogadoEm: null } })).toBe(0)
  })

  test('worker do aparelho pausado não autentica; o de token próprio segue valendo', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    const w = await autenticarWorker(`Bearer ${token}.1`)
    await db.workerDaFabrica.update({ where: { id: w!.id }, data: { pausado: true } })
    expect(await autenticarWorker(`Bearer ${token}.1`)).toBeNull()

    const antigo = await criarWorker(admin, 'oficina-1')
    expect(await autenticarWorker(`Bearer ${antigo.token}`)).toEqual({ id: antigo.id })
  })

  test('o token do aparelho não toma um worker de token próprio com o mesmo nome', async () => {
    const proprio = await criarWorker(admin, 'mac-1')
    const { token } = await criarAparelho(admin, 'mac', false)
    expect(await autenticarWorker(`Bearer ${token}.1`)).toBeNull()
    expect(await autenticarWorker(`Bearer ${proprio.token}`)).toEqual({ id: proprio.id })
  })

  test('só quem gerencia a configuração cria ou revoga; nome inválido ou repetido é recusado', async () => {
    await expect(criarAparelho(leitor, 'mac', true)).rejects.toThrow()
    await expect(criarAparelho(admin, 'Mac do Paulo', true)).rejects.toThrow('Nome do aparelho')
    await criarAparelho(admin, 'mac', true)
    await expect(criarAparelho(admin, 'mac', true)).rejects.toThrow('Já existe')
    await expect(revogarAparelho(leitor, 'mac')).rejects.toThrow()
    await expect(revogarAparelho(admin, 'vps')).rejects.toThrow('não existe')
  })
})

describe('portátil que dorme (espera de 15 min)', () => {
  test('o Mac volta em 10 min e segue; depois de 16 min sem sinal a reserva é obsoleta', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    await plano([etapa('a')])
    const t = tarefaDe(await pedirTarefa(`Bearer ${token}.1`, AGORA))!
    const mac = (await autenticarWorker(`Bearer ${token}.1`))!.id

    expect(await sinalizar(mac, t.execucaoId, t.geracao, depois(10))).toBe('renovado')
    expect(await sinalizar(mac, t.execucaoId, t.geracao, depois(26))).toBe('obsoleto')
  })

  test('a tarefa do Mac só passa para outro aparelho depois da espera, e aí o Mac não a retoma', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    const fixo = (await criarWorker(admin, 'oficina-1')).id
    await plano([etapa('a')])
    const t = tarefaDe(await pedirTarefa(`Bearer ${token}.1`, AGORA))!
    const mac = (await autenticarWorker(`Bearer ${token}.1`))!.id

    expect(await pegarTarefa(fixo, depois(10))).toBeNull()
    const reconciliar = await pegarTarefa(fixo, depois(16))
    expect(reconciliar).toMatchObject({
      execucaoId: t.execucaoId,
      tipo: 'reconciliar',
      geracao: t.geracao + 1,
    })
    expect(await sinalizar(mac, t.execucaoId, t.geracao, depois(17))).toBe('obsoleto')
  })

  test('o Mac que reiniciou recebe a própria tarefa de volta sem esperar os 15 min', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    await plano([etapa('a')])
    const t = tarefaDe(await pedirTarefa(`Bearer ${token}.1`, AGORA))!

    const deVolta = tarefaDe(await pedirTarefa(`Bearer ${token}.1`, depois(5)))
    expect(deVolta).toMatchObject({ execucaoId: t.execucaoId, tipo: 'reconciliar' })
  })

  test('aparelho fixo continua com 2 min: sem folga no sinal nem na reatribuição', async () => {
    const { token } = await criarAparelho(admin, 'vps', false)
    const outro = (await criarWorker(admin, 'oficina-1')).id
    await plano([etapa('a'), etapa('b')])
    const a = tarefaDe(await pedirTarefa(`Bearer ${token}.1`, AGORA))!
    const b = tarefaDe(await pedirTarefa(`Bearer ${token}.2`, AGORA))!
    const vps1 = (await autenticarWorker(`Bearer ${token}.1`))!.id

    expect(await sinalizar(vps1, a.execucaoId, a.geracao, depois(3))).toBe('obsoleto')
    const reconciliar = await pegarTarefa(outro, depois(3))
    expect(reconciliar?.tipo).toBe('reconciliar')
    expect([a.execucaoId, b.execucaoId]).toContain(reconciliar?.execucaoId)
  })
})

describe('login do aparelho serve a todos os workers dele', () => {
  test('dois workers de caixa declaram a mesma conta e cada um recebe uma etapa nela', async () => {
    const { token } = await criarAparelho(admin, 'mac', true)
    await plano([etapa('a'), etapa('b')])
    const pedir = (vaga: number) =>
      pedirTarefa(`Bearer ${token}.${vaga}`, AGORA, null, null, 'fabrica', 'caixa')

    const um = tarefaDe(await pedir(1))
    const dois = tarefaDe(await pedir(2))

    expect(um?.conta).toBe('fabrica')
    expect(dois?.conta).toBe('fabrica')
    expect(dois?.execucaoId).not.toBe(um?.execucaoId)
  })

  test('sem a caixa, a conta repetida continua só com o worker mais antigo', async () => {
    const a = await criarWorker(admin, 'oficina-1')
    const b = await criarWorker(admin, 'oficina-2')
    await plano([etapa('a'), etapa('b')])
    const pedir = (token: string) => pedirTarefa(`Bearer ${token}`, AGORA, null, null, 'fabrica')

    expect(tarefaDe(await pedir(a.token))?.conta).toBe('fabrica')
    expect(tarefaDe(await pedir(b.token))).toBeNull()
  })
})
