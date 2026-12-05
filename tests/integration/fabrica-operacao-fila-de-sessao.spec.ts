import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { avaliarEtapasEmGates } from '@/modules/fabrica-operacao/avaliador'
import { aplicarOrcamentos } from '@/modules/fabrica-operacao/orcamento-service'
import {
  criarWorker,
  pegarTarefa,
  registrarPlanoAprovado,
} from '@/modules/fabrica-operacao/service'
import type { FonteGitHub, PullRequestParaMerge, ResultadoDoMerge } from '@/modules/github/fonte'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-05T15:00:00.000Z')
const SHA = 'a'.repeat(40)
const MAIN = 'b'.repeat(40)
const PR_URL = 'https://github.com/exemplo/flow/pull/12'

let admin: Sujeito
let repositorioId: string
let projetoId: string
let workerId: string

class FonteFalsa {
  pr: PullRequestParaMerge | null = {
    repositorio: 'exemplo/flow',
    estado: 'ABERTO',
    head: SHA,
    base: 'main',
    arquivos: ['src/a.ts'],
    urlHtml: PR_URL,
  }
  merge: ResultadoDoMerge = { resultado: 'mergeado' }
  merges: { numero: number; head: string }[] = []
  fechados: { numero: number; comentario: string }[] = []
  main = MAIN
  async lerPullRequestParaMerge() {
    return this.pr
  }
  async listarChecks() {
    return []
  }
  async lerStatusCombinado() {
    return null
  }
  async lerCabecaDoBranchPadrao() {
    return { branch: 'main', sha: this.main }
  }
  async lerArquivoBinario() {
    return null
  }
  async comentarEFecharIssue(_ref: unknown, numero: number, comentario: string) {
    this.fechados.push({ numero, comentario })
    return { comentado: true as const, fechada: true }
  }
  async mergearPullRequest(_ref: unknown, numero: number, head: string) {
    this.merges.push({ numero, head })
    return this.merge
  }
}

const como = (f: FonteFalsa) => f as unknown as FonteGitHub

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-sessao@local.test',
    nome: 'Admin Sessão',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({
    data: { nome: 'Flow', nomeNormalizado: 'flow', motorPadrao: 'v2' } as never,
  })
  projetoId = projeto.id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9401),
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
  workerId = (await criarWorker(admin, 'oficina-1')).id
})

afterAll(async () => {
  await db.$disconnect()
})

/** Uma demanda com uma etapa de implementação comum (`src/**`). */
async function demandaComEtapa(titulo: string, chave = 'a') {
  const demanda = await db.demanda.create({
    data: {
      projetoId,
      repositorioId,
      titulo,
      nivel: 'VAI_SOZINHO',
      temTela: false,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as never,
      etapaAtual: 'recebida',
    } as never,
  })
  const { revisaoId } = await registrarPlanoAprovado(admin, {
    demandaId: demanda.id,
    conteudo: { o: 1 },
    etapas: [
      {
        chave,
        tipo: 'implementacao',
        papel: 'engenheiro',
        instrucoes: 'Faça a.',
        verificacao: 'pnpm test',
        repositorioId,
        arquivos: ['src/**'],
        dependeDe: [],
        prioridade: 0,
      },
    ],
  })
  return db.etapaOperacional.findFirstOrThrow({ where: { revisaoId } })
}

/** Etapa externa (PR de sessão) montada à mão, como a entrada pelo rótulo a deixa. */
async function externa(extra: Record<string, unknown> = {}) {
  const e = await demandaComEtapa('PR de sessão', 'pr-da-sessao')
  return db.etapaOperacional.update({
    where: { id: e.id },
    data: {
      externa: true,
      branch: 'feat/sessao',
      prUrl: PR_URL,
      headSha: SHA,
      arquivos: ['**'],
      estado: 'aguardando_gates',
      ...extra,
    },
  })
}

async function evidencia(etapaId: string, tipo: 'verificacao' | 'revisao', dados: object) {
  await db.evidenciaDaEtapa.create({ data: { etapaId, tipo, sha: SHA, dados } })
}

const ler = (id: string) => db.etapaOperacional.findUniqueOrThrow({ where: { id } })

describe('etapa externa (F2b)', () => {
  test('verificar e revisar levam a branch do PR', async () => {
    const e = await externa()
    const verificar = await pegarTarefa(workerId, AGORA)
    expect(verificar).toMatchObject({
      etapaId: e.id,
      finalidade: 'verificar',
      branch: 'feat/sessao',
    })
    await db.execucaoOperacional.updateMany({ data: { encerradaEm: AGORA } })
    await evidencia(e.id, 'verificacao', { codigo: 0 })
    const revisar = await pegarTarefa(workerId, AGORA)
    expect(revisar).toMatchObject({ etapaId: e.id, finalidade: 'revisar', branch: 'feat/sessao' })
  })

  test('a etapa da Fábrica não leva branch', async () => {
    const e = await demandaComEtapa('Comum')
    const t = await pegarTarefa(workerId, AGORA)
    expect(t).toMatchObject({ etapaId: e.id, finalidade: 'executar' })
    expect(t).not.toHaveProperty('branch')
  })

  test('a externa nunca recebe executar, nem pendente', async () => {
    await externa({ estado: 'pendente', headSha: null })
    expect(await pegarTarefa(workerId, AGORA)).toBeNull()
  })

  test('a externa em gates não ocupa o repositório inteiro', async () => {
    await externa({ headSha: null }) // sem head: nenhum gate a oferecer
    const comum = await demandaComEtapa('Comum')
    expect(await pegarTarefa(workerId, AGORA)).toMatchObject({
      etapaId: comum.id,
      finalidade: 'executar',
    })
  })

  test('corrigir na externa cancela com o motivo, e o PR não é fechado', async () => {
    const f = new FonteFalsa()
    const e = await externa()
    await evidencia(e.id, 'verificacao', { codigo: 1, saida: 'teste vermelho' })
    await avaliarEtapasEmGates(como(f), AGORA)
    const depois = await ler(e.id)
    expect(depois.estado).toBe('cancelada')
    expect(depois.motivo).toMatch(/^PR de sessão reprovado: verificação falhou \(código 1\)/)
    expect(depois.correcoes).toBe(0)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.fechados).toEqual([])
    expect(await pegarTarefa(workerId, AGORA)).toBeNull()
  })

  test('conflito com o main na externa cancela', async () => {
    const f = new FonteFalsa()
    const e = await externa()
    await evidencia(e.id, 'verificacao', {
      codigo: 1,
      saida: 'o PR tem conflito com o main nestes arquivos:\n- src/a.ts',
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await ler(e.id)).toMatchObject({
      estado: 'cancelada',
      motivo: 'PR de sessão reprovado: conflito com o main',
    })
  })

  test('aprovada, entra na fila como sessão e mergeia pela App', async () => {
    const f = new FonteFalsa()
    const e = await externa()
    await evidencia(e.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    await evidencia(e.id, 'revisao', { resultado: 'aprovado', achados: [] })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 12, head: SHA }])
    expect((await ler(e.id)).estado).toBe('mergeada')
    expect(await db.itemDaFila.findFirstOrThrow()).toMatchObject({
      origem: 'sessao',
      estado: 'mergeado',
    })
  })

  test('o orçamento ignora a externa', async () => {
    const e = await externa({ orcamentoDesde: new Date(0) })
    for (let i = 0; i < 10; i++) {
      await db.execucaoOperacional.create({
        data: {
          etapaId: e.id,
          tentativa: i + 1,
          papel: 'verificador',
          finalidade: 'verificar',
          iniciadaEm: new Date(AGORA.getTime() - 60_000),
          encerradaEm: AGORA,
          resultado: { tipo: 'falha_tecnica', motivo: 'x' },
        },
      })
    }
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    expect((await ler(e.id)).estado).toBe('aguardando_gates')
  })
})
