import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { aplicarOrcamentos } from '@/modules/fabrica-operacao/orcamento-service'
import {
  aprovarRevisao,
  proporRevisao,
  registrarPlanoAprovado,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-05T15:00:00.000Z')
let etapaId: string
let repositorioId: string
let demandaId: string
let admin: Sujeito

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-orcamento@local.test',
    nome: 'Admin Orçamento',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })
  const repo = await db.repositorioGitHub.create({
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
  repositorioId = repo.id
  const demanda = await db.demanda.create({
    data: {
      projetoId: projeto.id,
      repositorioId: repo.id,
      titulo: 'Orçamento',
      nivel: 'VAI_SOZINHO',
      temTela: false,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as never,
      etapaAtual: 'recebida',
    } as never,
  })
  demandaId = demanda.id
  await registrarPlanoAprovado(admin, {
    demandaId: demanda.id,
    conteudo: { o: 1 },
    etapas: [
      {
        chave: 'a',
        tipo: 'implementacao',
        papel: 'engenheiro',
        instrucoes: 'Faça a.',
        verificacao: 'pnpm test',
        repositorioId: repo.id,
        arquivos: ['src/**'],
        dependeDe: [],
        prioridade: 0,
      },
    ],
  })
  etapaId = (await db.etapaOperacional.findFirstOrThrow()).id
  // o orçamento conta desde a criação da etapa; o relógio dos testes é fixo e anterior ao de verdade
  await db.etapaOperacional.update({
    where: { id: etapaId },
    data: { orcamentoDesde: new Date(0) },
  })
})

afterAll(async () => {
  await db.$disconnect()
})

async function execucoes(
  n: number,
  resultado: object = { tipo: 'falha_tecnica', motivo: 'teste vermelho' },
) {
  const base = await db.execucaoOperacional.count({ where: { etapaId } })
  for (let i = 0; i < n; i++) {
    await db.execucaoOperacional.create({
      data: {
        etapaId,
        tentativa: base + i + 1,
        papel: 'engenheiro',
        finalidade: i % 2 === 0 ? 'executar' : 'verificar',
        iniciadaEm: new Date(AGORA.getTime() - 60_000),
        encerradaEm: AGORA,
        resultado,
      },
    })
  }
}

const etapa = () => db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })

describe('aplicarOrcamentos (F3)', () => {
  test('7 execuções não bloqueiam; 8 bloqueiam com o primeiro motivo', async () => {
    await execucoes(7)
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    await execucoes(1)
    expect(await aplicarOrcamentos(AGORA)).toBe(1)
    const e = await etapa()
    expect(e.estado).toBe('bloqueada')
    expect(e.motivo).toMatch(/^orçamento estourado: 8 execuções/)
    expect(await aplicarOrcamentos(AGORA)).toBe(0) // não repete
  })

  test('etapa já refeita recebe o segundo motivo', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { replanejadaPorOrcamento: true },
    })
    await execucoes(8)
    await aplicarOrcamentos(AGORA)
    expect((await etapa()).motivo).toMatch(/^parte que não sai: 8 execuções/)
  })

  test('falha de ambiente não conta', async () => {
    await execucoes(10, {
      tipo: 'falha_tecnica',
      motivo: 'a verificação estourou o tempo (código 124)',
    })
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
  })

  test('a etapa que estoura sai da fila do main', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: {
        estado: 'aguardando_gates',
        prUrl: 'https://github.com/exemplo/flow/pull/7',
        headSha: 'a'.repeat(40),
      },
    })
    const item = await db.itemDaFila.create({
      data: {
        repositorioId,
        prNumero: 7,
        prUrl: 'https://github.com/exemplo/flow/pull/7',
        etapaId,
        headSha: 'a'.repeat(40),
        estado: 'na_vez',
      },
    })
    await execucoes(8)
    await aplicarOrcamentos(AGORA)
    expect((await db.itemDaFila.findUniqueOrThrow({ where: { id: item.id } })).estado).toBe(
      'cancelado',
    )
  })
})

describe('trava de código: a Fábrica refaz a parte antes de chamar o dono', () => {
  const bloquear = (motivo: string, extra: object = {}) =>
    db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'bloqueada', motivo, ...extra },
    })
  const motivoAtual = async () =>
    (await db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })).motivo

  test('a trava de código ganha o motivo do orçamento e guarda o motivo original', async () => {
    await bloquear('a correção não mudou nada no PR')
    expect(await aplicarOrcamentos(AGORA)).toBe(1)
    const motivo = await motivoAtual()
    expect(motivo).toMatch(/^orçamento estourado:/)
    expect(motivo).toContain('a correção não mudou nada no PR')
    // idempotente: no ciclo seguinte não mexe de novo
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    expect(await motivoAtual()).toBe(motivo)
  })

  test('a parte já refeita vai ao dono com o motivo que tem', async () => {
    await bloquear('verificação falhou 3 vezes: exit 1', { replanejadaPorOrcamento: true })
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    expect(await motivoAtual()).toBe('verificação falhou 3 vezes: exit 1')
  })

  test('demanda encerrada fica como está', async () => {
    await bloquear('a correção não mudou nada no PR')
    await db.demanda.update({ where: { id: demandaId }, data: { encerrada: 'descartada' } })
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    expect(await motivoAtual()).toBe('a correção não mudou nada no PR')
  })

  test('etapa de revisão que não é a aprovada fica como está', async () => {
    await bloquear('a correção não mudou nada no PR')
    await db.revisaoDoPlano.updateMany({ data: { estado: 'substituida' } })
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    expect(await motivoAtual()).toBe('a correção não mudou nada no PR')
  })

  test('trava de configuração vista pelo resultado da última execução fica como está', async () => {
    await bloquear('falhou 3 vezes')
    await execucoes(1, { tipo: 'erro_de_configuracao', motivo: 'sem conta para rodar' })
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    expect(await motivoAtual()).toBe('falhou 3 vezes')
  })

  test('duas travas de código no mesmo plano: uma por vez, a mais antiga primeiro', async () => {
    const primeira = await etapa()
    const segunda = await db.etapaOperacional.create({
      data: {
        revisaoId: primeira.revisaoId,
        chave: 'b',
        tipo: 'implementacao',
        papel: 'engenheiro',
        instrucoes: 'Faça b.',
        verificacao: 'pnpm test',
        repositorioId,
        arquivos: ['docs/**'],
        dependeDe: [],
        estado: 'bloqueada',
        motivo: 'revisão falhou 3 vezes: sem veredito',
      },
    })
    await bloquear('a correção não mudou nada no PR')
    // a segunda bloqueou antes
    await db.etapaOperacional.update({
      where: { id: segunda.id },
      data: { atualizadaEm: new Date(Date.now() - 60_000) },
    })
    expect(await aplicarOrcamentos(AGORA)).toBe(1)
    const motivoDaSegunda = async () =>
      (await db.etapaOperacional.findUniqueOrThrow({ where: { id: segunda.id } })).motivo
    expect(await motivoDaSegunda()).toMatch(/^orçamento estourado:/)
    expect(await motivoAtual()).toBe('a correção não mudou nada no PR')
    // enquanto a primeira parte não é refeita, a outra espera a vez
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    expect(await motivoAtual()).toBe('a correção não mudou nada no PR')
    // refeita a primeira (a aprovação cancela a etapa velha), a outra entra
    await db.etapaOperacional.update({ where: { id: segunda.id }, data: { estado: 'cancelada' } })
    expect(await aplicarOrcamentos(AGORA)).toBe(1)
    expect(await motivoAtual()).toMatch(/^orçamento estourado:/)
  })

  test('o PR de sessão (etapa externa) travado por código fica como está: o agente nunca roda nele', async () => {
    await bloquear('verificação falhou 3 vezes: exit 1', { externa: true })
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    expect(await motivoAtual()).toBe('verificação falhou 3 vezes: exit 1')
  })

  test('motivo longo com emoji na borda do corte não quebra o evento', async () => {
    await bloquear(`${'a'.repeat(599)}😀 fim`)
    expect(await aplicarOrcamentos(AGORA)).toBe(1)
    expect(await motivoAtual()).toMatch(/^orçamento estourado:/)
  })

  test.each([
    'toca arquivos protegidos: .env',
    'a máquina falhou 10 vezes seguidas na verificação: a verificação estourou o tempo (código 124)',
    'parte que não sai: 8 execuções em 1.0 h depois de refazer o plano',
    'orçamento da chave esgotado',
  ])('decisão, máquina e configuração ficam como estão: %s', async (motivo) => {
    await bloquear(motivo)
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
    expect(await motivoAtual()).toBe(motivo)
  })
})

describe('versão que refaz a parte estourada (F3)', () => {
  test('a etapa velha é cancelada e as novas nascem marcadas', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: {
        estado: 'bloqueada',
        motivo:
          'orçamento estourado: 8 execuções em 2.0 h; a Fábrica vai refazer o plano desta parte',
      },
    })
    const etapa = (chave: string) => ({
      chave,
      tipo: 'implementacao',
      papel: 'engenheiro',
      instrucoes: `Faça ${chave}.`,
      verificacao: 'pnpm test',
      repositorioId,
      arquivos: [`src/${chave}/**`],
      dependeDe: [],
      prioridade: 0,
    })
    const r = await proporRevisao({
      demandaId,
      conteudo: { o: 2 },
      etapas: [etapa('a1'), etapa('a2')],
      origem: 'dono',
      motivo: 'orcamento',
    })
    await aprovarRevisao(admin, { revisaoId: r.revisaoId, hash: r.hash, semCritica: true })
    const velha = await db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })
    expect(velha).toMatchObject({ estado: 'cancelada', motivo: 'refeita pela versão 2 do plano' })
    const novas = await db.etapaOperacional.findMany({ where: { revisaoId: r.revisaoId } })
    expect(novas.map((n) => [n.chave, n.replanejadaPorOrcamento]).sort()).toEqual([
      ['a1', true],
      ['a2', true],
    ])
  })

  test('versão comum não marca nem cancela etapa bloqueada por outro motivo', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'bloqueada', motivo: 'humano: toca .env' },
    })
    const r = await proporRevisao({
      demandaId,
      conteudo: { o: 3 },
      etapas: [
        {
          chave: 'b',
          tipo: 'implementacao',
          papel: 'engenheiro',
          instrucoes: 'Faça b.',
          verificacao: 'pnpm test',
          repositorioId,
          arquivos: ['src/b/**'],
          dependeDe: [],
          prioridade: 0,
        },
      ],
      origem: 'dono',
    })
    await aprovarRevisao(admin, { revisaoId: r.revisaoId, hash: r.hash, semCritica: true })
    expect((await db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })).estado).toBe(
      'bloqueada',
    )
    const nova = await db.etapaOperacional.findFirstOrThrow({ where: { revisaoId: r.revisaoId } })
    expect(nova.replanejadaPorOrcamento).toBe(false)
  })
})

describe('revisão da F3', () => {
  test('execuções de antes do orçamento valer (deploy) não contam', async () => {
    await execucoes(10)
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { orcamentoDesde: new Date(AGORA.getTime() + 1000) },
    })
    expect(await aplicarOrcamentos(AGORA)).toBe(0)
  })

  test('a marca vem da aprovação que substitui a parte estourada, mesmo numa versão sem o motivo', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: {
        estado: 'bloqueada',
        motivo:
          'orçamento estourado: 8 execuções em 2.0 h; a Fábrica vai refazer o plano desta parte',
      },
    })
    const r = await proporRevisao({
      demandaId,
      conteudo: { o: 4 },
      etapas: [
        {
          chave: 'a',
          tipo: 'implementacao',
          papel: 'engenheiro',
          instrucoes: 'Faça a, menor.',
          verificacao: 'pnpm test',
          repositorioId,
          arquivos: ['src/a/**'],
          dependeDe: [],
          prioridade: 0,
        },
      ],
      origem: 'dono', // versão do ajuste do crítico: sem motivo 'orcamento'
    })
    await aprovarRevisao(admin, { revisaoId: r.revisaoId, hash: r.hash, semCritica: true })
    const nova = await db.etapaOperacional.findFirstOrThrow({ where: { revisaoId: r.revisaoId } })
    expect(nova.replanejadaPorOrcamento).toBe(true)
  })
})
