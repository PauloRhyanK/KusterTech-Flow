import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { retomarDemanda } from '@/modules/demandas/service'
import {
  RESPOSTA_DA_RECUSA_DA_SESSAO,
  textoDaRetomadaDoMerge,
  PEDIDO_DO_CONFLITO,
  MAX_CORRECOES_DA_SESSAO,
} from '@/modules/fabrica-operacao/etapas'
import { sincronizarDemandasV2 } from '@/modules/fabrica-operacao/sincronizacao'
import { avaliarEtapasEmGates } from '@/modules/fabrica-operacao/avaliador'
import {
  COMENTARIO_CONFIG_INVALIDA,
  COMENTARIO_DE_ENTRADA,
  COMENTARIO_DE_ENTRADA_DIRETA,
  COMENTARIO_SEM_VERIFICACAO,
  receberPrsDeSessao,
} from '@/modules/fabrica-operacao/fila-de-sessao'
import { aplicarOrcamentos } from '@/modules/fabrica-operacao/orcamento-service'
import {
  criarWorker,
  pegarTarefa,
  registrarPlanoAprovado,
} from '@/modules/fabrica-operacao/service'
import type {
  EstadoDoPrNaFila,
  FonteGitHub,
  PrComRotulo,
  PullRequestParaMerge,
  ResultadoDoMerge,
} from '@/modules/github/fonte'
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
  protecao = true
  estadoMecanico: Partial<EstadoDoPrNaFila> = {}
  comparacao: 'ahead' | 'diverged' = 'ahead'
  atualizacoes: string[] = []
  async lerEstadoDoPrNaFila(): Promise<EstadoDoPrNaFila | null> {
    if (!this.pr) return null
    return {
      head: this.pr.head,
      base: this.pr.base,
      shaBase: this.main,
      rascunho: false,
      aprovado: true,
      naFila: true,
      integracao: 'MERGEABLE',
      ci: 'SUCCESS',
      ...this.estadoMecanico,
    }
  }
  async compararCommits() {
    return { status: this.comparacao, commits: [], truncada: false }
  }
  async lerProtecaoDaFila() {
    return this.protecao
  }
  async solicitarMergeDaFila(_ref: unknown, numero: number, head: string) {
    this.merges.push({ numero, head })
  }
  async atualizarBranchDoPr(_ref: unknown, _numero: number, head: string) {
    this.atualizacoes.push(head)
    return true
  }
  async lerPullRequestParaMerge() {
    return this.pr
  }
  /** A conclusão do CI no head; null = repositório sem checks. */
  ci: 'success' | 'failure' | null = null
  async listarChecks() {
    return this.ci === null ? [] : [{ nome: 'ci', status: 'completed', conclusao: this.ci }]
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
  /** A ordem das escritas no GitHub (o selo vem antes do merge). */
  ordem: string[] = []
  selos: { sha: string; estado: string; contexto: string; descricao: string }[] = []
  seloFalha = false
  async gravarStatus(
    _ref: unknown,
    sha: string,
    estado: string,
    contexto: string,
    descricao: string,
  ) {
    if (this.seloFalha) throw new Error('sem permissão de status')
    this.ordem.push('selo')
    this.selos.push({ sha, estado, contexto, descricao })
  }
  async mergearPullRequest(_ref: unknown, numero: number, head: string) {
    this.ordem.push('merge')
    this.merges.push({ numero, head })
    return this.merge
  }
  /** F2b: os PRs com o rótulo `fila` (sem `rotulados`, o `pr` de sempre quando aberto). */
  rotulados: PrComRotulo[] | null = null
  config: string | null = JSON.stringify({ verificacaoDaSessao: 'pnpm verifica' })
  comentarios: { numero: number; corpo: string }[] = []
  rotulosRemovidos: number[] = []
  /** D89: com `direto`, o PR de sempre tem o rótulo `fila-direta` (e não o `fila`). */
  direto = false
  async listarPrsComRotulo(_ref: unknown, rotulo: string) {
    expect(['fila', 'fila-direta']).toContain(rotulo)
    if ((rotulo === 'fila-direta') !== this.direto) return []
    if (this.rotulados) return this.rotulados
    return this.pr?.estado === 'ABERTO' ? [this.comRotulo()] : []
  }
  comRotulo(extra: Partial<PrComRotulo> = {}): PrComRotulo {
    return {
      numero: 12,
      titulo: 'Ajusta o rodapé',
      corpo: 'A sessão mexeu no rodapé.',
      head: this.pr?.head ?? SHA,
      branch: 'feat/sessao',
      base: 'main',
      urlHtml: PR_URL,
      doProprioRepositorio: true,
      rascunho: false,
      ...extra,
    }
  }
  async lerArquivo(_ref: unknown, caminho: string) {
    return caminho === '.fabrica/config.json' ? this.config : null
  }
  async comentarNoPr(_ref: unknown, numero: number, corpo: string) {
    this.comentarios.push({ numero, corpo })
  }
  async removerRotulo(_ref: unknown, numero: number) {
    this.rotulosRemovidos.push(numero)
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

afterEach(() => vi.unstubAllEnvs())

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

/** A Fábrica já corrigiu este PR o quanto podia: a próxima reprovação devolve à sessão. */
const noTetoDeCorrecoes = (id: string) =>
  db.etapaOperacional.update({ where: { id }, data: { correcoes: MAX_CORRECOES_DA_SESSAO } })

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

  test('a revisão só barra defeito a partir da terceira rodada: as duas primeiras pedem o que quiserem', async () => {
    const e = await externa()
    const revisaoAnterior = (tentativa: number, resultado: 'correcoes' | 'aprovado') =>
      db.execucaoOperacional.create({
        data: {
          etapaId: e.id,
          tentativa,
          papel: 'revisor',
          finalidade: 'revisar',
          sha: 'f'.repeat(40),
          iniciadaEm: AGORA,
          encerradaEm: AGORA,
          resultado: { tipo: 'revisao', sha: 'f'.repeat(40), veredito: { resultado, achados: [] } },
        },
      })
    await evidencia(e.id, 'verificacao', { codigo: 0 })
    const pedir = async () => {
      const t = await pegarTarefa(workerId, AGORA)
      await db.execucaoOperacional.deleteMany({ where: { id: t!.execucaoId } })
      return t as { finalidade: string; soDefeitos?: boolean }
    }
    expect(await pedir()).toMatchObject({ finalidade: 'revisar', soDefeitos: false })
    await revisaoAnterior(10, 'correcoes')
    await revisaoAnterior(11, 'aprovado')
    expect((await pedir()).soDefeitos).toBe(false)
    await revisaoAnterior(12, 'correcoes')
    expect(await pedir()).toMatchObject({ finalidade: 'revisar', soDefeitos: true })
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

  test('a externa em conflito recebe executar com o ramo e o PR da sessão (06/12/2026)', async () => {
    const e = await externa({
      estado: 'pendente',
      motivo: PEDIDO_DO_CONFLITO,
      pedidoDeCorrecao: PEDIDO_DO_CONFLITO,
    })
    expect(await pegarTarefa(workerId, AGORA)).toMatchObject({
      etapaId: e.id,
      finalidade: 'executar',
      branch: 'feat/sessao',
      prUrl: PR_URL,
      correcao: PEDIDO_DO_CONFLITO,
    })
  })

  test('a externa em gates não ocupa o repositório inteiro', async () => {
    await externa({ headSha: null }) // sem head: nenhum gate a oferecer
    const comum = await demandaComEtapa('Comum')
    expect(await pegarTarefa(workerId, AGORA)).toMatchObject({
      etapaId: comum.id,
      finalidade: 'executar',
    })
  })

  test('corrigir na externa volta à Fábrica: o worker corrige no ramo da sessão, sem comentário nem perder o rótulo', async () => {
    const f = new FonteFalsa()
    const e = await externa()
    await evidencia(e.id, 'verificacao', { codigo: 1, saida: 'teste vermelho' })
    await avaliarEtapasEmGates(como(f), AGORA)
    const depois = await ler(e.id)
    expect(depois.estado).toBe('pendente')
    expect(depois.correcoes).toBe(1)
    expect(depois.pedidoDeCorrecao).toMatch(/^verificação falhou \(código 1\)/)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.fechados).toEqual([])
    expect(f.comentarios).toEqual([])
    expect(f.rotulosRemovidos).toEqual([])
    expect(await pegarTarefa(workerId, AGORA)).toMatchObject({
      etapaId: e.id,
      finalidade: 'executar',
      branch: 'feat/sessao',
      prUrl: PR_URL,
      correcao: expect.stringMatching(/^verificação falhou \(código 1\)/),
    })
  })

  test('no teto de correções da Fábrica a externa cancela com o motivo, e o PR não é fechado', async () => {
    const f = new FonteFalsa()
    const e = await externa({ correcoes: MAX_CORRECOES_DA_SESSAO })
    await evidencia(e.id, 'verificacao', { codigo: 1, saida: 'teste vermelho' })
    await avaliarEtapasEmGates(como(f), AGORA)
    const depois = await ler(e.id)
    expect(depois.estado).toBe('cancelada')
    expect(depois.motivo).toMatch(/^PR de sessão reprovado: verificação falhou \(código 1\)/)
    expect(depois.correcoes).toBe(MAX_CORRECOES_DA_SESSAO)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.fechados).toEqual([])
    expect(await pegarTarefa(workerId, AGORA)).toBeNull()
  })

  test('conflito com o main na externa volta à Fábrica resolver no ramo da sessão (06/12/2026)', async () => {
    const f = new FonteFalsa()
    const e = await externa()
    await evidencia(e.id, 'verificacao', {
      codigo: 1,
      saida: 'o PR tem conflito com o main nestes arquivos:\n- src/a.ts',
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await ler(e.id)).toMatchObject({
      estado: 'pendente',
      motivo: PEDIDO_DO_CONFLITO,
      pedidoDeCorrecao: PEDIDO_DO_CONFLITO,
    })
    expect(f.merges).toEqual([])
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

describe('receberPrsDeSessao (F2b)', () => {
  const externas = () => db.etapaOperacional.findMany({ where: { externa: true } })

  test('PR com o rótulo vira demanda de sessão com a etapa externa nos gates, e comenta uma vez', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    expect(e).toMatchObject({
      chave: 'pr-da-sessao',
      tipo: 'implementacao',
      papel: 'engenheiro',
      arquivos: ['**'],
      verificacao: 'pnpm verifica',
      branch: 'feat/sessao',
      prUrl: PR_URL,
      headSha: SHA,
      estado: 'aguardando_gates',
      repositorioId,
    })
    expect(e!.instrucoes).toContain('Ajusta o rodapé')
    expect(e!.instrucoes).toContain('A sessão mexeu no rodapé.')
    const revisao = await db.revisaoDoPlano.findUniqueOrThrow({
      where: { id: e!.revisaoId },
      include: { plano: { include: { demanda: true } } },
    })
    expect(revisao).toMatchObject({
      estado: 'aprovada',
      aprovadaPelaPolitica: true,
      politica: 'vai_sozinho',
    })
    expect(revisao.plano.demanda).toMatchObject({
      titulo: 'Ajusta o rodapé',
      origem: 'SESSAO',
      nivel: 'VAI_SOZINHO',
      temTela: false,
      motor: 'v2',
    })
    expect(f.comentarios).toEqual([{ numero: 12, corpo: COMENTARIO_DE_ENTRADA }])
    expect(COMENTARIO_DE_ENTRADA).toBe(
      'Entrou na fila da Fábrica: verificação, revisão e merge pela fila.',
    )
    // o ciclo de novo (o rótulo continua): nada duplica
    await receberPrsDeSessao(como(f), AGORA)
    expect(await externas()).toHaveLength(1)
    expect(await db.demanda.count({ where: { origem: 'SESSAO' } })).toBe(1)
    expect(f.comentarios).toHaveLength(1)
  })

  test('revisão que aprova com observações: o PR mergeia e as observações ficam num comentário', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    await evidencia(e!.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    await evidencia(e!.id, 'revisao', {
      resultado: 'aprovado',
      achados: [
        { arquivo: 'src/a.ts', motivo: 'Observação: o nome da função podia ser mais claro.' },
        { arquivo: '', motivo: 'Falta um teste do caso vazio.' },
      ],
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 12, head: SHA }])
    expect(f.comentarios.at(-1)).toEqual({
      numero: 12,
      corpo:
        'A revisão aprovou este PR e deixou observações que não seguraram o merge:\n\n' +
        '- `src/a.ts`: o nome da função podia ser mais claro.\n' +
        '- Falta um teste do caso vazio.',
    })
  })

  test('a revisão que volta por reserva vencida leva o mesmo limite de rodadas', async () => {
    const e = await externa()
    await evidencia(e.id, 'verificacao', { codigo: 0 })
    for (const tentativa of [10, 11]) {
      await db.execucaoOperacional.create({
        data: {
          etapaId: e.id,
          tentativa,
          papel: 'revisor',
          finalidade: 'revisar',
          sha: 'f'.repeat(40),
          iniciadaEm: AGORA,
          encerradaEm: AGORA,
          resultado: {
            tipo: 'revisao',
            sha: 'f'.repeat(40),
            veredito: { resultado: 'correcoes', achados: [] },
          },
        },
      })
    }
    const primeira = await pegarTarefa(workerId, AGORA)
    expect(primeira).toMatchObject({ finalidade: 'revisar', soDefeitos: true })
    // o worker some: a reserva vence e a mesma revisão é oferecida de novo
    const depois = new Date(AGORA.getTime() + 30 * 60_000)
    const de_novo = await pegarTarefa(workerId, depois)
    expect(de_novo).toMatchObject({
      execucaoId: primeira!.execucaoId,
      finalidade: 'revisar',
      soDefeitos: true,
    })
  })

  test('a tarefa de verificar não leva o limite da revisão', async () => {
    await externa()
    const t = await pegarTarefa(workerId, AGORA)
    expect(t).toMatchObject({ finalidade: 'verificar' })
    expect(t).not.toHaveProperty('soDefeitos')
  })

  test('caminho feliz: rótulo, gates, fila e merge pela App', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    const v = await pegarTarefa(workerId, AGORA)
    expect(v).toMatchObject({ finalidade: 'verificar', branch: 'feat/sessao', sha: SHA })
    await db.execucaoOperacional.updateMany({ data: { encerradaEm: AGORA } })
    await evidencia(e!.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    expect(await pegarTarefa(workerId, AGORA)).toMatchObject({ finalidade: 'revisar' })
    await db.execucaoOperacional.updateMany({ data: { encerradaEm: AGORA } })
    await evidencia(e!.id, 'revisao', { resultado: 'aprovado', achados: [] })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 12, head: SHA }])
    expect((await ler(e!.id)).estado).toBe('mergeada')
    expect(f.selos).toEqual([
      {
        sha: SHA,
        estado: 'success',
        contexto: 'fabrica/fila',
        descricao: 'Mergeado pela fila da Fábrica',
      },
    ])
    expect(f.ordem).toEqual(['selo', 'merge'])
  })

  test('repositório sem verificacaoDaSessao: comenta e tira o rótulo, uma vez só', async () => {
    const f = new FonteFalsa()
    f.config = JSON.stringify({ verificacao: { imagem: 'node:22' } })
    await receberPrsDeSessao(como(f), AGORA)
    await receberPrsDeSessao(como(f), AGORA) // o rótulo ainda aparece (a remoção falhou ou demorou)
    expect(await externas()).toHaveLength(0)
    expect(f.comentarios).toEqual([{ numero: 12, corpo: COMENTARIO_SEM_VERIFICACAO }])
    expect(COMENTARIO_SEM_VERIFICACAO).toBe(
      'Este repositório não tem `verificacaoDaSessao` em .fabrica/config.json; o PR não entra na fila.',
    )
    expect(f.rotulosRemovidos).toEqual([12])
  })

  test('config da base com JSON inválido: comenta o motivo certo e tira o rótulo', async () => {
    const f = new FonteFalsa()
    f.config = '{ "verificacaoDaSessao": '
    await receberPrsDeSessao(como(f), AGORA)
    expect(await externas()).toHaveLength(0)
    expect(f.comentarios).toEqual([{ numero: 12, corpo: COMENTARIO_CONFIG_INVALIDA }])
    expect(COMENTARIO_CONFIG_INVALIDA).toBe(
      'O .fabrica/config.json do repositório está inválido; o PR não entra na fila.',
    )
    expect(f.rotulosRemovidos).toEqual([12])
  })

  test('PR em rascunho fica de fora, sem comentário e com o rótulo', async () => {
    const f = new FonteFalsa()
    f.rotulados = [f.comRotulo({ rascunho: true })]
    await receberPrsDeSessao(como(f), AGORA)
    expect(await externas()).toHaveLength(0)
    expect(f.comentarios).toEqual([])
    expect(f.rotulosRemovidos).toEqual([])
  })

  test('push novo enquanto está na fila: a mesma etapa, os gates rodam de novo no head novo', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    await evidencia(e!.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    const NOVO = 'c'.repeat(40)
    f.pr = { ...f.pr!, head: NOVO }
    await receberPrsDeSessao(como(f), AGORA)
    expect(await externas()).toHaveLength(1)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await ler(e!.id)).toMatchObject({ estado: 'aguardando_gates', headSha: NOVO })
    expect(await pegarTarefa(workerId, AGORA)).toMatchObject({
      finalidade: 'verificar',
      sha: NOVO,
      branch: 'feat/sessao',
    })
    expect(f.comentarios).toHaveLength(1)
  })

  test('reprovado e rotulado de novo com head novo: a etapa nasce de novo na mesma demanda', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    await noTetoDeCorrecoes(e!.id)
    await evidencia(e!.id, 'verificacao', { codigo: 1, saida: 'vermelho' })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await ler(e!.id)).estado).toBe('cancelada')
    // o mesmo head com o rótulo de novo: nada muda
    await receberPrsDeSessao(como(f), AGORA)
    expect((await ler(e!.id)).estado).toBe('cancelada')
    // a sessão corrigiu (head novo) e pôs o rótulo
    const NOVO = 'd'.repeat(40)
    f.pr = { ...f.pr!, head: NOVO }
    await receberPrsDeSessao(como(f), AGORA)
    expect(await externas()).toHaveLength(1)
    expect(await ler(e!.id)).toMatchObject({
      estado: 'aguardando_gates',
      headSha: NOVO,
      motivo: null,
      correcoes: 0,
      falhasTecnicas: 0,
    })
    expect(await db.demanda.count({ where: { origem: 'SESSAO' } })).toBe(1)
    expect(await pegarTarefa(workerId, AGORA)).toMatchObject({ finalidade: 'verificar', sha: NOVO })
    expect(f.comentarios.filter((c) => c.corpo === COMENTARIO_DE_ENTRADA)).toHaveLength(2)
  })

  test('PR de sessão fechado sem merge: a etapa sai (cancelada), sem cartão para o dono', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    f.pr = { ...f.pr!, estado: 'FECHADO' }
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await ler(e!.id)).toMatchObject({
      estado: 'cancelada',
      motivo: 'o PR de sessão foi fechado sem merge',
    })
  })

  test('a externa que já estava travada por PR fechado é solta no ciclo seguinte', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    await db.etapaOperacional.update({
      where: { id: e!.id },
      data: { estado: 'bloqueada', motivo: 'o PR foi fechado sem merge' },
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await ler(e!.id)).estado).toBe('cancelada')
  })

  test('push na fila e o head novo vai ao dono: o rótulo não reabre nem comenta de novo', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    const H2 = 'f'.repeat(40)
    f.pr = { ...f.pr!, head: H2, arquivos: ['.env.local'] }
    await avaliarEtapasEmGates(como(f), AGORA) // grava o head novo
    await db.evidenciaDaEtapa.create({
      data: { etapaId: e!.id, tipo: 'verificacao', sha: H2, dados: { codigo: 0, shaBase: MAIN } },
    })
    await db.evidenciaDaEtapa.create({
      data: {
        etapaId: e!.id,
        tipo: 'revisao',
        sha: H2,
        dados: { resultado: 'aprovado', achados: [] },
      },
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await ler(e!.id)).toMatchObject({ estado: 'bloqueada', headSha: H2 })
    await receberPrsDeSessao(como(f), AGORA)
    expect(await ler(e!.id)).toMatchObject({ estado: 'bloqueada', headSha: H2 })
    expect(f.comentarios.filter((c) => c.corpo === COMENTARIO_DE_ENTRADA)).toHaveLength(1)
  })

  test('a Fábrica corrigindo o PR e o head muda (push dela ou da sessão): a etapa não nasce de novo', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    await evidencia(e!.id, 'verificacao', { codigo: 1, saida: 'vermelho' })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await ler(e!.id)).toMatchObject({ estado: 'pendente', correcoes: 1 })
    f.pr = { ...f.pr!, head: 'a1'.repeat(20) }
    await receberPrsDeSessao(como(f), AGORA)
    expect(await externas()).toHaveLength(1)
    expect(await ler(e!.id)).toMatchObject({ estado: 'pendente', correcoes: 1 })
    expect((await ler(e!.id)).pedidoDeCorrecao).toMatch(/^verificação falhou/)
    expect(f.comentarios.filter((c) => c.corpo === COMENTARIO_DE_ENTRADA)).toHaveLength(1)
  })

  test('push na fila, reprovado no head novo e rotulado de novo sem push: nada muda', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await externas()
    const H2 = 'f'.repeat(40)
    f.pr = { ...f.pr!, head: H2 }
    await avaliarEtapasEmGates(como(f), AGORA)
    await noTetoDeCorrecoes(e!.id)
    await db.evidenciaDaEtapa.create({
      data: { etapaId: e!.id, tipo: 'verificacao', sha: H2, dados: { codigo: 1, saida: 'x' } },
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await ler(e!.id)).toMatchObject({ estado: 'cancelada', headSha: H2 })
    await receberPrsDeSessao(como(f), AGORA)
    expect((await ler(e!.id)).estado).toBe('cancelada')
    expect(f.comentarios.filter((c) => c.corpo === COMENTARIO_DE_ENTRADA)).toHaveLength(1)
  })

  test('fork, base que não é o branch padrão e projeto fora do motor v2 ficam de fora', async () => {
    const f = new FonteFalsa()
    f.rotulados = [
      f.comRotulo({ numero: 13, doProprioRepositorio: false }),
      f.comRotulo({ numero: 14, base: 'develop' }),
    ]
    await receberPrsDeSessao(como(f), AGORA)
    expect(await externas()).toHaveLength(0)
    await db.projeto.updateMany({ data: { motorPadrao: 'legado' } })
    f.rotulados = null
    await receberPrsDeSessao(como(f), AGORA)
    expect(await externas()).toHaveLength(0)
    expect(f.comentarios).toEqual([])
  })
})

describe('selo e saída da fila (F2b)', () => {
  test('a etapa da Fábrica também recebe o selo antes do merge', async () => {
    const f = new FonteFalsa()
    const e = await demandaComEtapa('Comum')
    await db.etapaOperacional.update({
      where: { id: e.id },
      data: { estado: 'aguardando_gates', prUrl: PR_URL, headSha: SHA },
    })
    await evidencia(e.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    await evidencia(e.id, 'revisao', { resultado: 'aprovado', achados: [] })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.ordem).toEqual(['selo', 'merge'])
    expect(f.selos[0]).toMatchObject({ sha: SHA, contexto: 'fabrica/fila' })
  })

  test('falha ao gravar o selo não impede o merge', async () => {
    const f = new FonteFalsa()
    f.seloFalha = true
    const e = await externa()
    await evidencia(e.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    await evidencia(e.id, 'revisao', { resultado: 'aprovado', achados: [] })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 12, head: SHA }])
    expect((await ler(e.id)).estado).toBe('mergeada')
  })

  test('externa reprovada no teto de correções recebe o comentário com os motivos e perde o rótulo, uma vez', async () => {
    const f = new FonteFalsa()
    const e = await externa({ correcoes: MAX_CORRECOES_DA_SESSAO })
    await evidencia(e.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    await evidencia(e.id, 'revisao', {
      resultado: 'correcoes',
      achados: [{ arquivo: 'src/a.ts', motivo: 'falta teste' }],
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    await avaliarEtapasEmGates(como(f), AGORA)
    const depois = await ler(e.id)
    expect(depois.estado).toBe('cancelada')
    const motivos = depois.motivo!.replace(/^PR de sessão reprovado: /, '')
    expect(f.comentarios).toEqual([
      { numero: 12, corpo: `Saiu da fila: ${motivos}. Corrija e ponha o rótulo fila de novo.` },
    ])
    expect(motivos).toMatch(/falta teste/)
    expect(f.rotulosRemovidos).toEqual([12])
    expect(f.fechados).toEqual([])
  })

  test('reprovada de novo depois de voltar com head novo: comenta de novo', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await db.etapaOperacional.findMany({ where: { externa: true } })
    await noTetoDeCorrecoes(e!.id)
    await evidencia(e!.id, 'verificacao', { codigo: 1, saida: 'vermelho' })
    await avaliarEtapasEmGates(como(f), AGORA)
    const NOVO = 'e'.repeat(40)
    f.pr = { ...f.pr!, head: NOVO }
    await receberPrsDeSessao(como(f), AGORA)
    await noTetoDeCorrecoes(e!.id)
    await db.evidenciaDaEtapa.create({
      data: { etapaId: e!.id, tipo: 'verificacao', sha: NOVO, dados: { codigo: 1, saida: 'x' } },
    })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.comentarios.filter((c) => c.corpo.startsWith('Saiu da fila: '))).toHaveLength(2)
    expect(f.rotulosRemovidos).toEqual([12, 12])
  })
})

describe('trava do PR de sessão no Decidir (F2b)', () => {
  /** A externa recebida e travada para o dono (arquivo sensível), com a demanda travada pelo motor. */
  async function travada(f: FonteFalsa) {
    await receberPrsDeSessao(como(f), AGORA)
    const e = (await db.etapaOperacional.findFirstOrThrow({ where: { externa: true } }))!
    await db.etapaOperacional.update({
      where: { id: e.id },
      data: {
        estado: 'bloqueada',
        motivo:
          'plano aprovado pela política, mas o PR mexe em arquivo sensível (prisma/schema.prisma); precisa do dono',
        atualizadaEm: new Date(Date.now() - 60_000),
      },
    })
    for (let i = 0; i < 3; i++) await sincronizarDemandasV2(AGORA)
    const demandaId = (
      await db.revisaoDoPlano.findUniqueOrThrow({
        where: { id: e.revisaoId },
        select: { plano: { select: { demandaId: true } } },
      })
    ).plano.demandaId
    return { etapaId: e.id, demandaId }
  }

  test('PR de sessão fechado: a demanda não trava nem ganha evento de trava', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { externa: true } })
    f.pr = { ...f.pr!, estado: 'FECHADO' }
    await avaliarEtapasEmGates(como(f), AGORA)
    for (let i = 0; i < 3; i++) await sincronizarDemandasV2(AGORA)
    const { demandaId } = (
      await db.revisaoDoPlano.findUniqueOrThrow({
        where: { id: e.revisaoId },
        select: { plano: { select: { demandaId: true } } },
      })
    ).plano
    expect((await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).espera).toBeNull()
    expect(await db.eventoDaDemanda.count({ where: { demandaId, tipo: 'travada' } })).toBe(0)
  })

  test('a trava que já existia por PR de sessão fechado é solta depois da sincronização', async () => {
    const f = new FonteFalsa()
    const { etapaId, demandaId } = await travada(f)
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { motivo: 'o PR foi fechado sem merge' },
    })
    f.pr = { ...f.pr!, estado: 'FECHADO' }
    await avaliarEtapasEmGates(como(f), AGORA)
    for (let i = 0; i < 3; i++) await sincronizarDemandasV2(AGORA)
    expect((await ler(etapaId)).estado).toBe('cancelada')
    expect((await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).espera).toBeNull()
  })

  async function demandaDa(etapaId: string) {
    const e = await db.etapaOperacional.findUniqueOrThrow({
      where: { id: etapaId },
      select: { revisao: { select: { plano: { select: { demandaId: true } } } } },
    })
    return db.demanda.findUniqueOrThrow({ where: { id: e.revisao.plano.demandaId } })
  }

  test('PR de sessão fechado: a demanda encerra, em vez de ficar aberta para sempre', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { externa: true } })
    f.pr = { ...f.pr!, estado: 'FECHADO' }
    await avaliarEtapasEmGates(como(f), AGORA)
    await sincronizarDemandasV2(AGORA)
    expect((await demandaDa(e.id)).encerrada).toBe('descartada')
  })

  test('PR de sessão recusado pelo dono: a demanda encerra, registrada como da Fábrica', async () => {
    const f = new FonteFalsa()
    const { etapaId, demandaId } = await travada(f)
    await retomarDemanda(admin, demandaId, RESPOSTA_DA_RECUSA_DA_SESSAO)
    await sincronizarDemandasV2(AGORA)
    await sincronizarDemandasV2(AGORA)
    expect((await demandaDa(etapaId)).encerrada).toBe('descartada')
    const ev = await db.eventoDaDemanda.findFirstOrThrow({
      where: { demandaId, tipo: 'encerrada_pela_fabrica' },
    })
    expect(ev.origem).toBe('flow')
    expect(
      await db.eventoDaDemanda.count({ where: { demandaId, tipo: 'encerrada_pelo_paulo' } }),
    ).toBe(0)
  })

  test('PR de sessão reprovado: a demanda espera a sessão corrigir e encerra depois de duas horas', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { externa: true } })
    await db.etapaOperacional.update({
      where: { id: e.id },
      data: {
        estado: 'cancelada',
        motivo: 'PR de sessão reprovado: revisão pediu correções',
        atualizadaEm: AGORA,
      },
    })
    await sincronizarDemandasV2(new Date(AGORA.getTime() + 60 * 60 * 1000))
    expect((await demandaDa(e.id)).encerrada).toBeNull()
    await sincronizarDemandasV2(new Date(AGORA.getTime() + 2 * 60 * 60 * 1000 + 1000))
    expect((await demandaDa(e.id)).encerrada).toBe('descartada')
    // o PR volta com head novo: nasce uma demanda nova, a encerrada fica como está
    f.pr = { ...f.pr!, head: 'e'.repeat(40) }
    await receberPrsDeSessao(como(f), AGORA)
    expect(await db.demanda.count({ where: { origem: 'SESSAO' } })).toBe(2)
  })

  test('a trava cita o PR e marca a etapa externa', async () => {
    const { demandaId } = await travada(new FonteFalsa())
    expect((await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).espera).toBe(
      'travada',
    )
    const ev = await db.eventoDaDemanda.findFirstOrThrow({
      where: { demandaId, tipo: 'travada' },
      orderBy: { seq: 'desc' },
    })
    const dados = ev.dados as { url: string | null; detalhe?: { externa?: boolean } }
    expect(dados.url).toBe(PR_URL)
    expect(dados.detalhe?.externa).toBe(true)
  })

  test('retomar a externa travada a cancela: o PR sai da fila com o comentário', async () => {
    const f = new FonteFalsa()
    const { etapaId, demandaId } = await travada(f)
    await retomarDemanda(admin, demandaId)
    await sincronizarDemandasV2(AGORA)
    expect(await ler(etapaId)).toMatchObject({
      estado: 'cancelada',
      motivo: 'PR de sessão reprovado: o dono pediu nova tentativa',
    })
    expect(await pegarTarefa(workerId, AGORA)).toBeNull()
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.comentarios.at(-1)!.corpo).toBe(
      'Saiu da fila: o dono pediu nova tentativa. Corrija e ponha o rótulo fila de novo.',
    )
    expect(f.rotulosRemovidos).toEqual([12])
  })

  test('recusar pelo Decidir cancela com a recusa do dono', async () => {
    const f = new FonteFalsa()
    const { etapaId, demandaId } = await travada(f)
    await retomarDemanda(admin, demandaId, RESPOSTA_DA_RECUSA_DA_SESSAO)
    await sincronizarDemandasV2(AGORA)
    expect(await ler(etapaId)).toMatchObject({
      estado: 'cancelada',
      motivo: 'PR de sessão reprovado: recusado pelo dono',
    })
  })

  test('aprovar e mergear pelo Decidir: a retomada do merge confirma a etapa como mergeada', async () => {
    const f = new FonteFalsa()
    const { etapaId, demandaId } = await travada(f)
    f.pr = { ...f.pr!, estado: 'MERGEADO' }
    await retomarDemanda(admin, demandaId, textoDaRetomadaDoMerge(12))
    await sincronizarDemandasV2(AGORA)
    expect((await ler(etapaId)).estado).toBe('aguardando_gates')
    await avaliarEtapasEmGates(como(f), AGORA)
    expect((await ler(etapaId)).estado).toBe('mergeada')
    expect(f.comentarios.filter((c) => c.corpo.startsWith('Saiu da fila'))).toEqual([])
  })
})

describe('reserva para os gates e teto das correções de sessão', () => {
  /** Uma etapa de demanda por pasta: não colidem entre si. */
  async function comum(n: number) {
    const e = await demandaComEtapa(`Comum ${n}`)
    return db.etapaOperacional.update({ where: { id: e.id }, data: { arquivos: [`src/p${n}/**`] } })
  }
  /** PR de sessão que a revisão mandou corrigir: pendente, com o pedido. */
  const emCorrecao = async (n: number) => {
    const e = await externa({
      estado: 'pendente',
      correcoes: 1,
      pedidoDeCorrecao: 'falta teste',
      prUrl: `https://github.com/dono/repo/pull/${100 + n}`,
      branch: `feat/sessao-${n}`,
    })
    return e
  }
  const workers = async (quantos: number) => {
    const ids = [workerId]
    for (let i = 2; i <= quantos; i++) ids.push((await criarWorker(admin, `oficina-${i}`)).id)
    // todos vivos: pediram tarefa agora há pouco
    await db.workerDaFabrica.updateMany({ data: { ultimoSinalEm: AGORA } })
    return ids
  }

  test('com três workers o último livre não pega execução e fica para a revisão', async () => {
    const [w1, w2, w3] = await workers(3)
    await comum(1)
    await comum(2)
    const terceira = await comum(3)
    expect(await pegarTarefa(w1!, AGORA)).toMatchObject({ finalidade: 'executar' })
    expect(await pegarTarefa(w2!, AGORA)).toMatchObject({ finalidade: 'executar' })
    expect(await pegarTarefa(w3!, AGORA)).toBeNull()
    expect((await ler(terceira.id)).estado).toBe('pendente')
    // o gate que aparece é dele na hora
    const e = await externa()
    await evidencia(e.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    expect(await pegarTarefa(w3!, AGORA)).toMatchObject({ etapaId: e.id, finalidade: 'revisar' })
  })

  test('com um ou dois workers não há reserva: todos executam', async () => {
    const [w1, w2] = await workers(2)
    await comum(1)
    await comum(2)
    expect(await pegarTarefa(w1!, AGORA)).toMatchObject({ finalidade: 'executar' })
    expect(await pegarTarefa(w2!, AGORA)).toMatchObject({ finalidade: 'executar' })
  })

  test('worker sem sinal há tempo não conta como vivo', async () => {
    const [w1, w2] = await workers(3)
    await db.workerDaFabrica.updateMany({
      where: { id: { notIn: [w1!, w2!] } },
      data: { ultimoSinalEm: new Date(AGORA.getTime() - 10 * 60_000) },
    })
    await comum(1)
    await comum(2)
    expect(await pegarTarefa(w1!, AGORA)).toMatchObject({ finalidade: 'executar' })
    expect(await pegarTarefa(w2!, AGORA)).toMatchObject({ finalidade: 'executar' })
  })

  test('as correções de PR de sessão não tomam a frota: a etapa da demanda tem a vez', async () => {
    const [w1, w2, w3, w4] = await workers(5) // teto de sessão: 1; reserva de gates: 1
    const s1 = await emCorrecao(1)
    await emCorrecao(2)
    const daDemanda = await comum(1)
    const primeira = await pegarTarefa(w1!, AGORA)
    const segunda = await pegarTarefa(w2!, AGORA)
    const pegas = [primeira, segunda].map((t) => t?.etapaId).sort()
    // uma correção de sessão e a etapa da demanda; a segunda correção espera
    expect(pegas).toEqual([s1.id, daDemanda.id].sort())
    expect(await pegarTarefa(w3!, AGORA)).toBeNull()
    expect(await pegarTarefa(w4!, AGORA)).toBeNull()
  })
})

describe('rótulo fila-direta: a sessão já revisou (D89)', () => {
  const revisoes = (etapaId: string) =>
    db.evidenciaDaEtapa.findMany({ where: { etapaId, tipo: 'revisao' } })

  test('entra com a revisão aprovada pela sessão e mergeia sem tarefa de revisão', async () => {
    const f = new FonteFalsa()
    f.direto = true
    expect(await receberPrsDeSessao(como(f), AGORA)).toEqual({ entraram: 1 })
    const [e] = await db.etapaOperacional.findMany({ where: { externa: true } })
    expect(await revisoes(e!.id)).toMatchObject([
      { sha: SHA, dados: { resultado: 'aprovado', achados: [], origem: 'sessao' } },
    ])
    expect(f.comentarios).toEqual([{ numero: 12, corpo: COMENTARIO_DE_ENTRADA_DIRETA }])
    // (os testes rodam com a verificação por PR ligada: ela já passou)
    await evidencia(e!.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    // nenhum worker é chamado para revisar
    expect(await pegarTarefa(workerId, AGORA)).toBeNull()
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 12, head: SHA }])
    expect((await ler(e!.id)).estado).toBe('mergeada')
  })

  test('CI vermelho não segura nem reprova: a fila só ordena e mergeia', async () => {
    const f = new FonteFalsa()
    f.direto = true
    f.ci = 'failure'
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await db.etapaOperacional.findMany({ where: { externa: true } })
    await evidencia(e!.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 12, head: SHA }])
    expect((await ler(e!.id)).estado).toBe('mergeada')
    expect(f.rotulosRemovidos).toEqual([])
  })

  test('o que já esperava correção só por CI vermelho volta aos gates e mergeia', async () => {
    const f = new FonteFalsa()
    f.direto = true
    f.ci = 'failure'
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await db.etapaOperacional.findMany({ where: { externa: true } })
    await db.etapaOperacional.update({
      where: { id: e!.id },
      data: { estado: 'pendente', correcoes: 1, motivo: 'CI vermelho' },
    })
    await receberPrsDeSessao(como(f), AGORA)
    expect(await ler(e!.id)).toMatchObject({ estado: 'aguardando_gates', motivo: null })
    await evidencia(e!.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([{ numero: 12, head: SHA }])
  })

  test('correção pedida por outro motivo não volta aos gates sozinha', async () => {
    const f = new FonteFalsa()
    f.direto = true
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await db.etapaOperacional.findMany({ where: { externa: true } })
    await db.etapaOperacional.update({
      where: { id: e!.id },
      data: { estado: 'pendente', correcoes: 1, motivo: 'conflito com o main' },
    })
    await receberPrsDeSessao(como(f), AGORA)
    expect((await ler(e!.id)).estado).toBe('pendente')
  })

  test('no rótulo fila o CI vermelho continua barrando o merge', async () => {
    const f = new FonteFalsa()
    f.ci = 'failure'
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await db.etapaOperacional.findMany({ where: { externa: true } })
    await evidencia(e!.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    await evidencia(e!.id, 'revisao', { resultado: 'aprovado', achados: [] })
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(f.merges).toEqual([])
    expect((await ler(e!.id)).estado).not.toBe('mergeada')
  })

  test('o rótulo fila comum continua passando pelo revisor', async () => {
    const f = new FonteFalsa()
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await db.etapaOperacional.findMany({ where: { externa: true } })
    expect(await revisoes(e!.id)).toEqual([])
    await evidencia(e!.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    expect(await pegarTarefa(workerId, AGORA)).toMatchObject({ finalidade: 'revisar' })
  })

  test('push novo com o rótulo ainda lá: o head novo também vale como revisado, uma vez', async () => {
    const f = new FonteFalsa()
    f.direto = true
    await receberPrsDeSessao(como(f), AGORA)
    const [e] = await db.etapaOperacional.findMany({ where: { externa: true } })
    const NOVO = 'd4'.repeat(20)
    f.pr = { ...f.pr!, head: NOVO }
    await db.etapaOperacional.update({ where: { id: e!.id }, data: { headSha: NOVO } })
    await receberPrsDeSessao(como(f), AGORA)
    await receberPrsDeSessao(como(f), AGORA)
    expect((await revisoes(e!.id)).map((r) => r.sha).sort()).toEqual([SHA, NOVO].sort())
  })
})

describe('D17 na fila existente, sem executor de IA', () => {
  const passo = (segundos: number) => new Date(AGORA.getTime() + segundos * 1000)

  function filaMecanica() {
    vi.stubEnv('FABRICA_FILA_MECANICA_REPOSITORIOS', 'exemplo/flow')
    vi.stubEnv('FABRICA_VERIFICACAO_POR_PR', '1')
    const f = new FonteFalsa()
    f.direto = true
    return f
  }

  test('valida a aprovação e o SHA novo depois da atualização nativa e retoma sem outra execução', async () => {
    const f = filaMecanica()
    f.comparacao = 'diverged'
    f.estadoMecanico = { aprovado: false }
    expect(await receberPrsDeSessao(como(f), AGORA)).toEqual({ entraram: 0 })
    f.estadoMecanico = {}
    expect(await receberPrsDeSessao(como(f), AGORA)).toEqual({ entraram: 1 })
    expect(await pegarTarefa(workerId, AGORA)).toBeNull()
    await avaliarEtapasEmGates(como(f), AGORA)
    await avaliarEtapasEmGates(como(f), passo(30))
    expect(f.atualizacoes).toEqual([SHA])
    expect(f.merges).toEqual([])

    const headNovo = 'c'.repeat(40)
    f.pr = { ...f.pr!, head: headNovo }
    f.comparacao = 'ahead'
    f.estadoMecanico = { ci: 'PENDING' }
    await avaliarEtapasEmGates(como(f), passo(45))
    expect(f.merges).toEqual([])
    f.estadoMecanico = {}
    f.solicitarMergeDaFila = async (_repo, numero, head) => {
      f.merges.push({ numero, head })
      f.pr = { ...f.pr!, estado: 'MERGEADO' }
      throw new Error('resposta perdida após merge no GitHub de teste')
    }
    await avaliarEtapasEmGates(como(f), passo(55))
    await avaliarEtapasEmGates(como(f), passo(100))
    expect(f.merges).toEqual([{ numero: 12, head: headNovo }])
    const etapa = await db.etapaOperacional.findFirstOrThrow({ where: { prUrl: PR_URL } })
    expect(etapa.estado).toBe('mergeada')
    expect(
      await db.itemDaFila.findFirst({ where: { etapaId: etapa.id, estado: 'mergeado' } }),
    ).toMatchObject({ headSha: headNovo })
    expect(await db.execucaoOperacional.count({ where: { etapaId: etapa.id } })).toBe(0)
  })

  test('no repositório piloto, o PR só com o rótulo fila continua no motor legado, com revisão', async () => {
    const f = filaMecanica()
    f.direto = false
    expect(await receberPrsDeSessao(como(f), AGORA)).toEqual({ entraram: 1 })
    const [e] = await db.etapaOperacional.findMany({ where: { externa: true } })
    await evidencia(e!.id, 'verificacao', { codigo: 0, shaBase: MAIN })
    expect(await pegarTarefa(workerId, AGORA)).toMatchObject({ finalidade: 'revisar' })
  })

  test('isola conflito real sem devolver ao executor legado', async () => {
    const f = filaMecanica()
    f.estadoMecanico = { integracao: 'CONFLICTING' }
    f.pr = { ...f.pr!, emConflito: true }
    await receberPrsDeSessao(como(f), AGORA)
    await avaliarEtapasEmGates(como(f), AGORA)
    await avaliarEtapasEmGates(como(f), passo(90))
    expect(await db.etapaOperacional.findFirst({ where: { prUrl: PR_URL } })).toMatchObject({
      estado: 'bloqueada',
      pedidoDeCorrecao: null,
    })
    expect(f.merges).toEqual([])
    expect(f.atualizacoes).toEqual([])
    expect(await pegarTarefa(workerId, AGORA)).toBeNull()
  })

  test('mantém bloqueio se a proteção nativa do destino é insuficiente', async () => {
    const f = filaMecanica()
    f.protecao = false
    await receberPrsDeSessao(como(f), AGORA)
    await avaliarEtapasEmGates(como(f), AGORA)
    expect(await db.etapaOperacional.findFirst({ where: { prUrl: PR_URL } })).toMatchObject({
      estado: 'bloqueada',
      motivo: expect.stringContaining('branch padrão precisa exigir'),
    })
    expect(f.merges).toEqual([])
  })
})
