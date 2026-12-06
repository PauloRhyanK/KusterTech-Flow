import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { arquivarIdeia, configurarIdeia, criarIdeia } from '@/modules/estudio/service'
import { candidatasAoTurno, type PacoteDaConversa } from '@/modules/estudio/turno'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { obterDesempenho } from '@/modules/fabrica-operacao/queries-do-desempenho'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import { DURACAO_DA_RESERVA_MS } from '@/modules/fabrica-operacao/reserva'
import {
  criarWorker,
  pegarTarefa,
  registrarPlanoAprovado,
  type TarefaParaWorker,
} from '@/modules/fabrica-operacao/service'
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
let agenda: string
let repositorioId: string
let workerId: string
let token: string

beforeEach(async () => {
  modulos.estudio = true
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-estudio@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  agenda = (
    await db.projeto.create({
      data: {
        nome: 'Agenda Exemplo',
        nomeNormalizado: 'agenda exemplo',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9201),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/agenda',
        urlHtml: 'https://github.com/exemplo/agenda',
        privado: false,
        projetoId: agenda,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  const w = await criarWorker(admin, 'oficina-estudio')
  workerId = w.id
  token = w.token
})

afterAll(async () => {
  await db.$disconnect()
})

type Config = Parameters<typeof configurarIdeia>[2]

const CONFIG: Config = {
  parceiro: 'claude:opus',
  autonomiaDoPlanejamento: 'assistido',
  aprovacaoVisual: 'cada_tela',
  nivelDeExecucao: 'aprovar_desenho',
  escopo: { clientes: [], projetos: [], padroes: false },
  ferramentas: {},
}

/** Uma ideia em conversa (explorando), com a primeira mensagem do dono. */
async function ideiaEmConversa(extra: Partial<Config> = {}): Promise<string> {
  const { ideiaId } = await criarIdeia(
    admin,
    { origem: 'ideia', texto: 'Agenda online', clienteId: clinica },
    min(-60),
  )
  await configurarIdeia(
    admin,
    ideiaId,
    { ...CONFIG, escopo: { clientes: [clinica], projetos: [], padroes: false }, ...extra },
    min(-60),
  )
  return ideiaId
}

async function pedir(
  agora: Date = AGORA,
  capacidades: string | null = 'planejamento,estudio',
): Promise<TarefaParaWorker | null> {
  const r = await pedirTarefa(`Bearer ${token}`, agora, capacidades)
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

const conversa = (t: TarefaParaWorker | null): PacoteDaConversa => {
  expect(t?.finalidade).toBe('conversar')
  return t!.conversa!
}

async function responder(
  t: TarefaParaWorker,
  saida: unknown,
  agora: Date = AGORA,
  idExterno: string = randomUUID(),
) {
  return receberResultadoDoTurno(
    workerId,
    {
      idExterno,
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: t.modelo ?? 'opus', saida },
    },
    agora,
  )
}

const falhar = (t: TarefaParaWorker, agora: Date) => responder(t, { semMensagem: true }, agora)

const doDono = (ideiaId: string, texto: string, agora: Date) =>
  db.mensagemDaIdeia.create({ data: { ideiaId, autor: 'dono', texto, criadaEm: agora } })

const ETAPA = (chave: string) => ({
  chave,
  tipo: 'implementacao' as const,
  papel: 'engenheiro',
  instrucoes: `Faça ${chave}.`,
  verificacao: 'pnpm test',
  repositorioId,
  arquivos: [`src/${chave}/**`],
  dependeDe: [],
  prioridade: 0,
})

async function etapaPendente(): Promise<void> {
  const demandaId = await criarDemandaV2(agenda, repositorioId, 'Piloto')
  await db.demanda.update({ where: { id: demandaId }, data: { nivel: 'VAI_SOZINHO' } })
  await registrarPlanoAprovado(admin, {
    demandaId,
    conteudo: { objetivo: 'teste' },
    etapas: [ETAPA('a')],
  })
}

describe('turno conversar na fila', () => {
  test('worker com a capacidade estudio recebe a conversa antes do planejador e antes de uma etapa pendente', async () => {
    await criarDemandaV2(agenda, repositorioId)
    await etapaPendente()
    const ideiaId = await ideiaEmConversa()

    const primeira = await pedir()
    expect(primeira).toMatchObject({
      finalidade: 'conversar',
      papel: 'parceiro',
      etapaChave: 'estudio',
      tipoDaEtapa: 'leitura',
      repo: '',
      modelo: 'opus',
      conta: 'fabrica',
      executor: 'claude',
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: primeira!.execucaoId },
    })
    expect(turno).toMatchObject({ ideiaId, demandaId: null, finalidade: 'conversar' })

    expect((await pedir())?.finalidade).toBe('planejar')
    expect((await pedir())?.finalidade).toBe('executar')
  })

  test('a etapa que já está executando não é tocada', async () => {
    await etapaPendente()
    const outro = await criarWorker(admin, 'oficina-2')
    const rodando = await pegarTarefa(outro.id, AGORA)
    expect(rodando).not.toBeNull()
    const ler = () =>
      db.execucaoOperacional.findUniqueOrThrow({
        where: { id: rodando!.execucaoId },
        include: { etapa: true },
      })
    const antes = await ler()
    await ideiaEmConversa()
    expect((await pedir(min(1)))?.finalidade).toBe('conversar')
    const depois = await ler()
    expect(depois.reservaExpiraEm).toEqual(antes.reservaExpiraEm)
    expect(depois.workerId).toBe(antes.workerId)
    expect(depois.etapa.estado).toBe(antes.etapa.estado)
    expect(depois.encerradaEm).toBeNull()
  })

  test('worker sem a capacidade estudio nunca recebe conversar', async () => {
    await ideiaEmConversa()
    expect(await pedir(AGORA, 'planejamento')).toBeNull()
    expect(await pedir(AGORA, null)).toBeNull()
  })

  test('módulo estudio desligado: nenhum turno de conversa', async () => {
    await ideiaEmConversa()
    modulos.estudio = false
    expect(await pedir()).toBeNull()
  })

  test('ideia em rascunho não gera turno', async () => {
    await criarIdeia(admin, { origem: 'ideia', texto: 'Só um rascunho' })
    expect(await pedir()).toBeNull()
  })
})

describe('plano mestre de etapa não acorda a ideia', () => {
  test('só o plano sem etapa em consolidando faz a ideia ter a vez; o de etapa, não', async () => {
    const ideiaId = await ideiaEmConversa()
    const t1 = await pedir()
    await responder(t1!, { mensagem: 'Oi.' })
    expect(await pedir(min(1))).toBeNull()

    const roteiro = await db.roteiro.create({ data: { ideiaId, estado: 'aprovado' } })
    const etapa = await db.etapaDoRoteiro.create({
      data: {
        roteiroId: roteiro.id,
        chave: 'e1',
        titulo: 'Etapa 1',
        objetivo: 'Objetivo',
        criteriosDeSaida: [],
        foraDoEscopo: [],
      },
    })
    const plano = await db.planoMestre.create({
      data: {
        ideiaId,
        projetoId: agenda,
        titulo: 'Plano',
        estado: 'consolidando',
        etapaId: etapa.id,
      },
    })
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).not.toContain(ideiaId)
    expect(await pedir(min(2))).toBeNull()

    await db.planoMestre.update({ where: { id: plano.id }, data: { etapaId: null } })
    // com o roteiro aprovado, nem o plano da ideia volta (C1)
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).not.toContain(ideiaId)
    await db.roteiro.update({ where: { id: roteiro.id }, data: { estado: 'cancelado' } })
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).toContain(ideiaId)
    expect((await pedir(min(3)))?.finalidade).toBe('consolidar')
  })
})

describe('pacote da conversa', () => {
  test('leva decisões aprovadas, pendências abertas, materiais, as últimas 30 mensagens e o escopo com nomes', async () => {
    const ideiaId = await ideiaEmConversa({
      escopo: { clientes: [clinica], projetos: [agenda], padroes: true },
    })
    const registro = (tipo: string, texto: string, estado: string, bloqueia = false) =>
      db.registroDaIdeia.create({
        data: { ideiaId, tipo, texto, estado, bloqueia, origem: {} },
      })
    const ok = await registro('decisao', 'Paciente marca sem conta.', 'aprovada')
    await registro('decisao', 'Cancelar por SMS.', 'recusada')
    const proposta = await registro('decisao', 'Lembrete um dia antes.', 'proposta')
    const aberta = await registro('pendencia', 'Quem pode cancelar?', 'aberta', true)
    await registro('pendencia', 'Já resolvida', 'resolvida')
    await db.materialDaIdeia.create({
      data: { ideiaId, tipo: 'referencia', titulo: 'Reunião 12/11' },
    })
    for (let i = 0; i < 34; i++) {
      await db.mensagemDaIdeia.create({
        data: {
          ideiaId,
          autor: i % 2 === 0 ? 'parceiro' : 'dono',
          texto: `mensagem ${i}`,
          criadaEm: min(-50 + i),
        },
      })
    }
    const p = conversa(await pedir())
    expect(p.ideia).toEqual({
      titulo: 'Agenda online',
      origem: 'ideia',
      projeto: null,
      cliente: { id: clinica, nome: 'Clínica Exemplo' },
    })
    expect(p.autonomia).toBe('assistido')
    expect(p.motivo).toBe('mensagem')
    expect(p.podeContinuar).toBe(true)
    expect(p.painel).toEqual({
      decisoesAprovadas: [{ id: ok.id, texto: 'Paciente marca sem conta.' }],
      decisoesPropostas: [{ id: proposta.id, texto: 'Lembrete um dia antes.' }],
      pendenciasAbertas: [{ id: aberta.id, texto: 'Quem pode cancelar?', bloqueia: true }],
      materiais: [{ titulo: 'Reunião 12/11', tipo: 'referencia' }],
    })
    expect(p.mensagens).toHaveLength(30)
    expect(p.mensagens.at(-1)).toMatchObject({ autor: 'dono', texto: 'mensagem 33' })
    expect(p.mensagens[0]).toMatchObject({ texto: 'mensagem 4' })
    expect(p.escopo).toEqual({
      clientes: [{ id: clinica, nome: 'Clínica Exemplo' }],
      projetos: [{ id: agenda, nome: 'Agenda Exemplo' }],
      padroes: true,
    })
    expect(p.ferramentas).toEqual({
      liberadas: ['conhecimento', 'demandas_parecidas', 'ler_projeto', 'diagramas_e_telas'],
      web: false,
    })
    expect(p.limites).toEqual({ rodadasDeFerramenta: 3, pedidosPorRodada: 3 })
    expect(p.repositorio).toBeNull()
  })

  test('evolução com o projeto no escopo leva o repositório', async () => {
    const { ideiaId } = await criarIdeia(admin, {
      origem: 'evolucao',
      texto: 'Melhorar a agenda',
      clienteId: clinica,
      projetoId: agenda,
    })
    await configurarIdeia(admin, ideiaId, {
      ...CONFIG,
      escopo: { clientes: [], projetos: [agenda], padroes: false },
    })
    const t = await pedir()
    expect(t?.repo).toBe('exemplo/agenda')
    expect(conversa(t).repositorio).toBe('exemplo/agenda')
    expect(conversa(t).ideia.projeto).toEqual({ id: agenda, nome: 'Agenda Exemplo' })
  })

  test('mudar a autonomia depois de um turno: o pacote seguinte traz a nova', async () => {
    const ideiaId = await ideiaEmConversa()
    const t1 = await pedir()
    expect(conversa(t1).autonomia).toBe('assistido')
    await responder(t1!, { mensagem: 'Entendi.' })
    await configurarIdeia(admin, ideiaId, {
      ...CONFIG,
      autonomiaDoPlanejamento: 'autonomo',
      escopo: { clientes: [clinica], projetos: [], padroes: false },
    })
    await doDono(ideiaId, 'Pode seguir.', min(2))
    expect(conversa(await pedir(min(3))).autonomia).toBe('autonomo')
  })

  test('trocar o parceiro de Opus para Sonnet mantém as decisões e registra sonnet na conta fabrica', async () => {
    const ideiaId = await ideiaEmConversa()
    const t1 = await pedir()
    await responder(t1!, {
      mensagem: 'Proponho uma coisa.',
      propostas: { decisoes: [{ texto: 'Marcação pelo celular.' }] },
    })
    const decisao = await db.registroDaIdeia.findFirstOrThrow({
      where: { ideiaId, tipo: 'decisao' },
    })
    await db.registroDaIdeia.update({ where: { id: decisao.id }, data: { estado: 'aprovada' } })
    await configurarIdeia(admin, ideiaId, {
      ...CONFIG,
      parceiro: 'claude:sonnet',
      escopo: { clientes: [clinica], projetos: [], padroes: false },
    })
    await doDono(ideiaId, 'Continue.', min(2))
    const t2 = await pedir(min(3))
    expect(t2).toMatchObject({ modelo: 'sonnet', conta: 'fabrica' })
    expect(conversa(t2).painel.decisoesAprovadas).toEqual([
      { id: decisao.id, texto: 'Marcação pelo celular.' },
    ])
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: t2!.execucaoId },
    })
    expect(turno).toMatchObject({ modelo: 'sonnet', conta: 'fabrica' })
  })

  async function audio(ideiaId: string, estado: string, criadaEm: Date) {
    const fonte = await db.fonteDeConhecimento.create({
      data: {
        titulo: 'Áudio',
        tipo: 'audio',
        ideiaId,
        criadaPorId: admin.usuarioId,
        duracaoSeg: 40,
      },
    })
    const revisao = await db.revisaoDaFonte.create({
      data: { fonteId: fonte.id, numero: 1, hash: 'h', tamanho: 1, mime: 'audio/webm' },
    })
    await db.tarefaDeConhecimento.create({
      data: { revisaoId: revisao.id, tipo: 'transcrever', estado },
    })
    await db.mensagemDaIdeia.create({
      data: { ideiaId, autor: 'dono', texto: '', fonteId: fonte.id, criadaEm },
    })
  }

  test('áudio com a transcrição que falhou vai como "[áudio sem transcrição]"', async () => {
    const ideiaId = await ideiaEmConversa()
    await audio(ideiaId, 'falhou', min(-1))
    const p = conversa(await pedir())
    expect(p.mensagens.at(-1)).toMatchObject({ autor: 'dono', texto: '[áudio sem transcrição]' })
  })

  test('áudio ainda transcrevendo segura a vez', async () => {
    const ideiaId = await ideiaEmConversa()
    const t1 = await pedir()
    await responder(t1!, { mensagem: 'Oi.' })
    await audio(ideiaId, 'aberta', min(1))
    expect(await pedir(min(2))).toBeNull()
  })
})

describe('pacote anexado no turno', () => {
  async function anexarPacote(
    ideiaId: string,
    arquivos: { caminho: string; texto: string | null; tipo?: string }[],
    estado = 'ativo',
  ): Promise<string> {
    const pacote = await db.pacoteDaIdeia.create({
      data: {
        ideiaId,
        titulo: 'cais.zip',
        criadoPorId: admin.usuarioId,
        naoEntraram: [],
        estado,
      },
    })
    for (const [i, a] of arquivos.entries()) {
      await db.fonteDeConhecimento.create({
        data: {
          titulo: a.caminho,
          tipo: a.tipo ?? 'documento',
          ideiaId,
          pacoteId: pacote.id,
          caminho: a.caminho,
          estado: 'disponivel',
          criadaEm: min(i),
          criadaPorId: admin.usuarioId,
          revisoes: {
            create: {
              numero: 1,
              hash: `h-${randomUUID()}`,
              tamanho: a.texto?.length ?? 0,
              mime: 'text/markdown',
              caminho: null,
              fragmentos: a.texto === null ? undefined : { create: [{ ordem: 0, texto: a.texto }] },
            },
          },
        },
      })
    }
    return pacote.id
  }

  test('o turno da conversa leva pacotes[] com 37 entradas e o README inteiro', async () => {
    const ideiaId = await ideiaEmConversa()
    const arquivos = Array.from({ length: 36 }, (_, i) => ({
      caminho: `cais/doc-${i}.md`,
      texto: `# Documento ${i}\ncorpo`,
    }))
    arquivos.push({ caminho: 'cais/00-README.md', texto: '# Ordem\nleia primeiro' })
    const pacoteId = await anexarPacote(ideiaId, arquivos)
    const p = conversa(await pedir())
    expect(p.pacotes).toHaveLength(1)
    expect(p.pacotes[0]).toMatchObject({ pacoteId, titulo: 'cais.zip', pastas: null })
    expect(p.pacotes[0]!.indice).toHaveLength(37)
    expect(p.pacotes[0]!.readme).toBe('# Ordem\nleia primeiro')
    expect(p.pacotes[0]!.indice).toContainEqual({
      caminho: 'cais/doc-3.md',
      titulo: 'Documento 3',
      tamanho: 'corpo'.length + '# Documento 3\n'.length,
      estado: 'pronto',
    })
  })

  test('fonte de pacote não ocupa vaga de reunioesDaIdeia; PDF sem texto fica processando; pacote removido sai', async () => {
    const ideiaId = await ideiaEmConversa()
    await anexarPacote(ideiaId, [
      { caminho: 'a.md', texto: 'a' },
      { caminho: 'b.md', texto: 'b' },
      { caminho: 'c.md', texto: 'c' },
      { caminho: 'd.md', texto: 'd' },
      { caminho: 'e.pdf', texto: null, tipo: 'pdf' },
    ])
    await anexarPacote(ideiaId, [{ caminho: 'z.md', texto: 'z' }], 'removido')
    await db.fonteDeConhecimento.create({
      data: {
        titulo: 'Avulso',
        tipo: 'documento',
        ideiaId,
        estado: 'disponivel',
        criadaEm: min(-30),
        criadaPorId: admin.usuarioId,
        revisoes: {
          create: {
            numero: 1,
            hash: `h-${randomUUID()}`,
            tamanho: 5,
            mime: 'text/plain',
            fragmentos: { create: [{ ordem: 0, texto: 'Texto avulso.' }] },
          },
        },
      },
    })
    const p = conversa(await pedir())
    expect(p.reunioes.map((r) => r.titulo)).toEqual(['Avulso'])
    expect(p.reunioesDeFora).toEqual([])
    expect(p.pacotes).toHaveLength(1)
    expect(p.pacotes[0]!.indice).toHaveLength(5)
    expect(p.pacotes[0]!.indice!.find((e) => e.caminho === 'e.pdf')).toMatchObject({
      estado: 'processando',
      tamanho: 0,
    })
  })

  test('sem pacote, pacotes[] é vazio', async () => {
    await ideiaEmConversa()
    expect(conversa(await pedir()).pacotes).toEqual([])
  })
})

describe('resultado do turno', () => {
  test('resultado válido grava a mensagem do parceiro, as decisões como proposta e a pergunta como pendência', async () => {
    const ideiaId = await ideiaEmConversa()
    const t = await pedir()
    expect(
      await responder(t!, {
        mensagem: 'Vejo dois caminhos.',
        propostas: {
          decisoes: [{ texto: 'Recepção confirma cada horário.' }],
          materiais: [
            { titulo: 'Agendas de clínicas', tipo: 'pesquisa', resumo: 'Três exemplos.' },
          ],
        },
        pergunta: {
          texto: 'Como o paciente recebe a confirmação?',
          opcoes: ['WhatsApp', 'E-mail'],
          bloqueia: true,
        },
      }),
    ).toBe('aplicado')
    const msg = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId, autor: 'parceiro' },
    })
    expect(msg).toMatchObject({
      texto: 'Vejo dois caminhos.',
      turnoId: t!.execucaoId,
      pergunta: {
        texto: 'Como o paciente recebe a confirmação?',
        opcoes: ['WhatsApp', 'E-mail'],
        bloqueia: true,
      },
    })
    const registros = await db.registroDaIdeia.findMany({
      where: { ideiaId },
      orderBy: { tipo: 'asc' },
    })
    expect(registros).toEqual([
      expect.objectContaining({
        tipo: 'decisao',
        texto: 'Recepção confirma cada horário.',
        estado: 'proposta',
        origem: { mensagemId: msg.id },
      }),
      expect.objectContaining({
        tipo: 'pendencia',
        texto: 'Como o paciente recebe a confirmação?',
        estado: 'aberta',
        bloqueia: true,
        origem: { pergunta: msg.id },
      }),
    ])
    expect(await db.materialDaIdeia.findMany({ where: { ideiaId } })).toEqual([
      expect.objectContaining({
        tipo: 'pesquisa',
        titulo: 'Agendas de clínicas',
        origem: { ref: null, resumo: 'Três exemplos.' },
      }),
    ])
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: t!.execucaoId },
    })
    expect(turno).toMatchObject({
      falhou: false,
      resultado: { tipo: 'turno', modelo: 'opus', continuar: false },
    })
    expect(turno.encerradoEm).not.toBeNull()
    // pergunta aberta: a vez é do dono
    expect(await pedir(min(1))).toBeNull()
  })

  test('resultado de conversar não passa pelo crítico nem responde 500', async () => {
    await ideiaEmConversa()
    const t = await pedir()
    expect(await responder(t!, { mensagem: 'Ok.' })).toBe('aplicado')
    expect(await db.revisaoDoPlano.count()).toBe(0)
  })

  test('resultado repetido com o mesmo idExterno é repetido, sem duplicar a mensagem', async () => {
    const ideiaId = await ideiaEmConversa()
    const t = await pedir()
    expect(await responder(t!, { mensagem: 'Oi.' }, AGORA, 'mesmo-id')).toBe('aplicado')
    expect(await responder(t!, { mensagem: 'Oi.' }, AGORA, 'mesmo-id')).toBe('repetido')
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, autor: 'parceiro' } })).toBe(1)
  })

  test('saída inválida conta falha; três seguidas geram um aviso só', async () => {
    const ideiaId = await ideiaEmConversa()
    let agora = AGORA
    for (let i = 0; i < 3; i++) {
      const t = await pedir(agora)
      expect(t?.finalidade).toBe('conversar')
      expect(await falhar(t!, agora)).toBe('aplicado')
      agora = new Date(agora.getTime() + 60 * 60_000)
    }
    expect(await pedir(agora)).toBeNull()
    expect(await pedir(new Date(agora.getTime() + 60_000))).toBeNull()
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.map((a) => a.texto)).toEqual([
      'Não consegui continuar: o parceiro falhou três vezes seguidas. Escreva aqui para eu tentar de novo.',
    ])
    await doDono(ideiaId, 'Tenta de novo.', new Date(agora.getTime() + 2 * 60_000))
    expect((await pedir(new Date(agora.getTime() + 3 * 60_000)))?.finalidade).toBe('conversar')
  })

  test('falha recua pela ideia: a próxima tentativa espera o recuo', async () => {
    await ideiaEmConversa()
    const t = await pedir()
    await falhar(t!, AGORA)
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: t!.execucaoId },
    })
    expect(turno.falhou).toBe(true)
    expect(turno.tentarDepoisDe).toEqual(min(5))
    expect(await pedir(min(4))).toBeNull()
    expect((await pedir(min(6)))?.finalidade).toBe('conversar')
  })

  test('decisão de item confirmado do conhecimento entra aprovada como "Do cliente"; de proposta, como proposta', async () => {
    const ideiaId = await ideiaEmConversa()
    const item = (chave: string, titulo: string, situacao: string) =>
      db.itemDeConhecimento.create({
        data: {
          chave,
          camada: 'empresa',
          clienteId: clinica,
          titulo,
          resumo: titulo,
          versao: '1',
          situacao,
        },
      })
    const confirmado = await item('retorno', 'Retorno em 30 dias', 'confirmado')
    const pendente = await item('sms', 'Lembrete por SMS', 'proposta')
    const t = await pedir()
    const refOk = `item:${confirmado.id}@1`
    const refPendente = `item:${pendente.id}@1`
    await db.turnoDePlanejamento.update({
      where: { id: t!.execucaoId },
      data: {
        ferramentas: {
          liberadas: ['conhecimento'],
          web: false,
          chamadas: [{ nome: 'conhecimento', refs: [refOk, refPendente] }],
        },
      },
    })
    await responder(t!, {
      mensagem: 'Achei regras.',
      propostas: {
        decisoes: [
          { texto: 'Retorno só até 30 dias da consulta.', ref: refOk },
          { texto: 'Lembrete por SMS.', ref: refPendente },
          { texto: 'Inventada.', ref: `item:${randomUUID()}@1` },
        ],
      },
    })
    const msg = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId, autor: 'parceiro' },
    })
    const decisoes = await db.registroDaIdeia.findMany({ where: { ideiaId, tipo: 'decisao' } })
    expect(decisoes).toHaveLength(3)
    expect(decisoes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          texto: 'Retorno só até 30 dias da consulta.',
          estado: 'aprovada',
          origem: {
            mensagemId: msg.id,
            ref: refOk,
            doCliente: true,
            fonte: 'Retorno em 30 dias',
          },
        }),
        expect.objectContaining({
          texto: 'Lembrete por SMS.',
          estado: 'proposta',
          origem: { mensagemId: msg.id, ref: refPendente },
        }),
        expect.objectContaining({
          texto: 'Inventada.',
          estado: 'proposta',
          origem: { mensagemId: msg.id },
        }),
      ]),
    )
  })
})

describe('ideia fechada e decisões do cliente', () => {
  test('resultado de conversa para ideia arquivada não grava nada', async () => {
    const ideiaId = await ideiaEmConversa()
    const t = await pedir()
    await arquivarIdeia(admin, ideiaId)
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: t!.execucaoId },
    })
    expect(turno.encerradoEm).not.toBeNull()
    expect(turno.resultado).toMatchObject({ tipo: 'obsoleto' })
    expect(
      await responder(t!, {
        mensagem: 'Tarde demais.',
        propostas: { decisoes: [{ texto: 'X.' }] },
      }),
    ).toBe('obsoleto')
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, autor: 'parceiro' } })).toBe(0)
    expect(await db.registroDaIdeia.count({ where: { ideiaId } })).toBe(0)
  })

  test('resultado tardio para ideia que saiu de explorando encerra o turno sem gravar', async () => {
    const ideiaId = await ideiaEmConversa()
    const t = await pedir()
    await db.ideia.update({ where: { id: ideiaId }, data: { estado: 'consolidada' } })
    expect(
      await responder(t!, { mensagem: 'Oi.', propostas: { decisoes: [{ texto: 'X.' }] } }),
    ).toBe('aplicado')
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, autor: 'parceiro' } })).toBe(0)
    expect(await db.registroDaIdeia.count({ where: { ideiaId } })).toBe(0)
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: t!.execucaoId },
    })
    expect(turno).toMatchObject({ falhou: false, resultado: { tipo: 'obsoleto' } })
    expect(turno.encerradoEm).not.toBeNull()
  })

  test('decisão do cliente com substitui fica proposta e não troca a decisão do dono', async () => {
    const ideiaId = await ideiaEmConversa()
    const doDonoAprovada = await db.registroDaIdeia.create({
      data: {
        ideiaId,
        tipo: 'decisao',
        texto: 'Retorno em 60 dias.',
        estado: 'aprovada',
        origem: {},
      },
    })
    const item = await db.itemDeConhecimento.create({
      data: {
        chave: 'retorno',
        camada: 'empresa',
        clienteId: clinica,
        titulo: 'Retorno em 30 dias',
        resumo: 'Retorno em 30 dias',
        versao: '1',
        situacao: 'confirmado',
      },
    })
    const ref = `item:${item.id}@1`
    const t = await pedir()
    await db.turnoDePlanejamento.update({
      where: { id: t!.execucaoId },
      data: {
        ferramentas: {
          liberadas: ['conhecimento'],
          web: false,
          chamadas: [{ nome: 'conhecimento', refs: [ref] }],
        },
      },
    })
    await responder(t!, {
      mensagem: 'O cliente diz outra coisa.',
      propostas: {
        decisoes: [{ texto: 'Retorno em 30 dias.', ref, substitui: doDonoAprovada.id }],
      },
    })
    const nova = await db.registroDaIdeia.findFirstOrThrow({
      where: { ideiaId, texto: 'Retorno em 30 dias.' },
    })
    expect(nova).toMatchObject({ estado: 'proposta', substituiId: doDonoAprovada.id })
    expect(
      (await db.registroDaIdeia.findUniqueOrThrow({ where: { id: doDonoAprovada.id } })).estado,
    ).toBe('aprovada')
  })

  test('com muitas ideias paradas, só a que tem a vez gera turno', async () => {
    const paradas: string[] = []
    for (let i = 0; i < 5; i++) {
      const id = await ideiaEmConversa()
      const t = await pedir(min(i))
      await responder(t!, { mensagem: 'Oi.' }, min(i))
      paradas.push(id)
    }
    expect(await pedir(min(10))).toBeNull()
    await doDono(paradas[3]!, 'Continua.', min(11))
    const t = await pedir(min(12))
    expect(t?.finalidade).toBe('conversar')
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.ideiaId).toBe(paradas[3])
  })
})

describe('cota e autonomia', () => {
  test('conta fabrica sem cota: nenhum turno e um aviso com o horário; depois do horário o turno sai', async () => {
    const ideiaId = await ideiaEmConversa()
    const demandaId = await criarDemandaV2(agenda, repositorioId)
    await db.demanda.update({ where: { id: demandaId }, data: { encerrada: 'cancelada' } as never })
    await db.turnoDePlanejamento.create({
      data: {
        demandaId,
        finalidade: 'planejar',
        conta: 'fabrica',
        iniciadoEm: min(-10),
        encerradoEm: min(-1),
        falhou: true,
        resultado: { tipo: 'limite_de_uso', retornoEm: '2026-11-30T16:30:00.000Z' },
      },
    })
    expect(await pedir()).toBeNull()
    expect(await pedir(min(1))).toBeNull()
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.map((a) => a.texto)).toEqual(['A conta principal está sem cota; volto às 13:30.'])
    expect((await pedir(min(91)))?.finalidade).toBe('conversar')
  })

  test('conta fabrica sem cota e a reserva no worker: a conversa vai para a reserva, registrada', async () => {
    const ideiaId = await ideiaEmConversa()
    const demandaId = await criarDemandaV2(agenda, repositorioId)
    await db.demanda.update({ where: { id: demandaId }, data: { encerrada: 'cancelada' } as never })
    await db.turnoDePlanejamento.create({
      data: {
        demandaId,
        finalidade: 'planejar',
        conta: 'fabrica',
        iniciadoEm: min(-10),
        encerradoEm: min(-1),
        falhou: true,
        resultado: { tipo: 'limite_de_uso', retornoEm: '2026-11-30T16:30:00.000Z' },
      },
    })
    const r = await pedirTarefa(
      `Bearer ${token}`,
      AGORA,
      'planejamento,estudio',
      null,
      'fabrica,fabrica-reserva',
    )
    const t = (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
    expect(t).toMatchObject({ finalidade: 'conversar', conta: 'fabrica-reserva', modelo: 'opus' })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ conta: 'fabrica-reserva', contaPrevista: 'fabrica', ideiaId })
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, autor: 'sistema' } })).toBe(0)
  })

  test('autônomo com continuar gera o próximo turno sem mensagem do dono; com pergunta aberta não gera', async () => {
    await ideiaEmConversa({ autonomiaDoPlanejamento: 'autonomo' })
    const t1 = await pedir()
    await responder(t1!, { mensagem: 'Vou adiantar.', continuar: true })
    const t2 = await pedir(min(1))
    expect(conversa(t2).motivo).toBe('continuar')
    await responder(
      t2!,
      { mensagem: 'Preciso saber.', continuar: true, pergunta: { texto: 'Qual canal?' } },
      min(1),
    )
    expect(await pedir(min(2))).toBeNull()
  })

  test('colaborativo com continuar não gera turno', async () => {
    await ideiaEmConversa({ autonomiaDoPlanejamento: 'colaborativo' })
    const t1 = await pedir()
    expect(conversa(t1).podeContinuar).toBe(false)
    await responder(t1!, { mensagem: 'Proposta feita.', continuar: true })
    expect(await pedir(min(1))).toBeNull()
  })

  test('reserva vencida do turno de conversa vira falha e libera a vez', async () => {
    await ideiaEmConversa()
    const t1 = await pedir()
    const depois = new Date(AGORA.getTime() + DURACAO_DA_RESERVA_MS + 60_000)
    const t2 = await pedir(depois)
    expect(t2?.finalidade).toBe('conversar')
    expect(t2?.execucaoId).not.toBe(t1?.execucaoId)
    const vencido = await db.turnoDePlanejamento.findUniqueOrThrow({
      where: { id: t1!.execucaoId },
    })
    expect(vencido).toMatchObject({ falhou: true, resultado: { tipo: 'reserva_vencida' } })
  })
})

describe('desempenho', () => {
  test('turno conversar não entra como planejamento no desempenho', async () => {
    await ideiaEmConversa()
    const t = await pedir()
    await responder(t!, { mensagem: 'Ok.' })
    const d = await obterDesempenho(admin, 7, min(10))
    expect(d.linhas).toEqual([])
  })
})
