import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { abrirDemanda, aprovarDesenho, pedirAjuste } from '@/modules/demandas/service'
import {
  guardarDesenhoDaExecucao,
  pegarTarefa,
  receberResultado,
  registrarPlanoAprovado,
  criarWorker,
} from '@/modules/fabrica-operacao/service'
import { sincronizarDemandasV2 } from '@/modules/fabrica-operacao/sincronizacao'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-29T15:00:00.000Z')
const anterior = process.env.FLOW_ARQUIVOS_DIR

let admin: Sujeito
let projetoId: string
let repositorioId: string
let w1: string
let dir: string

beforeEach(async () => {
  await limparBanco()
  dir = await mkdtemp(join(tmpdir(), 'flow-desenho-v2-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  const u = await criarUsuario({
    email: 'admin-desenho@local.test',
    nome: 'Admin Desenho',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetoId = (
    await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow', motorPadrao: 'v2' } })
  ).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9401),
        instalacaoId: BigInt(1),
        nomeCompleto: 'PauloRhyanK/KusterTech-Flow',
        urlHtml: 'https://github.com/PauloRhyanK/KusterTech-Flow',
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  w1 = (await criarWorker(admin, 'oficina-1')).id
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

async function demandaComTela() {
  const { id } = await db.$transaction((tx) =>
    abrirDemanda(
      tx,
      {
        projetoId,
        repositorioId,
        titulo: 'Tela de custos',
        descricao: null,
        tipo: 'ajuste',
        nivel: 'aprovar_desenho',
        temTela: true,
        origem: 'flow',
        usuarioId: admin.usuarioId,
      },
      AGORA,
    ),
  )
  await registrarPlanoAprovado(admin, {
    demandaId: id,
    conteudo: { objetivo: 'Tela de custos', triagem: { risco: 'baixo', mexeEm: 'custos' } },
    etapas: [
      {
        chave: 'desenho',
        tipo: 'desenho',
        papel: 'designer',
        instrucoes: 'Desenhe a tela de custos.',
        verificacao: '',
        repositorioId,
        arquivos: [],
        dependeDe: [],
        prioridade: 0,
      },
      {
        chave: 'pagina',
        tipo: 'implementacao',
        papel: 'frontend',
        instrucoes: 'Faça a página.',
        verificacao: 'pnpm test',
        repositorioId,
        arquivos: ['src/custos/**'],
        dependeDe: ['desenho'],
        prioridade: 0,
      },
    ],
  })
  return id
}

const demanda = (id: string) =>
  db.demanda.findUniqueOrThrow({
    where: { id },
    select: { etapaAtual: true, espera: true, versaoDoDesenho: true, desenhoAprovado: true },
  })

let envios = 0
async function entregarDesenho(html = '<!doctype html><h1>Custos</h1>') {
  const t = await pegarTarefa(w1, AGORA)
  expect(t).toMatchObject({ tipoDaEtapa: 'desenho' })
  const g = await guardarDesenhoDaExecucao(w1, t!.execucaoId, html)
  expect(g).not.toBeNull()
  expect(
    await receberResultado(
      w1,
      {
        idExterno: `d-${++envios}`,
        execucaoId: t!.execucaoId,
        geracao: t!.geracao,
        resultado: { tipo: 'desenho', arquivoId: g!.arquivoId },
      },
      AGORA,
    ),
  ).toBe('aplicado')
  return t!
}

describe('etapa de desenho (M4f)', () => {
  test('desenho vai à demanda, o dono aprova na página e o código é liberado', async () => {
    const id = await demandaComTela()
    await sincronizarDemandasV2(AGORA)
    expect((await demanda(id)).etapaAtual).toBe('desenho')

    await entregarDesenho()
    // sem a aprovação do desenho, o código não começa
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    await sincronizarDemandasV2(AGORA)
    expect(await demanda(id)).toMatchObject({ espera: 'aprovar_desenho', versaoDoDesenho: 1 })

    await aprovarDesenho(admin, id, 1)
    await sincronizarDemandasV2(AGORA)
    const etapa = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'desenho' } })
    expect(etapa.estado).toBe('concluida')
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ etapaChave: 'pagina' })
  })

  test('ajuste pedido volta ao agente com o texto do dono e gera nova versão', async () => {
    const id = await demandaComTela()
    await sincronizarDemandasV2(AGORA)
    await entregarDesenho()
    await sincronizarDemandasV2(AGORA)
    await pedirAjuste(admin, id, 1, 'Botão maior')
    await sincronizarDemandasV2(AGORA)
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ tipoDaEtapa: 'desenho', correcao: 'Botão maior' })
  })

  test('desenho recusado pela demanda (arquivo apagado) volta ao agente, sem parar a sincronização', async () => {
    await demandaComTela()
    await sincronizarDemandasV2(AGORA)
    const t = await entregarDesenho()
    await db.arquivoDaDemanda.update({ where: { id: t.execucaoId }, data: { apagadoEm: AGORA } })
    await sincronizarDemandasV2(AGORA)
    const etapa = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'desenho' } })
    expect(etapa).toMatchObject({ estado: 'pendente', arquivoId: null, falhasTecnicas: 1 })
    expect(etapa.motivo).toMatch(/recusou o desenho/)
  })

  test('desenho de outra execução ou de etapa de código não é guardado', async () => {
    await demandaComTela()
    await sincronizarDemandasV2(AGORA)
    const t = await pegarTarefa(w1, AGORA)
    const w2 = (await criarWorker(admin, 'oficina-2')).id
    expect(await guardarDesenhoDaExecucao(w2, t!.execucaoId, '<h1>x</h1>')).toBeNull()
  })

  test('plano de demanda com tela sem etapa de desenho é recusado', async () => {
    const { id } = await db.$transaction((tx) =>
      abrirDemanda(
        tx,
        {
          projetoId,
          repositorioId,
          titulo: 'Outra tela',
          descricao: null,
          tipo: 'ajuste',
          nivel: 'aprovar_desenho',
          temTela: true,
          origem: 'flow',
          usuarioId: admin.usuarioId,
        },
        AGORA,
      ),
    )
    await expect(
      registrarPlanoAprovado(admin, {
        demandaId: id,
        conteudo: { objetivo: 'x' },
        etapas: [
          {
            chave: 'pagina',
            tipo: 'implementacao',
            papel: 'frontend',
            instrucoes: 'Faça.',
            verificacao: 'pnpm test',
            repositorioId,
            arquivos: ['src/x/**'],
            dependeDe: [],
            prioridade: 0,
          },
        ],
      }),
    ).rejects.toThrow(/desenho/)
  })
})
