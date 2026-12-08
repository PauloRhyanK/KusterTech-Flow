import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { obterConsolidacao } from '@/modules/estudio/queries'
import {
  CONSENTIMENTO_DO_FORMULARIO,
  criarIdeia,
  criarIdeiaDaDemanda,
  IMAGEM_NO_FORMULARIO,
} from '@/modules/estudio/service'
import { limparBanco } from './banco-de-teste'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' || id === 'conhecimento' ? true : real.moduloAtivo(id),
  }
})

const anterior = process.env.FLOW_ARQUIVOS_DIR
let dir: string

const AGORA = new Date('2026-11-30T15:00:00.000Z')

let admin: Sujeito
let clinica: string
let portal: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-planejar-comigo-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-planejar@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  portal = (
    await db.projeto.create({
      data: {
        nome: 'Portal Exemplo',
        nomeNormalizado: 'portal exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

const entrada = (anexos: File[] = []) => ({
  projetoId: portal,
  titulo: 'Agenda online',
  descricao: 'Pacientes marcam pelo celular.',
  anexos,
  temTela: true,
  planejamentoPesado: false,
})

describe('Planejar comigo abre o Estúdio', () => {
  test('criarIdeiaDaDemanda leva título, descrição e escopo do projeto', async () => {
    const { ideiaId } = await criarIdeiaDaDemanda(admin, entrada(), AGORA)
    const ideia = await db.ideia.findUniqueOrThrow({
      where: { id: ideiaId },
      include: { mensagens: true },
    })
    expect(ideia).toMatchObject({
      titulo: 'Agenda online',
      origem: 'evolucao',
      estado: 'rascunho',
      projetoId: portal,
      clienteId: clinica,
      escopo: { conversa: true, clientes: [clinica], projetos: [portal], padroes: false },
      criadaPorId: admin.usuarioId,
    })
    expect(ideia.mensagens).toMatchObject([
      { autor: 'dono', texto: 'Agenda online\n\nPacientes marcam pelo celular.' },
    ])
    // nenhuma demanda nasce: ela sai do Estúdio, ao consolidar
    expect(await db.demanda.count()).toBe(0)
  })

  test('"Tem tela?" e planejamento pesado do formulário ficam na ideia', async () => {
    const { ideiaId } = await criarIdeiaDaDemanda(
      admin,
      { ...entrada(), temTela: false, planejamentoPesado: true },
      AGORA,
    )
    expect(await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).toMatchObject({
      temTela: false,
      planejamentoPesado: true,
    })
    expect((await obterConsolidacao(admin, ideiaId))?.temTela).toBe(false)
  })

  test('áudio do formulário vira material da ideia', async () => {
    // começo de um WebM (EBML): a assinatura confere com o tipo declarado
    const audio = new File(
      [new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), 'áudio falso'],
      'recado.webm',
      {
        type: 'audio/webm',
      },
    )
    const { ideiaId } = await criarIdeiaDaDemanda(admin, entrada([audio]), AGORA)
    expect(await db.materialDaIdeia.findMany({ where: { ideiaId } })).toMatchObject([
      { tipo: 'audio', titulo: 'recado.webm' },
    ])
    expect(await db.fonteDeConhecimento.findFirstOrThrow({ where: { ideiaId } })).toMatchObject({
      tipo: 'audio',
      consentimento: CONSENTIMENTO_DO_FORMULARIO,
    })
    // só a mensagem do título e dos detalhes: o anexo é material, não fala do dono
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId } })).toBe(1)
  })

  test('anexo que falha desfaz a ideia', async () => {
    const disfarcado = new File(['%PDF-1.7'], 'recado.webm', { type: 'audio/webm' })
    await expect(criarIdeiaDaDemanda(admin, entrada([disfarcado]), AGORA)).rejects.toThrow()
    expect(await db.ideia.count()).toBe(0)
  })

  test('"Quem faz o trabalho" do formulário fica na ideia', async () => {
    const { ideiaId } = await criarIdeiaDaDemanda(
      admin,
      { ...entrada(), modeloEscolhido: 'claude:opus' },
      AGORA,
    )
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).modeloEscolhido).toBe(
      'claude:opus',
    )
  })

  test('imagem é recusada com a mensagem', async () => {
    const imagem = new File([new Uint8Array([1, 2, 3])], 'caderno.png', { type: 'image/png' })
    await expect(criarIdeiaDaDemanda(admin, entrada([imagem]), AGORA)).rejects.toThrow(
      IMAGEM_NO_FORMULARIO,
    )
    expect(await db.ideia.count()).toBe(0)
  })

  test('projeto arquivado é recusado', async () => {
    await db.projeto.update({ where: { id: portal }, data: { arquivadoEm: AGORA } })
    await expect(criarIdeiaDaDemanda(admin, entrada(), AGORA)).rejects.toThrow(
      'Projeto não encontrado.',
    )
  })

  test('quem não gerencia não cria', async () => {
    const leitor: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: null }],
    }
    await expect(criarIdeiaDaDemanda(leitor, entrada(), AGORA)).rejects.toThrow()
    expect(await db.ideia.count()).toBe(0)
  })

  test('a folha de consolidar lista só projetos do motor novo, com repositório, do cliente da ideia', async () => {
    const repo = (projetoId: string, n: number) =>
      db.repositorioGitHub.create({
        data: {
          githubId: BigInt(8800 + n),
          instalacaoId: BigInt(1),
          nomeCompleto: `exemplo/r-${n}`,
          urlHtml: `https://github.com/exemplo/r-${n}`,
          privado: false,
          projetoId,
          vinculadoEm: AGORA,
          catalogadoEm: AGORA,
        } as never,
      })
    await repo(portal, 1)
    const legado = await db.projeto.create({
      data: {
        nome: 'Legado Exemplo',
        nomeNormalizado: 'legado exemplo',
        motorPadrao: 'legado',
        clientes: { create: { clienteId: clinica } },
      },
    })
    await repo(legado.id, 2)
    const loja = await db.cliente.create({
      data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' },
    })
    const vitrine = await db.projeto.create({
      data: {
        nome: 'Vitrine Exemplo',
        nomeNormalizado: 'vitrine exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: loja.id } },
      },
    })
    await repo(vitrine.id, 3)
    const { ideiaId } = await criarIdeia(
      admin,
      { origem: 'ideia', texto: 'Agenda online', clienteId: clinica },
      AGORA,
    )
    expect(await obterConsolidacao(admin, ideiaId)).toEqual({
      demandaId: null,
      tituloPadrao: 'Agenda online',
      temTela: null,
      projetoDaIdeia: null,
      projetos: [
        {
          id: portal,
          nome: 'Portal Exemplo',
          repositorios: [{ id: expect.any(String), nome: 'exemplo/r-1' }],
        },
      ],
      // sem canvas, a folha não tem "Telas desta demanda" (E10)
      telas: null,
    })
  })

  test('ideia sem cliente: a folha lista só projetos de todos os clientes marcados no escopo', async () => {
    const repo = (projetoId: string, n: number) =>
      db.repositorioGitHub.create({
        data: {
          githubId: BigInt(8900 + n),
          instalacaoId: BigInt(1),
          nomeCompleto: `exemplo/s-${n}`,
          urlHtml: `https://github.com/exemplo/s-${n}`,
          privado: false,
          projetoId,
          vinculadoEm: AGORA,
          catalogadoEm: AGORA,
        } as never,
      })
    await repo(portal, 1)
    const loja = await db.cliente.create({
      data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' },
    })
    const vitrine = await db.projeto.create({
      data: {
        nome: 'Vitrine Exemplo',
        nomeNormalizado: 'vitrine exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: loja.id } },
      },
    })
    await repo(vitrine.id, 2)
    const { ideiaId } = await criarIdeia(admin, { origem: 'ideia', texto: 'Agenda' }, AGORA)
    await db.ideia.update({
      where: { id: ideiaId },
      data: { escopo: { conversa: true, clientes: [clinica], projetos: [], padroes: false } },
    })
    const dados = await obterConsolidacao(admin, ideiaId)
    expect(dados?.projetos.map((p) => p.nome)).toEqual(['Portal Exemplo'])
  })
})
