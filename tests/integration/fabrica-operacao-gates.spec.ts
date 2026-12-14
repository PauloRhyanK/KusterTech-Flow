import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  avaliarEtapasEmGates,
  devolverOsParadosEmConflito,
  devolverPrEmConflito,
} from '@/modules/fabrica-operacao/avaliador'
import { PEDIDO_DO_CONFLITO } from '@/modules/fabrica-operacao/etapas'
import { registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import type { FonteGitHub, PullRequestParaMerge, ResultadoDoMerge } from '@/modules/github/fonte'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-28T15:00:00.000Z')
const SHA = 'a'.repeat(40)
const NOVO = 'c'.repeat(40)
const PR_URL = 'https://github.com/exemplo/flow/pull/7'

let admin: Sujeito
let etapaId: string

class FonteFalsa {
  pr: PullRequestParaMerge | null = {
    repositorio: 'exemplo/flow',
    estado: 'ABERTO',
    head: SHA,
    base: 'main',
    arquivos: ['src/a.ts'],
    urlHtml: PR_URL,
  }
  checks: { status: string; conclusao: string | null }[] = []
  merge: ResultadoDoMerge = { resultado: 'mergeado' }
  merges: { numero: number; head: string }[] = []
  conflitaAoMergear = false
  /** PRs por número (fila do main com dois PRs); sem entrada, o `pr` de sempre. */
  prs: Record<number, PullRequestParaMerge> = {}
  async lerPullRequestParaMerge(_ref: unknown, numero: number) {
    return this.prs[numero] ?? this.pr
  }
  async listarChecks() {
    return this.checks
  }
  async lerStatusCombinado() {
    return null
  }
  /** package.json por sha (E14b): base = branch padrão. */
  pacotes: Record<string, string | null> = {}
  main = 'b'.repeat(40)
  leiturasDaBase = 0
  async lerCabecaDoBranchPadrao() {
    this.leiturasDaBase++
    return { branch: 'main', sha: this.main }
  }
  async lerArquivoBinario(_ref: unknown, _caminho: string, sha: string) {
    const t = this.pacotes[sha]
    return t === undefined || t === null ? null : new TextEncoder().encode(t)
  }
  fechados: { numero: number; comentario: string }[] = []
  async comentarEFecharIssue(_ref: unknown, numero: number, comentario: string) {
    this.fechados.push({ numero, comentario })
    return { comentado: true as const, fechada: true }
  }
  async mergearPullRequest(_ref: unknown, numero: number, head: string) {
    this.merges.push({ numero, head })
    if (this.pr && this.conflitaAoMergear) this.pr.emConflito = true
    return this.merge
  }
}

const fonte = () => new FonteFalsa()
const como = (f: FonteFalsa) => f as unknown as FonteGitHub

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-gates@local.test',
    nome: 'Admin Gates',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })
  const repo = await db.repositorioGitHub.create({
    data: {
      githubId: BigInt(9201),
      instalacaoId: BigInt(1),
      nomeCompleto: 'exemplo/flow',
      urlHtml: 'https://github.com/exemplo/flow',
      privado: false,
      projetoId: projeto.id,
      vinculadoEm: AGORA,
      catalogadoEm: AGORA,
    } as never,
  })
  const demanda = await db.demanda.create({
    data: {
      projetoId: projeto.id,
      repositorioId: repo.id,
      titulo: 'Piloto',
      nivel: 'VAI_SOZINHO',
      temTela: false,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as never,
      etapaAtual: 'recebida',
    } as never,
  })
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
  etapaId = (
    await db.etapaOperacional.update({
      where: {
        revisaoId_chave: { revisaoId: (await db.revisaoDoPlano.findFirstOrThrow()).id, chave: 'a' },
      },
      data: { estado: 'aguardando_gates', prUrl: PR_URL, headSha: SHA },
    })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

async function evidencias(
  verificacao: number | null,
  revisao: 'aprovado' | 'correcoes' | null,
  sha = SHA,
  saida?: string,
) {
  if (verificacao !== null) {
    await db.evidenciaDaEtapa.create({
      data: {
        etapaId,
        tipo: 'verificacao',
        sha,
        dados: { codigo: verificacao, ...(saida ? { saida } : {}) },
      },
    })
  }
  if (revisao !== null) {
    await db.evidenciaDaEtapa.create({
      data: {
        etapaId,
        tipo: 'revisao',
        sha,
        dados: { resultado: revisao, achados: [{ arquivo: 'src/a.ts', motivo: 'falta teste' }] },
      },
    })
  }
}

const etapa = () => db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })

/** Uma execução do agente na etapa (cada volta aos gates vem de uma). */
async function rodouOAgente() {
  const tentativa = (await db.execucaoOperacional.count({ where: { etapaId } })) + 1
  await db.execucaoOperacional.create({
    data: { etapaId, tentativa, papel: 'engenheiro', finalidade: 'executar', encerradaEm: AGORA },
  })
}

describe('sem verificação por PR (D86)', () => {
  afterEach(() => vi.unstubAllEnvs())

  test('revisão aprovada mergeia sem evidência de verificação', async () => {
    vi.stubEnv('FABRICA_VERIFICACAO_POR_PR', '')
    const f = fonte()
    await evidencias(null, 'aprovado')
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 7, head: SHA }])
    expect((await etapa()).estado).toBe('mergeada')
  })

  test('revisão que pede correções devolve ao agente e amplia o alcance', async () => {
    vi.stubEnv('FABRICA_VERIFICACAO_POR_PR', '')
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { arquivos: ['src/tela/**'] },
    })
    await evidencias(null, 'correcoes')
    await avaliarEtapasEmGates(como(fonte()), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'pendente',
      correcoes: 1,
      arquivos: ['src/tela/**', 'src/a.ts'],
    })
  })

  test('sem revisão ainda: espera', async () => {
    vi.stubEnv('FABRICA_VERIFICACAO_POR_PR', '')
    const f = fonte()
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([])
    expect((await etapa()).estado).toBe('aguardando_gates')
  })
})

describe('avaliarEtapasEmGates', () => {
  test('sem fonte do GitHub não faz nada', async () => {
    expect(await avaliarEtapasEmGates(null, AGORA)).toEqual({ avaliadas: 0, mergeadas: 0 })
  })

  test('faltando evidência aguarda sem mergear', async () => {
    const f = fonte()
    await evidencias(0, null)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([])
    expect((await etapa()).estado).toBe('aguardando_gates')
  })

  test('tudo verde mergeia pelo SHA e confirma a etapa', async () => {
    const f = fonte()
    await evidencias(0, 'aprovado')
    expect(await avaliarEtapasEmGates(como(f), AGORA)).toEqual({ avaliadas: 1, mergeadas: 1 })
    expect(f.merges).toEqual([{ numero: 7, head: SHA }])
    expect((await etapa()).estado).toBe('mergeada')
    expect(await db.eventoOperacional.count({ where: { tipo: 'gate_mergeado' } })).toBe(1)
  })

  test('mudança pendente que redefine a etapa segura o merge até a nova aprovação', async () => {
    const f = fonte()
    await evidencias(0, 'aprovado')
    const aprovada = await db.revisaoDoPlano.findFirstOrThrow()
    const etapaA = await etapa()
    const definicao = (verificacao: string) => ({
      chave: 'a',
      tipo: 'implementacao',
      papel: 'engenheiro',
      instrucoes: 'Faça a.',
      verificacao,
      repositorioId: etapaA.repositorioId,
      arquivos: ['src/**'],
      dependeDe: [],
      prioridade: 0,
    })
    const pendente = await db.revisaoDoPlano.create({
      data: {
        planoId: aprovada.planoId,
        numero: 2,
        conteudo: { o: 2 },
        hash: 'h2',
        estado: 'criticada',
        etapasPropostas: [definicao('pnpm test:integration')],
      },
    })
    // o PR já estava na vez quando a versão pendente apareceu: ele sai da fila e não segura o repositório
    const naVez = await db.itemDaFila.create({
      data: {
        repositorioId: etapaA.repositorioId,
        prNumero: 7,
        prUrl: PR_URL,
        etapaId,
        headSha: SHA,
        estado: 'na_vez',
      },
    })
    expect(await avaliarEtapasEmGates(como(f), AGORA)).toEqual({ avaliadas: 1, mergeadas: 0 })
    expect(f.merges).toEqual([])
    expect((await etapa()).estado).toBe('aguardando_gates')
    expect((await db.itemDaFila.findUniqueOrThrow({ where: { id: naVez.id } })).estado).toBe(
      'cancelado',
    )
    // a versão pendente que não mexe na etapa não segura
    await db.revisaoDoPlano.update({
      where: { id: pendente.id },
      data: { etapasPropostas: [definicao('pnpm test')] },
    })
    expect(await avaliarEtapasEmGates(como(f), AGORA)).toEqual({ avaliadas: 1, mergeadas: 1 })
  })

  test('versão aprovada depois que tirou ou refez a etapa: o PR antigo não entra e a etapa trava', async () => {
    const f = fonte()
    await evidencias(0, 'aprovado')
    const v1 = await db.revisaoDoPlano.findFirstOrThrow()
    await db.revisaoDoPlano.create({
      data: {
        planoId: v1.planoId,
        numero: 2,
        conteudo: { o: 2 },
        hash: 'h2',
        estado: 'aprovada',
        aprovadaEm: AGORA,
        etapasPropostas: [],
      },
    })
    expect(await avaliarEtapasEmGates(como(f), AGORA)).toEqual({ avaliadas: 1, mergeadas: 0 })
    expect(f.merges).toEqual([])
    expect(await etapa()).toMatchObject({
      estado: 'bloqueada',
      motivo: expect.stringMatching(/versão 2/),
    })
  })

  test('revisão que aponta arquivo fora do alcance amplia o alcance da etapa', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { arquivos: ['src/tela/**'] },
    })
    await evidencias(0, 'correcoes')
    await avaliarEtapasEmGates(como(fonte()), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'pendente',
      correcoes: 1,
      arquivos: ['src/tela/**', 'src/a.ts'],
      pedidoDeCorrecao: expect.stringMatching(/src\/a\.ts/),
    })
    const evento = await db.eventoOperacional.findFirstOrThrow({ where: { tipo: 'gate_corrigir' } })
    expect(evento.dados).toMatchObject({ alcanceAmpliado: ['src/a.ts'] })
  })

  test('verificação vermelha não mexe no alcance', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { arquivos: ['src/tela/**'] },
    })
    await evidencias(1, 'correcoes')
    await avaliarEtapasEmGates(como(fonte()), AGORA)
    expect(await etapa()).toMatchObject({ estado: 'pendente', arquivos: ['src/tela/**'] })
  })

  test('head novo grava o SHA e não usa evidência antiga', async () => {
    const f = fonte()
    f.pr!.head = NOVO
    await evidencias(0, 'aprovado')
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([])
    expect((await etapa()).headSha).toBe(NOVO)
  })

  test('GitHub diz que o head mudou: espera o próximo ciclo', async () => {
    const f = fonte()
    f.merge = { resultado: 'recusado', motivo: 'head_mudou' }
    await evidencias(0, 'aprovado')
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await etapa()).estado).toBe('aguardando_gates')
  })

  test('conflito com a base volta ao agente sem gastar correção e trava na 3ª', async () => {
    const f = fonte()
    f.merge = { resultado: 'recusado', motivo: 'nao_mergeavel' }
    f.conflitaAoMergear = true
    await evidencias(0, 'aprovado')
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'pendente',
      correcoes: 0,
      falhasTecnicas: 1,
      motivo: expect.stringMatching(/conflito com a base/),
      pedidoDeCorrecao: expect.stringMatching(/conflito com a base/),
    })
    await db.etapaOperacional.update({
      where: { id: etapaId },
      // F3: o teto antigo (3) virou de segurança (50); o orçamento é quem para antes
      data: { estado: 'aguardando_gates', falhasTecnicas: 49 },
    })
    await rodouOAgente()
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'bloqueada',
      motivo: expect.stringMatching(/recusou o merge/),
    })
  })

  test('PR mergeado fora confirma; PR fechado bloqueia; PR sumido bloqueia', async () => {
    const f = fonte()
    f.pr!.estado = 'MERGEADO'
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await etapa()).estado).toBe('mergeada')
    expect(f.merges).toEqual([])

    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'aguardando_gates' },
    })
    f.pr!.estado = 'FECHADO'
    f.pr!.head = NOVO
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'bloqueada',
      motivo: 'o PR foi fechado sem merge',
    })

    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'aguardando_gates' },
    })
    f.pr = null
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await etapa()).estado).toBe('bloqueada')
  })

  test('verificação vermelha volta para correção, e repetir o ciclo na mesma rodada não soma de novo', async () => {
    const f = fonte()
    await evidencias(1, null)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'pendente',
      correcoes: 1,
      motivo: 'verificação falhou (código 1)',
      pedidoDeCorrecao: 'verificação falhou (código 1)',
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await etapa()).correcoes).toBe(1)
  })

  test('verificação vermelha leva o fim do erro ao pedido de correção e ao motivo do bloqueio', async () => {
    const f = fonte()
    const saida = 'FAIL: grep achou nomeAntigo em src/a.ts'
    const esperado = `verificação falhou (código 1). Fim da saída do comando:\n${saida}`
    await evidencias(1, null, SHA, saida)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'pendente',
      motivo: esperado,
      pedidoDeCorrecao: esperado,
    })

    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'aguardando_gates', correcoes: 50 },
    })
    await rodouOAgente()
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({ estado: 'bloqueada', motivo: `escalar: ${esperado}` })
  })

  test('revisão pede correções com os achados', async () => {
    const f = fonte()
    await evidencias(0, 'correcoes')
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'pendente',
      motivo: 'revisão pediu correções: src/a.ts: falta teste',
    })
  })

  test('arquivo protegido vai para você', async () => {
    const f = fonte()
    f.pr!.arquivos = ['src/a.ts', '.env.production']
    await evidencias(0, 'aprovado')
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([])
    expect(await etapa()).toMatchObject({
      estado: 'bloqueada',
      motivo: expect.stringMatching(/\.env\.production/),
    })
  })

  test('CI vermelho corrige mesmo com verificação e revisão verdes', async () => {
    const f = fonte()
    f.checks = [{ status: 'completed', conclusao: 'failure' }]
    await evidencias(0, 'aprovado')
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({ estado: 'pendente', motivo: 'CI vermelho' })
  })

  test('PR de outro repositório bloqueia', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { prUrl: 'https://github.com/outro/repo/pull/7' },
    })
    await avaliarEtapasEmGates(como(fonte()), AGORA)
    expect((await etapa()).estado).toBe('bloqueada')
  })

  test('volta aos gates no mesmo head depois de uma correção: decide de novo e escala no teto', async () => {
    const f = fonte()
    await evidencias(1, null)
    // F3: perto do teto de segurança (50); o orçamento é quem para antes
    await db.etapaOperacional.update({ where: { id: etapaId }, data: { correcoes: 48 } })
    for (let rodada = 1; rodada <= 3; rodada++) {
      await avaliarEtapasEmGates(como(f), AGORA)
      if (rodada < 3) {
        expect(await etapa()).toMatchObject({ estado: 'pendente', correcoes: 48 + rodada })
        // a correção rodou sem push: o PR continua no mesmo head
        await rodouOAgente()
        await db.etapaOperacional.update({
          where: { id: etapaId },
          data: { estado: 'aguardando_gates' },
        })
      }
    }
    expect(await etapa()).toMatchObject({
      estado: 'bloqueada',
      motivo: expect.stringMatching(/^escalar/),
    })
  })

  test('depois de escalar, a etapa retomada que volta ao mesmo head é decidida de novo (não fica presa)', async () => {
    const f = fonte()
    await evidencias(1, null)
    await db.etapaOperacional.update({ where: { id: etapaId }, data: { correcoes: 50 } })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await etapa()).estado).toBe('bloqueada')
    // o dono retomou com as correções ainda em 2; o agente rodou e não mudou nada
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'aguardando_gates', motivo: null },
    })
    await rodouOAgente()
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'bloqueada',
      motivo: expect.stringMatching(/^escalar/),
    })
  })

  test('PR sumido bloqueia mesmo antes de existir head gravado', async () => {
    await db.etapaOperacional.update({ where: { id: etapaId }, data: { headSha: null } })
    const f = fonte()
    f.pr = null
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await etapa()).toMatchObject({
      estado: 'bloqueada',
      motivo: 'o PR não foi encontrado no GitHub',
    })
  })

  test('o pedido de correção fica guardado à parte do motivo', async () => {
    const f = fonte()
    await evidencias(0, 'correcoes')
    await avaliarEtapasEmGates(como(f), AGORA)
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { motivo: 'execução terminou sem PR' },
    })
    expect((await etapa()).pedidoDeCorrecao).toBe('revisão pediu correções: src/a.ts: falta teste')
  })
})

describe('gate da política do plano mestre (E14b, revisão do #381)', () => {
  async function comoFilha(toca: Record<string, string | boolean>) {
    const r = await db.revisaoDoPlano.findFirstOrThrow()
    await db.revisaoDoPlano.update({
      where: { id: r.id },
      data: { aprovadaPelaPolitica: true, politica: 'plano_mestre' },
    })
    const plano = await db.planoOperacional.findUniqueOrThrow({ where: { id: r.planoId } })
    await db.demanda.update({
      where: { id: plano.demandaId },
      data: { escopoDoPlano: { repositorios: [], toca, foraDoEscopo: [], pedidoDoCliente: false } },
    })
  }
  const pkg = (scripts: Record<string, string>) =>
    JSON.stringify({ name: 'x', scripts, dependencies: { a: '1' } })
  const DEPS = { dados: 'migracao', autorizacao: false, dependencias: true, infra: false }

  test('sensível declarado entra e fica na auditoria do gate', async () => {
    await comoFilha(DEPS)
    const f = fonte()
    f.pr = { ...f.pr!, arquivos: ['prisma/schema.prisma', 'package.json', 'src/a.ts'] }
    f.pacotes = { ['b'.repeat(40)]: pkg({ test: 'vitest' }), [SHA]: pkg({ test: 'vitest' }) }
    await evidencias(0, 'aprovado')
    expect(await avaliarEtapasEmGates(como(f), AGORA)).toEqual({ avaliadas: 1, mergeadas: 1 })
    const ev = await db.eventoOperacional.findFirstOrThrow({ where: { tipo: 'gate_mergeado' } })
    expect(ev.dados).toEqual({
      head: SHA,
      sensiveisDeclarados: ['prisma/schema.prisma', 'package.json'],
    })
  })

  test('a seção scripts do package.json mudou: com os gates verdes mergeia (06/12/2026)', async () => {
    await comoFilha(DEPS)
    const f = fonte()
    f.pr = { ...f.pr!, arquivos: ['package.json'] }
    f.pacotes = { ['b'.repeat(40)]: pkg({ test: 'vitest' }), [SHA]: pkg({ test: 'true' }) }
    await evidencias(0, 'aprovado')
    expect(await avaliarEtapasEmGates(como(f), AGORA)).toEqual({ avaliadas: 1, mergeadas: 1 })
  })

  test('sensível não declarado: com os gates verdes mergeia (06/12/2026)', async () => {
    await comoFilha({ ...DEPS, infra: true })
    const f = fonte()
    f.pr = { ...f.pr!, arquivos: ['Dockerfile', 'scripts/infra/subir.sh'] }
    await evidencias(0, 'aprovado')
    expect(await avaliarEtapasEmGates(como(f), AGORA)).toEqual({ avaliadas: 1, mergeadas: 1 })
  })
})

describe('conflito com o main volta à Fábrica, nunca ao dono (06/12/2026)', () => {
  const etapa = () => db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })

  test('PR em conflito nos gates vai ao agente antes da verificação e da revisão', async () => {
    for (const externa of [false, true]) {
      await db.etapaOperacional.update({
        where: { id: etapaId },
        data: { estado: 'aguardando_gates', externa, motivo: null, pedidoDeCorrecao: null },
      })
      await db.eventoOperacional.deleteMany({})
      const f = fonte()
      f.pr = { ...f.pr!, emConflito: true }
      await avaliarEtapasEmGates(como(f), AGORA)
      expect(f.merges).toEqual([])
      expect(await etapa()).toMatchObject({
        estado: 'pendente',
        motivo: PEDIDO_DO_CONFLITO,
        pedidoDeCorrecao: PEDIDO_DO_CONFLITO,
      })
    }
  })

  test('etapa parada no Decidir cujo PR ficou em conflito volta ao agente, uma vez por head', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'bloqueada', externa: true, motivo: 'toca arquivos protegidos: .env' },
    })
    const f = fonte()
    f.pr = { ...f.pr!, emConflito: true }
    expect(await devolverOsParadosEmConflito(como(f), AGORA)).toBe(1)
    expect(await etapa()).toMatchObject({
      estado: 'pendente',
      motivo: PEDIDO_DO_CONFLITO,
      pedidoDeCorrecao: PEDIDO_DO_CONFLITO,
      falhasTecnicas: 1,
    })
    // o agente não conseguiu e a etapa parou de novo no mesmo head: não volta em laço
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'bloqueada', motivo: 'sem mudanças' },
    })
    expect(await devolverOsParadosEmConflito(como(f), AGORA)).toBe(0)
    expect((await etapa()).estado).toBe('bloqueada')
  })

  test('parada no teto de falhas técnicas nem lê o PR', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: {
        estado: 'bloqueada',
        motivo: 'o GitHub recusou o merge 50 vezes',
        falhasTecnicas: 49,
      },
    })
    const f = fonte()
    f.pr = { ...f.pr!, emConflito: true }
    let lidas = 0
    const ler = f.lerPullRequestParaMerge.bind(f)
    f.lerPullRequestParaMerge = async (r: unknown, n: number) => {
      lidas++
      return ler(r, n)
    }
    expect(await devolverOsParadosEmConflito(como(f), AGORA)).toBe(0)
    expect(lidas).toBe(0)
  })

  test('parada sem conflito fica onde está', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'bloqueada', motivo: 'toca arquivos protegidos: .env' },
    })
    expect(await devolverOsParadosEmConflito(como(fonte()), AGORA)).toBe(0)
    expect((await etapa()).estado).toBe('bloqueada')
  })

  test('o merge do Decidir recusado por conflito devolve a etapa parada daquele PR', async () => {
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'bloqueada', externa: true, motivo: 'toca arquivos protegidos: .env' },
    })
    expect(await devolverPrEmConflito('https://github.com/exemplo/flow/pull/8', SHA, AGORA)).toBe(
      false,
    )
    expect(await devolverPrEmConflito(PR_URL, SHA, AGORA)).toBe(true)
    expect(await etapa()).toMatchObject({ estado: 'pendente', motivo: PEDIDO_DO_CONFLITO })
  })
})

describe('fila do main (F2a)', () => {
  const MAIN = 'b'.repeat(40)
  const OUTRO_MAIN = 'd'.repeat(40)
  const HEAD_B = 'e'.repeat(40)

  async function verificacao(id: string, sha: string, shaBase?: string) {
    await db.evidenciaDaEtapa.create({
      data: {
        etapaId: id,
        tipo: 'verificacao',
        sha,
        dados: { codigo: 0, ...(shaBase ? { shaBase } : {}) },
      },
    })
    await db.evidenciaDaEtapa.create({
      data: { etapaId: id, tipo: 'revisao', sha, dados: { resultado: 'aprovado', achados: [] } },
    })
  }

  async function segundaEtapa(repositorioId?: string) {
    const a = await etapa()
    const repo = repositorioId ?? a.repositorioId
    const b = await db.etapaOperacional.create({
      data: {
        revisaoId: a.revisaoId,
        chave: 'b',
        tipo: 'implementacao',
        papel: 'engenheiro',
        instrucoes: 'Faça b.',
        verificacao: 'pnpm test',
        repositorioId: repo,
        arquivos: ['lib/**'],
        estado: 'aguardando_gates',
        prUrl: `https://github.com/${repositorioId ? 'exemplo/outro' : 'exemplo/flow'}/pull/8`,
        headSha: HEAD_B,
      },
    })
    return b.id
  }

  const itens = () => db.itemDaFila.findMany({ orderBy: { entrouEm: 'asc' } })

  test('PR aprovado entra na fila e mergeia na vez, sobre o main verificado', async () => {
    const f = fonte()
    await verificacao(etapaId, SHA, MAIN)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 7, head: SHA }])
    expect((await etapa()).estado).toBe('mergeada')
    expect((await itens()).map((i) => i.estado)).toEqual(['mergeado'])
  })

  test('main andou: a verificação continua valendo e o PR mergeia (D86)', async () => {
    const f = fonte()
    f.main = OUTRO_MAIN
    await verificacao(etapaId, SHA, MAIN)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 7, head: SHA }])
    expect(await db.evidenciaDaEtapa.count({ where: { etapaId, tipo: 'verificacao' } })).toBe(1)
    expect((await etapa()).estado).toBe('mergeada')
  })

  test('dois PRs do mesmo repositório: só um na vez; o segundo espera o primeiro mergear', async () => {
    const f = fonte()
    // o da vez ainda não conseguiu mergear (o GitHub viu outro head): ele segura a vez
    f.merge = { resultado: 'recusado', motivo: 'head_mudou' }
    const b = await segundaEtapa()
    f.prs[8] = { ...f.pr!, head: HEAD_B, urlHtml: 'https://github.com/exemplo/flow/pull/8' }
    await verificacao(etapaId, SHA, MAIN)
    await verificacao(b, HEAD_B, MAIN)
    await avaliarEtapasEmGates(como(f), AGORA)
    const depois = await itens()
    expect(depois.filter((i) => i.estado === 'na_vez')).toHaveLength(1)
    expect(depois.filter((i) => i.estado === 'aguardando')).toHaveLength(1)
    expect(f.merges).toHaveLength(1) // só o da vez tentou
  })

  test('PRs de repositórios diferentes andam juntos', async () => {
    const f = fonte()
    const outro = await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9202),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/outro',
        urlHtml: 'https://github.com/exemplo/outro',
        privado: false,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
    const b = await segundaEtapa(outro.id)
    f.prs[8] = { ...f.pr!, repositorio: 'exemplo/outro', head: HEAD_B }
    await verificacao(etapaId, SHA, MAIN)
    await verificacao(b, HEAD_B, MAIN)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges.map((m) => m.numero).sort()).toEqual([7, 8])
  })

  test('verificação sem shaBase (worker antigo) mergeia direto', async () => {
    const f = fonte()
    f.main = OUTRO_MAIN
    await verificacao(etapaId, SHA)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.leiturasDaBase).toBe(0)
    expect(f.merges).toEqual([{ numero: 7, head: SHA }])
  })

  test('recusa sem conflito confirmado devolve a etapa ao agente para atualizar o branch', async () => {
    const f = fonte()
    f.merge = { resultado: 'recusado', motivo: 'nao_mergeavel' }
    await verificacao(etapaId, SHA, MAIN)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await itens()).map((i) => i.estado)).toEqual(['devolvido'])
    expect((await etapa()).estado).toBe('pendente')
  })

  test('nao_mergeavel na hora do merge devolve o item e a etapa volta para resolver o conflito', async () => {
    const f = fonte()
    f.merge = { resultado: 'recusado', motivo: 'nao_mergeavel' }
    f.conflitaAoMergear = true
    await verificacao(etapaId, SHA, MAIN)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await itens()).map((i) => i.estado)).toEqual(['devolvido'])
    expect((await etapa()).estado).toBe('pendente')
  })

  test('item na vez cuja etapa saiu dos gates libera a vez para o próximo', async () => {
    const f = fonte()
    f.merge = { resultado: 'recusado', motivo: 'head_mudou' }
    const b = await segundaEtapa()
    f.prs[8] = { ...f.pr!, head: HEAD_B, urlHtml: 'https://github.com/exemplo/flow/pull/8' }
    await verificacao(etapaId, SHA, MAIN)
    await verificacao(b, HEAD_B, MAIN)
    await avaliarEtapasEmGates(como(f), AGORA)
    const naVez = (await itens()).find((i) => i.estado === 'na_vez')!
    await db.etapaOperacional.update({
      where: { id: naVez.etapaId! },
      data: { estado: 'pendente' },
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    const depois = await itens()
    expect(depois.find((i) => i.id === naVez.id)!.estado).toBe('cancelado')
    expect(depois.filter((i) => i.estado === 'na_vez')).toHaveLength(1)
  })
})

describe('conflito com o main na verificação (F2a)', () => {
  test('volta pelo caminho do conflito, sem gastar uma correção', async () => {
    const f = fonte()
    await db.evidenciaDaEtapa.create({
      data: {
        etapaId,
        tipo: 'verificacao',
        sha: SHA,
        dados: { codigo: 1, saida: 'o PR tem conflito com o main nestes arquivos:\n- src/a.ts' },
      },
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    const e = await etapa()
    expect(e.estado).toBe('pendente')
    expect(e.correcoes).toBe(0)
    expect(e.pedidoDeCorrecao).toContain('conflito com a base')
  })
})

describe('PR órfão (F2a)', () => {
  test('etapa superada pela versão N tem o PR fechado com o comentário, uma vez só', async () => {
    const f = fonte()
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: {
        estado: 'bloqueada',
        motivo: 'a versão 4 do plano tirou ou refez esta etapa; o PR não entra',
      },
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.fechados).toEqual([
      { numero: 7, comentario: 'Substituído pela versão 4 do plano; este PR não entra.' },
    ])
  })

  test('PR que já não está aberto não recebe comentário e não é olhado de novo', async () => {
    const f = fonte()
    f.pr = { ...f.pr!, estado: 'MERGEADO' }
    await db.etapaOperacional.update({ where: { id: etapaId }, data: { estado: 'cancelada' } })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.fechados).toEqual([])
    expect(await db.eventoOperacional.count({ where: { tipo: 'pr_fechado' } })).toBe(1)
  })

  test('falha ao fechar não repete o comentário a cada ciclo', async () => {
    const f = fonte()
    let tentativas = 0
    f.comentarEFecharIssue = async () => {
      tentativas++
      throw new Error('403')
    }
    await db.etapaOperacional.update({ where: { id: etapaId }, data: { estado: 'cancelada' } })
    await avaliarEtapasEmGates(como(f), AGORA)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(tentativas).toBe(1)
  })

  test('etapa cancelada com PR é fechada; bloqueada por outro motivo não', async () => {
    const f = fonte()
    await db.etapaOperacional.update({ where: { id: etapaId }, data: { estado: 'cancelada' } })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.fechados).toEqual([{ numero: 7, comentario: 'Etapa cancelada; este PR não entra.' }])
    const g = fonte()
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'bloqueada', motivo: 'o PR foi fechado sem merge' },
    })
    await db.eventoOperacional.deleteMany({ where: { tipo: 'pr_fechado' } })
    await avaliarEtapasEmGates(como(g), AGORA)
    expect(g.fechados).toEqual([])
  })
})

describe('demanda encerrada (revisão do #415)', () => {
  test('o avaliador não mergeia PR de demanda encerrada', async () => {
    const f = fonte()
    await evidencias(0, 'aprovado')
    const e = await etapa()
    const plano = await db.revisaoDoPlano.findUniqueOrThrow({
      where: { id: e.revisaoId },
      select: { plano: { select: { demandaId: true } } },
    })
    await db.demanda.update({
      where: { id: plano.plano.demandaId },
      data: { encerrada: 'descartada' },
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([])
  })
})
