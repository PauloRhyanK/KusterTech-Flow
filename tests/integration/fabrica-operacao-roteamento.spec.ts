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

describe('roteamento (M5a)', () => {
  test('a execução registra quem executa; risco alto vai para o Opus', async () => {
    await plano('alto', [etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ etapaChave: 'a', modelo: 'opus' })
    const ex = await db.execucaoOperacional.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(ex).toMatchObject({ executor: 'claude', conta: 'fabrica', modelo: 'opus' })
  })

  test('risco baixo vai para o Sonnet', async () => {
    await plano('baixo', [etapa('a')])
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ modelo: 'sonnet' })
  })

  test('cota esgotada: nenhuma tarefa de agente até o horário de volta (nada troca de conta)', async () => {
    await plano('baixo', [etapa('a'), etapa('b')])
    const t = await pegarTarefa(w1, AGORA)
    await receberResultado(
      w1,
      {
        idExterno: 'lim-1',
        execucaoId: t!.execucaoId,
        geracao: t!.geracao,
        resultado: { tipo: 'limite_de_uso', retornoEm: depois(90).toISOString() },
      },
      AGORA,
    )
    expect(await pegarTarefa(w1, depois(1))).toBeNull()
    const volta = await pegarTarefa(w1, depois(91))
    expect(volta).not.toBeNull()
    expect(volta!.modelo).toBe('sonnet')
  })
})
