import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { obterPainelDeOperacao } from '@/modules/fabrica-operacao/queries'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import {
  criarWorker,
  registrarPlanoAprovado,
  type EtapaDoPlano,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-29T15:00:00.000Z')

let admin: Sujeito
let demandaId: string
let repositorioId: string
let w1: string
let token: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-operacao@local.test',
    nome: 'Admin Operação',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9101),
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
        titulo: 'Piloto',
        nivel: 'VAI_SOZINHO',
        temTela: false,
        origem: 'FLOW',
        etapas: MODELO_PADRAO as never,
        etapaAtual: 'recebida',
      } as never,
    })
  ).id
  const criado1 = await criarWorker(admin, 'oficina-1')
  w1 = criado1.id
  token = criado1.token
})

afterAll(async () => {
  await db.$disconnect()
})

const etapa = (chave: string): EtapaDoPlano => ({
  chave,
  tipo: 'implementacao',
  // papel livre, como nos planos reais: o perfil é o engenheiro
  papel: 'backend',
  instrucoes: `Faça ${chave}.`,
  verificacao: 'pnpm test',
  repositorioId,
  arquivos: [`src/${chave}/**`],
  dependeDe: [],
  prioridade: 0,
})

const pedir = (toolkit: string | null) =>
  pedirTarefa(`Bearer ${token}`, AGORA, null, toolkit) as Promise<{
    status: number
    corpo: { tarefa: { etapaChave: string } | null }
  }>

describe('toolkit por perfil (M4e)', () => {
  test('perfil sem ferramenta não recebe tarefa; tudo instalado recebe', async () => {
    await registrarPlanoAprovado(admin, {
      demandaId,
      conteudo: { objetivo: 'x' },
      etapas: [etapa('a')],
    })
    expect((await pedir('engenheiro:claude')).corpo.tarefa).toBeNull()
    expect((await pedir('manifesto:ilegivel')).corpo.tarefa).toBeNull()
    expect((await pedir('verificador:docker')).corpo.tarefa).toMatchObject({ etapaChave: 'a' })
  })

  test('worker antigo (sem cabeçalho) segue como antes', async () => {
    await registrarPlanoAprovado(admin, {
      demandaId,
      conteudo: { objetivo: 'x' },
      etapas: [etapa('a')],
    })
    expect((await pedir(null)).corpo.tarefa).toMatchObject({ etapaChave: 'a' })
  })

  test('a Operação mostra o que falta em cada máquina', async () => {
    await pedir('engenheiro:claude+git,verificador:docker')
    const painel = await obterPainelDeOperacao(admin, AGORA)
    expect(painel.maquinas.find((m) => m.nome === 'oficina-1')?.toolkit).toBe(
      'engenheiro: claude, git · verificador: docker',
    )
    await pedir('ok')
    expect((await obterPainelDeOperacao(admin, AGORA)).maquinas[0]?.toolkit).toBeNull()
    expect(w1).toBeTruthy()
  })
})
