import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  criarWorker,
  pegarTarefa,
  receberResultado,
  registrarPlanoAprovado,
  type EtapaDoPlano,
} from '@/modules/fabrica-operacao/service'
import { obterDesempenho } from '@/modules/fabrica-operacao/queries-do-desempenho'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

let admin: Sujeito
let demandaId: string
let repositorioId: string
let w1: string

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
})

afterAll(async () => {
  await db.$disconnect()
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

const plano = (risco: string, etapas: EtapaDoPlano[]) =>
  registrarPlanoAprovado(admin, {
    demandaId,
    conteudo: { objetivo: 'x', triagem: { risco } },
    etapas,
  })

describe('desempenho (M5d)', () => {
  test('a execução terminada aparece no painel com modelo, tipo, tokens e espera na fila', async () => {
    await plano('baixo', [etapa('a')])
    const tarefa = await pegarTarefa(w1, depois(4))
    await receberResultado(
      w1,
      {
        idExterno: 'des-1',
        execucaoId: tarefa!.execucaoId,
        geracao: tarefa!.geracao,
        resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/7' },
        tokens: 1234,
      },
      depois(10),
    )
    const d = await obterDesempenho(admin, 7, depois(20))
    expect(d.linhas).toEqual([
      expect.objectContaining({
        modelo: 'Sonnet',
        tipo: 'Implementação',
        quantas: 1,
        deuCerto: 1,
        tokens: 1234,
        tempoMs: 6 * 60_000,
      }),
    ])
    expect(d.esperaMs).not.toBeNull()
  })
})
