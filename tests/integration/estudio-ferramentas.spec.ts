import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MAX_CHAMADAS_POR_TURNO } from '@/modules/estudio/ferramentas-do-flow'
import { usarFerramenta } from '@/modules/estudio/recepcao-do-worker'
import { configurarIdeia, criarIdeia, responderNaIdeia } from '@/modules/estudio/service'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import { criarWorker, type TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { limparBanco } from './banco-de-teste'
import { criarDemandaV2 } from './cenario-de-planejamento'

const modulos = vi.hoisted(() => ({ estudio: true }))
vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? modulos.estudio : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)

let admin: Sujeito
let clinica: string
let padaria: string
let agenda: string
let site: string
let portal: string
let repoAgenda: string
let repoSite: string
let token: string
let workerId: string

async function projeto(nome: string, clienteId: string): Promise<string> {
  return (
    await db.projeto.create({
      data: { nome, nomeNormalizado: nome.toLowerCase(), clientes: { create: { clienteId } } },
    })
  ).id
}

async function repositorio(nome: string, projetoId: string, githubId: number): Promise<string> {
  return (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(githubId),
        instalacaoId: BigInt(1),
        nomeCompleto: nome,
        urlHtml: `https://github.com/${nome}`,
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
}

beforeEach(async () => {
  modulos.estudio = true
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-ferramentas@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  padaria = (
    await db.cliente.create({
      data: { nome: 'Padaria Exemplo', nomeNormalizado: 'padaria exemplo' },
    })
  ).id
  agenda = await projeto('Agenda Exemplo', clinica)
  site = await projeto('Site Exemplo', clinica)
  portal = await projeto('Portal Exemplo', padaria)
  repoAgenda = await repositorio('exemplo/agenda', agenda, 9301)
  repoSite = await repositorio('exemplo/site', site, 9302)
  await repositorio('exemplo/portal', portal, 9303)
  const w = await criarWorker(admin, 'oficina-ferramentas')
  token = w.token
  workerId = w.id
})

afterAll(async () => {
  await db.$disconnect()
})

type Config = Parameters<typeof configurarIdeia>[2]

const config = (extra: Partial<Config> = {}): Config => ({
  parceiro: 'claude:opus',
  autonomiaDoPlanejamento: 'assistido',
  aprovacaoVisual: 'cada_tela',
  nivelDeExecucao: 'aprovar_desenho',
  escopo: { clientes: [clinica], projetos: [agenda], padroes: false },
  ferramentas: {},
  ...extra,
})

async function ideia(extra: Partial<Config> = {}): Promise<string> {
  const { ideiaId } = await criarIdeia(
    admin,
    { origem: 'ideia', texto: 'Retorno de consultas', clienteId: clinica },
    min(-60),
  )
  await configurarIdeia(admin, ideiaId, config(extra), min(-60))
  return ideiaId
}

async function turno(agora: Date = AGORA): Promise<TarefaParaWorker> {
  const r = await pedirTarefa(`Bearer ${token}`, agora, 'planejamento,estudio')
  const t = (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
  expect(t?.finalidade).toBe('conversar')
  return t!
}

async function usar(turnoId: string, corpo: unknown, autorizacao: string = `Bearer ${token}`) {
  return usarFerramenta(
    autorizacao,
    turnoId,
    {
      authorization: autorizacao,
      contentType: 'application/json',
      contentLength: null,
      corpo: async () => JSON.stringify(corpo),
    },
    AGORA,
  )
}

type Conhecimento = {
  ferramenta: 'conhecimento'
  itens: { ref: string; titulo: string; situacao: string }[]
  trechos: { ref: string; fonte: string; trecho: string }[]
}

async function item(
  titulo: string,
  escopo: { clienteId?: string | null; projetoId?: string | null },
  extra: Record<string, unknown> = {},
): Promise<string> {
  return (
    await db.itemDeConhecimento.create({
      data: {
        chave: randomUUID(),
        camada: escopo.projetoId ? 'projeto' : 'empresa',
        clienteId: escopo.clienteId ?? null,
        projetoId: escopo.projetoId ?? null,
        titulo,
        resumo: `${titulo}: retorno das consultas.`,
        versao: '2026-11-30',
        situacao: 'confirmado',
        ...extra,
      },
    })
  ).id
}

async function fonte(
  titulo: string,
  texto: string,
  escopo: { clienteId?: string | null; ideiaId?: string | null },
): Promise<string> {
  const f = await db.fonteDeConhecimento.create({
    data: {
      titulo,
      tipo: 'texto',
      clienteId: escopo.clienteId ?? null,
      ideiaId: escopo.ideiaId ?? null,
      criadaPorId: admin.usuarioId,
      revisoes: {
        create: {
          numero: 1,
          hash: randomUUID(),
          tamanho: texto.length,
          mime: 'text/plain',
          fragmentos: { create: { ordem: 0, texto } },
        },
      },
    },
  })
  return f.id
}

async function conhecimento(turnoId: string, consulta = 'retorno'): Promise<Conhecimento> {
  const r = await usar(turnoId, { ferramenta: 'conhecimento', consulta })
  expect(r.status).toBe(200)
  return r.corpo as Conhecimento
}

const responder = (turnoId: string, saida: unknown) =>
  receberResultadoDoTurno(
    workerId,
    {
      idExterno: randomUUID(),
      turnoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: 'opus', saida },
    },
    AGORA,
  )

describe('ferramenta conhecimento: só o escopo da ideia', () => {
  test('item de cliente fora do escopo não volta', async () => {
    const daClinica = await item('Retorno em até 30 dias', { clienteId: clinica })
    await item('Retorno da padaria', { clienteId: padaria })
    await ideia()
    const r = await conhecimento((await turno()).execucaoId)
    expect(r.itens.map((i) => i.titulo)).toEqual(['Retorno em até 30 dias'])
    expect(r.itens[0]!.ref).toBe(`item:${daClinica}@2026-11-30`)
  })

  test('item de projeto de outro cliente não volta', async () => {
    await item('Retorno no portal', { projetoId: portal })
    await item('Retorno na agenda', { projetoId: agenda })
    await ideia()
    const r = await conhecimento((await turno()).execucaoId)
    expect(r.itens.map((i) => i.titulo)).toEqual(['Retorno na agenda'])
  })

  test('item da empresa só com padrões', async () => {
    await item('Retorno padrão da empresa', {})
    await ideia()
    expect((await conhecimento((await turno()).execucaoId)).itens).toEqual([])
  })

  test('item da empresa volta com padrões marcados', async () => {
    await item('Retorno padrão da empresa', {})
    await ideia({ escopo: { clientes: [clinica], projetos: [], padroes: true } })
    const r = await conhecimento((await turno()).execucaoId)
    expect(r.itens.map((i) => i.titulo)).toEqual(['Retorno padrão da empresa'])
  })

  test('item restrito, em proposta ou vencido não volta', async () => {
    await item('Retorno restrito', { clienteId: clinica }, { sensibilidade: 'restrita' })
    await item('Retorno em proposta', { clienteId: clinica }, { situacao: 'proposta' })
    await item('Retorno vencido', { clienteId: clinica }, { validoAte: min(-1) })
    await item('Retorno hipótese', { clienteId: clinica }, { situacao: 'hipotese' })
    await ideia()
    const r = await conhecimento((await turno()).execucaoId)
    expect(r.itens.map((i) => i.titulo)).toEqual(['Retorno hipótese'])
  })

  test('trecho de fonte de outra ideia não volta; o da própria ideia e o do cliente voltam', async () => {
    // com padrões marcados: a fonte de outra ideia (sem cliente) não pode passar por "da empresa"
    const ideiaId = await ideia({
      escopo: { clientes: [clinica], projetos: [agenda], padroes: true },
    })
    const outra = (await criarIdeia(admin, { origem: 'ideia', texto: 'Outra coisa' }, min(-90)))
      .ideiaId
    const propria = await fonte('Áudio da ideia', 'o retorno é grátis', { ideiaId })
    await fonte('Áudio de outra ideia', 'o retorno custa caro', { ideiaId: outra })
    await fonte('Reunião da clínica', 'retorno marcado pela recepção', { clienteId: clinica })
    await fonte('Reunião da padaria', 'retorno do pão', { clienteId: padaria })
    const r = await conhecimento((await turno()).execucaoId)
    expect(r.trechos.map((t) => t.fonte).sort()).toEqual(['Reunião da clínica', 'Áudio da ideia'])
    expect(r.trechos.map((t) => t.ref)).toContain(`fonte:${propria}#0`)
  })

  test('fonte de outra ideia com o mesmo cliente do escopo também não volta', async () => {
    await ideia()
    const outra = (
      await criarIdeia(admin, { origem: 'ideia', texto: 'Outra', clienteId: clinica }, min(-90))
    ).ideiaId
    await fonte('Áudio da outra ideia', 'o retorno da outra', {
      ideiaId: outra,
      clienteId: clinica,
    })
    const r = await conhecimento((await turno()).execucaoId)
    expect(r.trechos).toEqual([])
  })

  test('toda consulta fica registrada com a finalidade estudio', async () => {
    const id = await item('Retorno em até 30 dias', { clienteId: clinica })
    await ideia()
    await conhecimento((await turno()).execucaoId)
    const consultas = await db.consultaDeConhecimento.findMany()
    expect(consultas).toHaveLength(1)
    expect(consultas[0]).toMatchObject({
      finalidade: 'estudio',
      resultados: [`item:${id}@2026-11-30`],
    })
  })
})

describe('ferramenta demandas_parecidas', () => {
  test('demanda de projeto fora do escopo não volta mesmo com o cliente marcado', async () => {
    const naAgenda = await criarDemandaV2(agenda, repoAgenda, 'Lembrete de retorno')
    await criarDemandaV2(site, repoSite, 'Página de retorno')
    await ideia()
    const r = await usar((await turno()).execucaoId, {
      ferramenta: 'demandas_parecidas',
      consulta: 'lembrete de retorno',
    })
    expect(r.status).toBe(200)
    const corpo = r.corpo as { demandas: { id: string; ref: string; titulo: string }[] }
    expect(corpo.demandas.map((d) => d.titulo)).toEqual(['Lembrete de retorno'])
    expect(corpo.demandas[0]!.ref).toBe(`demanda:${naAgenda}`)
  })
})

async function anexarPacote(
  ideiaId: string,
  arquivos: { caminho: string; texto: string | null; estado?: string }[],
  estado = 'ativo',
): Promise<{ pacoteId: string; fontes: Record<string, string> }> {
  const pacote = await db.pacoteDaIdeia.create({
    data: { ideiaId, titulo: 'cais.zip', criadoPorId: admin.usuarioId, naoEntraram: [], estado },
  })
  const fontes: Record<string, string> = {}
  for (const [i, a] of arquivos.entries()) {
    const f = await db.fonteDeConhecimento.create({
      data: {
        titulo: a.caminho,
        tipo: 'documento',
        ideiaId,
        pacoteId: pacote.id,
        caminho: a.caminho,
        estado: a.estado ?? 'disponivel',
        criadaEm: min(i),
        criadaPorId: admin.usuarioId,
        revisoes: {
          create: {
            numero: 1,
            hash: `h-${randomUUID()}`,
            tamanho: a.texto?.length ?? 0,
            mime: 'text/markdown',
            fragmentos: a.texto === null ? undefined : { create: [{ ordem: 0, texto: a.texto }] },
          },
        },
      },
    })
    fontes[a.caminho] = f.id
  }
  return { pacoteId: pacote.id, fontes }
}

type Material = {
  ferramenta: 'ler_material'
  arquivos: Record<string, unknown>[]
}

describe('ferramenta ler_material', () => {
  const pedido = (pacoteId: string, caminho: string, secao?: string) => ({
    ferramenta: 'ler_material',
    caminhos: [{ pacoteId, caminho, ...(secao ? { secao } : {}) }],
  })

  test('lê arquivo inteiro, com a ref da fonte', async () => {
    const ideiaId = await ideia()
    const { pacoteId, fontes } = await anexarPacote(ideiaId, [
      { caminho: 'cais/regras.md', texto: '# Regras\n## A\num\n## B\ndois' },
    ])
    const r = await usar((await turno()).execucaoId, pedido(pacoteId, 'cais/regras.md'))
    expect(r.status).toBe(200)
    expect((r.corpo as Material).arquivos).toEqual([
      {
        caminho: 'cais/regras.md',
        texto: '# Regras\n## A\num\n## B\ndois',
        cortado: false,
        ref: `fonte:${fontes['cais/regras.md']}#cais/regras.md`,
      },
    ])
  })

  test('devolve só a seção pedida; seção ausente lista as seções', async () => {
    const ideiaId = await ideia()
    const { pacoteId } = await anexarPacote(ideiaId, [
      { caminho: 'cais/regras.md', texto: '# Regras\n## A\num\n## B\ndois' },
    ])
    const t = await turno()
    const ok = await usar(t.execucaoId, pedido(pacoteId, 'cais/regras.md', 'B'))
    expect((ok.corpo as Material).arquivos[0]).toMatchObject({
      caminho: 'cais/regras.md',
      secao: 'B',
      texto: '## B\ndois',
      cortado: false,
    })
    const falta = await usar(t.execucaoId, pedido(pacoteId, 'cais/regras.md', 'Z'))
    expect((falta.corpo as Material).arquivos).toEqual([
      { caminho: 'cais/regras.md', erro: 'secao_nao_existe', secoes: ['A', 'B'] },
    ])
  })

  test('corta em 20 KB com cortado: true', async () => {
    const ideiaId = await ideia()
    const { pacoteId } = await anexarPacote(ideiaId, [
      { caminho: 'cais/grande.md', texto: 'x'.repeat(25 * 1024) },
    ])
    const r = await usar((await turno()).execucaoId, pedido(pacoteId, 'cais/grande.md'))
    const a = (r.corpo as Material).arquivos[0] as { texto: string; cortado: boolean }
    expect(a.cortado).toBe(true)
    expect(a.texto.length).toBeLessThanOrEqual(20 * 1024)
  })

  test('caminho inexistente, fonte removida e pacote de outra ideia → nao_existe', async () => {
    const primeira = await ideia()
    const segunda = await ideia()
    const pacotes = {
      [primeira]: await anexarPacote(primeira, [
        { caminho: 'cais/a.md', texto: 'a' },
        { caminho: 'cais/velho.md', texto: 'v', estado: 'removida' },
      ]),
      [segunda]: await anexarPacote(segunda, [{ caminho: 'cais/b.md', texto: 'segredo' }]),
    }
    const t = await turno()
    const { ideiaId } = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: t.execucaoId },
    })
    const meu = pacotes[ideiaId!]!
    const alheio = pacotes[ideiaId === primeira ? segunda : primeira]!
    // os parecidos são só os arquivos ativos do pacote desta ideia (nunca o removido nem os da outra)
    const meusAtivos = ideiaId === primeira ? ['cais/a.md'] : ['cais/b.md']
    const [caminhoAlheio] = Object.keys(alheio.fontes)
    const r = await usar(t.execucaoId, {
      ferramenta: 'ler_material',
      caminhos: [
        { pacoteId: meu.pacoteId, caminho: 'cais/nao-tem.md' },
        { pacoteId: meu.pacoteId, caminho: 'cais/velho.md' },
        { pacoteId: alheio.pacoteId, caminho: caminhoAlheio },
      ],
    })
    expect(r.status).toBe(200)
    expect((r.corpo as Material).arquivos).toEqual([
      { caminho: 'cais/nao-tem.md', erro: 'nao_existe', parecidos: meusAtivos },
      { caminho: 'cais/velho.md', erro: 'nao_existe', parecidos: meusAtivos },
      { caminho: caminhoAlheio, erro: 'nao_existe' },
    ])
  })

  test('pasta pedida com / no fim lista os arquivos dela; pasta vazia → nao_existe', async () => {
    const ideiaId = await ideia()
    const { pacoteId } = await anexarPacote(ideiaId, [
      { caminho: 'cais/inventario/STK.md', texto: 's' },
      { caminho: 'cais/inventario/COM.md', texto: 'c' },
      { caminho: 'cais/readme.md', texto: 'r' },
    ])
    const r = await usar((await turno()).execucaoId, {
      ferramenta: 'ler_material',
      caminhos: [
        { pacoteId, caminho: 'cais/inventario/' },
        { pacoteId, caminho: 'cais/nada/' },
      ],
    })
    expect((r.corpo as Material).arquivos).toEqual([
      {
        caminho: 'cais/inventario/',
        pasta: true,
        arquivos: ['cais/inventario/COM.md', 'cais/inventario/STK.md'],
        total: 2,
        cortado: false,
      },
      {
        caminho: 'cais/nada/',
        erro: 'nao_existe',
        parecidos: ['cais/inventario/', 'cais/readme.md'],
      },
    ])
  })

  test('arquivo ainda sem texto (PDF processando) → processando, sem parecidos', async () => {
    const ideiaId = await ideia()
    const { pacoteId } = await anexarPacote(ideiaId, [
      { caminho: 'cais/contrato.pdf', texto: null },
      { caminho: 'cais/a.md', texto: 'a' },
    ])
    const r = await usar((await turno()).execucaoId, pedido(pacoteId, 'cais/contrato.pdf'))
    expect((r.corpo as Material).arquivos).toEqual([
      { caminho: 'cais/contrato.pdf', erro: 'processando' },
    ])
  })

  test('parecidos acima do teto vêm cortados com o total', async () => {
    const ideiaId = await ideia()
    const { pacoteId } = await anexarPacote(
      ideiaId,
      Array.from({ length: 41 }, (_, i) => ({ caminho: `cais/telas/T${i}.md`, texto: 't' })),
    )
    const r = await usar((await turno()).execucaoId, pedido(pacoteId, 'cais/telas/EST.md'))
    const a = (r.corpo as Material).arquivos[0] as { parecidos: string[]; totalDeParecidos: number }
    expect(a.parecidos).toHaveLength(40)
    expect(a.totalDeParecidos).toBe(41)
  })

  test('pacote removido → nao_existe', async () => {
    const ideiaId = await ideia()
    const ativo = await anexarPacote(ideiaId, [{ caminho: 'cais/a.md', texto: 'a' }])
    const removido = await anexarPacote(ideiaId, [{ caminho: 'cais/b.md', texto: 'b' }], 'removido')
    const t = await turno()
    const r = await usar(t.execucaoId, {
      ferramenta: 'ler_material',
      caminhos: [
        { pacoteId: ativo.pacoteId, caminho: 'cais/a.md' },
        { pacoteId: removido.pacoteId, caminho: 'cais/b.md' },
      ],
    })
    expect((r.corpo as Material).arquivos).toMatchObject([
      { caminho: 'cais/a.md', texto: 'a' },
      { caminho: 'cais/b.md', erro: 'nao_existe' },
    ])
  })

  test('a cobertura do turno nasce com o índice e registra o que o agente pediu', async () => {
    const ideiaId = await ideia()
    const { pacoteId } = await anexarPacote(ideiaId, [
      { caminho: 'cais/a.md', texto: '# A\numa' },
      { caminho: 'cais/b.md', texto: 'b' },
    ])
    const t = await turno()
    const antes = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t.execucaoId } })
    expect(antes.cobertura).toMatchObject({ peloIndice: 2, lidos: [], naoLidos: [] })
    await usar(t.execucaoId, {
      ferramenta: 'ler_material',
      caminhos: [
        { pacoteId, caminho: 'cais/a.md' },
        { pacoteId, caminho: 'cais/nao-tem.md' },
      ],
    })
    const depois = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t.execucaoId } })
    expect(depois.cobertura).toMatchObject({
      lidos: ['cais/a.md'],
      naoLidos: ['cais/nao-tem.md'],
    })
  })

  test('sem pacote ativo na ideia a ferramenta não está liberada', async () => {
    await ideia()
    const r = await usar((await turno()).execucaoId, pedido(randomUUID(), 'cais/a.md'))
    expect(r).toEqual({ status: 403, corpo: { erro: 'Ferramenta não liberada.' } })
  })

  test('mais de 5 caminhos é pedido inválido', async () => {
    const ideiaId = await ideia()
    const { pacoteId } = await anexarPacote(ideiaId, [{ caminho: 'cais/a.md', texto: 'a' }])
    const r = await usar((await turno()).execucaoId, {
      ferramenta: 'ler_material',
      caminhos: Array.from({ length: 6 }, () => ({ pacoteId, caminho: 'cais/a.md' })),
    })
    expect(r.status).toBe(422)
  })

  test('a ref devolvida é aceita como fonte de decisão no aplicar', async () => {
    const ideiaId = await ideia()
    const { pacoteId, fontes } = await anexarPacote(ideiaId, [
      { caminho: 'cais/regras.md', texto: '# Regras\nretorno em 30 dias' },
    ])
    const t = await turno()
    const r = await usar(t.execucaoId, pedido(pacoteId, 'cais/regras.md'))
    const ref = ((r.corpo as Material).arquivos[0] as { ref: string }).ref
    expect(ref).toBe(`fonte:${fontes['cais/regras.md']}#cais/regras.md`)
    await responder(t.execucaoId, {
      mensagem: 'Está no pacote.',
      ferramentasUsadas: [
        { nome: 'ler_material', resumo: '1 arquivo', fontes: [{ rotulo: 'Regras', ref }] },
      ],
      propostas: {
        decisoes: [
          { texto: 'Retorno em 30 dias', ref },
          { texto: 'Ref inventada', ref: `fonte:${randomUUID()}#cais/regras.md` },
        ],
      },
    })
    const decisoes = await db.registroDaIdeia.findMany({
      where: { ideiaId, tipo: 'decisao' },
      orderBy: { texto: 'asc' },
    })
    expect(decisoes.map((d) => [d.texto, d.estado])).toEqual([
      ['Ref inventada', 'proposta'],
      ['Retorno em 30 dias', 'proposta'],
    ])
    // a ref devolvida fica guardada como fonte da decisão; a inventada é descartada
    expect(decisoes[1]!.origem).toMatchObject({ ref })
    expect(decisoes[0]!.origem).not.toHaveProperty('ref')
    const mensagem = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId, autor: 'parceiro' },
    })
    expect(mensagem.ferramentas).toEqual([
      { nome: 'ler_material', resumo: '1 arquivo', fontes: [{ rotulo: 'Regras', ref }] },
    ])
  })
})

describe('ferramenta ler_projeto', () => {
  test('projeto do escopo devolve os repositórios para o worker ler', async () => {
    await ideia()
    const r = await usar((await turno()).execucaoId, {
      ferramenta: 'ler_projeto',
      projetoId: agenda,
      caminhos: ['README.md'],
    })
    expect(r).toEqual({
      status: 200,
      corpo: { ferramenta: 'ler_projeto', repositorios: ['exemplo/agenda'] },
    })
  })

  test('ler_projeto só autoriza: a ref é do projeto, não dos caminhos pedidos', async () => {
    await ideia()
    const t = await turno()
    await usar(t.execucaoId, { ferramenta: 'ler_projeto', projetoId: agenda, caminhos: ['.env'] })
    const guardado = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t.execucaoId } })
    expect(guardado.ferramentas).toMatchObject({
      chamadas: [{ nome: 'ler_projeto', refs: [`projeto:${agenda}`] }],
    })
  })

  test('caminho recusado pelo worker não pode ser citado; caminho lido pode', async () => {
    const ideiaId = await ideia()
    const t = await turno()
    await usar(t.execucaoId, {
      ferramenta: 'ler_projeto',
      projetoId: agenda,
      caminhos: ['LEIA.md', '.env'],
    })
    // o worker leu só o LEIA.md (o .env foi recusado); um caminho que não foi pedido não entra
    const lido = await usar(t.execucaoId, {
      leitura: { projetoId: agenda, caminhos: ['LEIA.md', 'outro.md'] },
    })
    expect(lido).toEqual({ status: 200, corpo: { refs: [`projeto:${agenda}:LEIA.md`] } })
    await responder(t.execucaoId, {
      mensagem: 'Li o projeto.',
      propostas: {
        materiais: [
          { titulo: 'Leia-me', tipo: 'referencia', ref: `projeto:${agenda}:LEIA.md` },
          { titulo: 'Segredos', tipo: 'referencia', ref: `projeto:${agenda}:.env` },
          { titulo: 'O projeto', tipo: 'referencia', ref: `projeto:${agenda}` },
        ],
      },
    })
    const materiais = await db.materialDaIdeia.findMany({
      where: { ideiaId },
      orderBy: { titulo: 'asc' },
    })
    expect(materiais.map((m) => [m.titulo, (m.origem as { ref: string | null }).ref])).toEqual([
      ['Leia-me', `projeto:${agenda}:LEIA.md`],
      ['O projeto', `projeto:${agenda}`],
      ['Segredos', null],
    ])
  })

  test('leitura sem ler_projeto antes no turno → 403', async () => {
    await ideia()
    const t = await turno()
    const r = await usar(t.execucaoId, { leitura: { projetoId: agenda, caminhos: ['LEIA.md'] } })
    expect(r.status).toBe(403)
  })

  test('leitura de projeto que saiu do escopo → 403', async () => {
    const ideiaId = await ideia()
    const t = await turno()
    await usar(t.execucaoId, {
      ferramenta: 'ler_projeto',
      projetoId: agenda,
      caminhos: ['LEIA.md'],
    })
    await configurarIdeia(
      admin,
      ideiaId,
      config({ escopo: { clientes: [clinica], projetos: [], padroes: false } }),
      min(1),
    )
    const r = await usar(t.execucaoId, { leitura: { projetoId: agenda, caminhos: ['LEIA.md'] } })
    expect(r).toEqual({ status: 403, corpo: { erro: 'Fora do escopo.' } })
  })

  test('ler_projeto fora do escopo e projeto inexistente dão a mesma resposta 403', async () => {
    await ideia()
    const t = await turno()
    const fora = await usar(t.execucaoId, { ferramenta: 'ler_projeto', projetoId: portal })
    const inventado = await usar(t.execucaoId, {
      ferramenta: 'ler_projeto',
      projetoId: randomUUID(),
    })
    expect(fora).toEqual({ status: 403, corpo: { erro: 'Fora do escopo.' } })
    expect(inventado).toEqual(fora)
  })
})

describe('regras do endpoint', () => {
  test('ferramenta em modo nao → 403', async () => {
    await ideia({ ferramentas: { conhecimento: 'nao' } })
    const r = await usar((await turno()).execucaoId, {
      ferramenta: 'conhecimento',
      consulta: 'retorno',
    })
    expect(r).toEqual({ status: 403, corpo: { erro: 'Ferramenta não liberada.' } })
  })

  test('manual sem pedido do dono → 403; com chip → 200', async () => {
    const ideiaId = await ideia({ ferramentas: { demandas_parecidas: 'manual' } })
    const pedido = { ferramenta: 'demandas_parecidas', consulta: 'retorno' }
    const t1 = await turno()
    expect((await usar(t1.execucaoId, pedido)).status).toBe(403)
    await responder(t1.execucaoId, { mensagem: 'Certo.' })
    await responderNaIdeia(
      admin,
      ideiaId,
      { texto: 'Já existe algo assim?', opcao: null, ferramentasPedidas: ['demandas_parecidas'] },
      min(1),
    )
    const t2 = await turno(min(2))
    expect((await usar(t2.execucaoId, pedido)).status).toBe(200)
  })

  test('décima chamada → 429', async () => {
    await ideia()
    const t = await turno()
    const pedido = { ferramenta: 'conhecimento', consulta: 'retorno' }
    for (let i = 0; i < MAX_CHAMADAS_POR_TURNO; i++) {
      expect((await usar(t.execucaoId, pedido)).status).toBe(200)
    }
    expect((await usar(t.execucaoId, pedido)).status).toBe(429)
  })

  test('turno encerrado → 409', async () => {
    await ideia()
    const t = await turno()
    await db.turnoDePlanejamento.update({
      where: { id: t.execucaoId },
      data: { encerradoEm: AGORA },
    })
    const r = await usar(t.execucaoId, { ferramenta: 'conhecimento', consulta: 'retorno' })
    expect(r).toEqual({ status: 409, corpo: { resultado: 'obsoleto' } })
  })

  test('token de outro worker → 409', async () => {
    await ideia()
    const t = await turno()
    const outro = await criarWorker(admin, 'oficina-outra')
    const r = await usar(
      t.execucaoId,
      { ferramenta: 'conhecimento', consulta: 'retorno' },
      `Bearer ${outro.token}`,
    )
    expect(r).toEqual({ status: 409, corpo: { resultado: 'obsoleto' } })
  })

  test('token inválido → 401; corpo fora do contrato → 422', async () => {
    await ideia()
    const t = await turno()
    const pedido = { ferramenta: 'conhecimento', consulta: 'retorno' }
    expect((await usar(t.execucaoId, pedido, 'Bearer fw_invalido')).status).toBe(401)
    expect((await usar(t.execucaoId, { ferramenta: 'navegar', url: 'x' })).status).toBe(422)
  })

  test('escopo mudado no meio do turno vale na chamada seguinte', async () => {
    await item('Retorno em até 30 dias', { clienteId: clinica })
    const ideiaId = await ideia()
    const t = await turno()
    expect((await conhecimento(t.execucaoId)).itens).toHaveLength(1)
    const lerAgenda = { ferramenta: 'ler_projeto', projetoId: agenda }
    expect((await usar(t.execucaoId, lerAgenda)).status).toBe(200)

    await configurarIdeia(
      admin,
      ideiaId,
      config({ escopo: { clientes: [], projetos: [], padroes: false } }),
      min(1),
    )
    expect((await conhecimento(t.execucaoId)).itens).toEqual([])
    expect(await usar(t.execucaoId, lerAgenda)).toEqual({
      status: 403,
      corpo: { erro: 'Fora do escopo.' },
    })
  })

  test('chamadas ficam no turno e o aplicarDaConversa aceita só as refs devolvidas', async () => {
    const confirmado = await item('Retorno só até 30 dias', { clienteId: clinica })
    const ideiaId = await ideia()
    const t = await turno()
    const ref = (await conhecimento(t.execucaoId)).itens[0]!.ref
    expect(ref).toBe(`item:${confirmado}@2026-11-30`)
    const guardado = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: t.execucaoId },
    })
    expect(guardado.ferramentas).toMatchObject({
      chamadas: [{ nome: 'conhecimento', refs: [ref] }],
    })

    const inventada = `item:${randomUUID()}@2026-11-30`
    await responder(t.execucaoId, {
      mensagem: 'O retorno vale por 30 dias.',
      ferramentasUsadas: [
        {
          nome: 'conhecimento',
          resumo: '1 achado',
          fontes: [
            { rotulo: 'Retorno só até 30 dias', ref },
            { rotulo: 'Inventada', ref: inventada },
          ],
        },
      ],
      propostas: {
        decisoes: [
          { texto: 'Retorno só até 30 dias', ref },
          { texto: 'Retorno grátis sempre', ref: inventada },
        ],
      },
    })
    const decisoes = await db.registroDaIdeia.findMany({
      where: { ideiaId, tipo: 'decisao' },
      orderBy: { texto: 'asc' },
    })
    expect(decisoes.map((d) => [d.texto, d.estado])).toEqual([
      ['Retorno grátis sempre', 'proposta'],
      ['Retorno só até 30 dias', 'aprovada'],
    ])
    expect(decisoes[1]!.origem).toMatchObject({ doCliente: true, ref })
    expect(decisoes[0]!.origem).not.toHaveProperty('ref')
    const mensagem = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId, autor: 'parceiro' },
    })
    expect(mensagem.ferramentas).toEqual([
      {
        nome: 'conhecimento',
        resumo: '1 achado',
        fontes: [{ rotulo: 'Retorno só até 30 dias', ref }],
      },
    ])
  })

  test('módulo desligado → 404', async () => {
    await ideia()
    const t = await turno()
    modulos.estudio = false
    const r = await usar(t.execucaoId, { ferramenta: 'conhecimento', consulta: 'retorno' })
    expect(r.status).toBe(404)
  })
})

describe('projeto arquivado fica de fora', () => {
  test('item, trecho e demanda de projeto arquivado não voltam', async () => {
    await item('Retorno na agenda', { projetoId: agenda })
    await db.fonteDeConhecimento.update({
      where: { id: await fonte('Reunião da agenda', 'retorno na agenda', {}) },
      data: { projetoId: agenda },
    })
    await criarDemandaV2(agenda, repoAgenda, 'Lembrete de retorno')
    await ideia()
    const t = await turno()
    await db.projeto.update({ where: { id: agenda }, data: { arquivadoEm: AGORA } })
    const r = await conhecimento(t.execucaoId)
    expect(r.itens).toEqual([])
    expect(r.trechos).toEqual([])
    const d = await usar(t.execucaoId, { ferramenta: 'demandas_parecidas', consulta: 'retorno' })
    expect((d.corpo as { demandas: unknown[] }).demandas).toEqual([])
  })
})

describe('projetos de vários clientes ou sem cliente', () => {
  test('item de projeto de vários clientes só volta com todos eles marcados', async () => {
    const conjunto = (
      await db.projeto.create({
        data: {
          nome: 'Conjunto Exemplo',
          nomeNormalizado: 'conjunto exemplo',
          clientes: { create: [{ clienteId: clinica }, { clienteId: padaria }] },
        },
      })
    ).id
    await item('Retorno do conjunto', { projetoId: conjunto })
    await ideia({ escopo: { clientes: [clinica], projetos: [], padroes: false } })
    expect((await conhecimento((await turno()).execucaoId)).itens).toEqual([])

    await db.turnoDePlanejamento.deleteMany()
    await db.ideia.updateMany({ data: { estado: 'arquivada' } })
    await ideia({ escopo: { clientes: [clinica, padaria], projetos: [], padroes: false } })
    const r = await conhecimento((await turno()).execucaoId)
    expect(r.itens.map((i) => i.titulo)).toEqual(['Retorno do conjunto'])
  })

  test('item de projeto sem cliente só volta com o projeto marcado', async () => {
    const interno = (
      await db.projeto.create({
        data: { nome: 'Interno Exemplo', nomeNormalizado: 'interno exemplo' },
      })
    ).id
    await item('Retorno interno', { projetoId: interno })
    await ideia({ escopo: { clientes: [clinica], projetos: [], padroes: true } })
    expect((await conhecimento((await turno()).execucaoId)).itens).toEqual([])

    await db.turnoDePlanejamento.deleteMany()
    await db.ideia.updateMany({ data: { estado: 'arquivada' } })
    await ideia({ escopo: { clientes: [], projetos: [interno], padroes: false } })
    const r = await conhecimento((await turno()).execucaoId)
    expect(r.itens.map((i) => i.titulo)).toEqual(['Retorno interno'])
  })
})

describe('medida das ferramentas (E21)', () => {
  const ferramentasDoTurno = async (turnoId: string) =>
    (await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: turnoId } })).ferramentas as {
      chamadas: { nome: string; ms?: number; msNoWorker?: number }[]
      doCli?: Record<string, number>
    }

  const responderCom = (turnoId: string, extra: { tokens?: number; ferramentasDoCli?: unknown }) =>
    receberResultadoDoTurno(
      workerId,
      {
        idExterno: randomUUID(),
        turnoId,
        geracao: 1,
        resultado: {
          tipo: 'turno',
          modelo: 'opus',
          saida: { mensagem: 'Pesquisei.' },
          ...(extra.ferramentasDoCli === undefined
            ? {}
            : { ferramentasDoCli: extra.ferramentasDoCli }),
        },
        ...(extra.tokens === undefined ? {} : { tokens: extra.tokens }),
      },
      AGORA,
    )

  test('chamada da base de conhecimento grava ms', async () => {
    await ideia()
    const t = await turno()
    await conhecimento(t.execucaoId)
    const [chamada] = (await ferramentasDoTurno(t.execucaoId)).chamadas
    expect(chamada!.nome).toBe('conhecimento')
    expect(Number.isInteger(chamada!.ms)).toBe(true)
    expect(chamada!.ms).toBeGreaterThanOrEqual(0)
    expect(chamada!.ms).toBeLessThan(60_000)
  })

  test('leitura do projeto guarda o tempo do worker, limitado; negativo é ignorado', async () => {
    await ideia()
    const t = await turno()
    await usar(t.execucaoId, { ferramenta: 'ler_projeto', projetoId: agenda, caminhos: [] })
    expect(
      (await usar(t.execucaoId, { leitura: { projetoId: agenda, caminhos: [], ms: 1e12 } })).status,
    ).toBe(200)
    expect((await ferramentasDoTurno(t.execucaoId)).chamadas[0]!.msNoWorker).toBe(600_000)
    expect(
      (await usar(t.execucaoId, { leitura: { projetoId: agenda, caminhos: [], ms: -3 } })).status,
    ).toBe(200)
    expect((await ferramentasDoTurno(t.execucaoId)).chamadas[0]!.msNoWorker).toBe(600_000)
    await usar(t.execucaoId, { leitura: { projetoId: agenda, caminhos: [], ms: 1500 } })
    expect((await ferramentasDoTurno(t.execucaoId)).chamadas[0]!.msNoWorker).toBe(1500)
  })

  test('ferramentasDoCli com nome desconhecido é descartado', async () => {
    const ideiaId = await ideia()
    await db.ideia.update({ where: { id: ideiaId }, data: { webLiberadaEm: min(-30) } })
    const t = await turno()
    expect(
      await responderCom(t.execucaoId, {
        ferramentasDoCli: { WebSearch: 3, Bash: 9, mcp__playwright__browser_navigate: 99 },
      }),
    ).toBe('aplicado')
    expect((await ferramentasDoTurno(t.execucaoId)).doCli).toEqual({
      WebSearch: 3,
      mcp__playwright__browser_navigate: 50,
    })
  })

  test('ferramentasDoCli fora do formato não derruba o turno', async () => {
    const ideiaId = await ideia()
    await db.ideia.update({ where: { id: ideiaId }, data: { webLiberadaEm: min(-30) } })
    const t = await turno()
    expect(await responderCom(t.execucaoId, { ferramentasDoCli: 'muitas' })).toBe('aplicado')
    expect((await ferramentasDoTurno(t.execucaoId)).doCli).toBeUndefined()
  })

  test('ferramentasDoCli de turno sem a web liberada não é gravado', async () => {
    await ideia()
    const t = await turno()
    expect(await responderCom(t.execucaoId, { ferramentasDoCli: { WebSearch: 2 } })).toBe(
      'aplicado',
    )
    expect((await ferramentasDoTurno(t.execucaoId)).doCli).toBeUndefined()
  })

  test('turno conversar grava tokens', async () => {
    await ideia()
    const t = await turno()
    expect(await responderCom(t.execucaoId, { tokens: 1234 })).toBe('aplicado')
    const guardado = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: t.execucaoId },
    })
    expect(guardado.tokens).toBe(1234)
    expect(guardado.encerradoEm).toEqual(AGORA)
  })
})
