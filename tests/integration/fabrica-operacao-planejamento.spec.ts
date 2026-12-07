import { obterMudancaDaDemanda } from '@/modules/fabrica-operacao/queries-do-planejamento'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  pegarTurno,
  receberResultadoDoTurno,
  responderNoPlanejamento,
  sinalizarTurno,
  type ResultadoDoTurno,
} from '@/modules/fabrica-operacao/planejamento'
import { DURACAO_DA_RESERVA_MS } from '@/modules/fabrica-operacao/reserva'
import {
  aprovarRevisao,
  criarWorker,
  pegarTarefa,
  type EtapaDoPlano,
} from '@/modules/fabrica-operacao/service'
import { fontesUsadasNaTela, reunioesDoProjeto } from '@/modules/conhecimento/reunioes'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-29T15:00:00.000Z')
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
        titulo: 'Relatório de custos',
        nivel: 'PLANEJAR_COMIGO',
        motor: 'v2',
        descricao: 'Quero ver o custo por cliente.',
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

const etapa = (chave: string, extra: Partial<EtapaDoPlano> = {}): EtapaDoPlano => ({
  chave,
  tipo: 'implementacao',
  papel: 'engenheiro',
  instrucoes: `Faça ${chave}.`,
  verificacao: 'pnpm test',
  repositorioId,
  arquivos: [`src/${chave}/**`],
  dependeDe: [],
  prioridade: 0,
  ...extra,
})

const pergunta = {
  tipo: 'pergunta',
  texto: 'O relatório mostra o custo real ou o estimado?',
  contexto: 'A assinatura é fixa.',
  opcoes: [
    { rotulo: 'Só o real', consequencia: 'Simples.' },
    { rotulo: 'Os dois, separados', consequencia: 'Completo.', recomendada: true },
  ],
}

const plano = (risco = 'baixo') => ({
  tipo: 'plano',
  resumo: 'Montei o plano com o que você respondeu.',
  conteudo: {
    objetivo: 'Ver o custo de cada cliente.',
    entregas: ['Página Custos'],
    foraDoEscopo: [],
    riscos: [],
    criterios: ['Um número por cliente'],
    suposicoes: [],
    estimativa: { etapas: 1, horas: 1, cota: 'baixa' },
    triagem: { risco },
    reutilizacao: [],
    decisoes: [{ pergunta: 'Real ou estimado?', resposta: 'Os dois' }],
  },
  etapas: [etapa('custos')],
})

let envios = 0
async function responder(turnoId: string, resultado: ResultadoDoTurno, agora = AGORA) {
  return receberResultadoDoTurno(
    w1,
    { idExterno: `t-${++envios}`, turnoId, geracao: 1, resultado },
    agora,
  )
}
const saida = (s: unknown): ResultadoDoTurno => ({ tipo: 'turno', modelo: 'opus', saida: s })

const mensagens = async () =>
  (await db.mensagemDoPlanejamento.findMany({ where: { demandaId }, orderBy: { seq: 'asc' } })).map(
    (m) => `${m.autor}:${m.tipo}`,
  )

describe('planejamento (M4b)', () => {
  test('conversa completa: pergunta, resposta, plano, crítica e aprovação do dono', async () => {
    const t1 = await pegarTurno(w1, AGORA)
    expect(t1).toMatchObject({
      finalidade: 'planejar',
      papel: 'planejador',
      repo: 'exemplo/flow',
      planejamento: {
        motivo: 'inicio',
        podePerguntar: true,
        demanda: { titulo: 'Relatório de custos', nivel: 'planejar_comigo' },
      },
    })
    expect(await pegarTurno(w1, AGORA)).toBeNull() // um turno por vez
    expect(await responder(t1!.execucaoId, saida(pergunta))).toBe('aplicado')
    expect(await pegarTurno(w1, AGORA)).toBeNull() // esperando o dono

    await expect(responderNoPlanejamento(admin, demandaId, { opcao: 'Inventada' })).rejects.toThrow(
      /opção/,
    )
    await responderNoPlanejamento(admin, demandaId, { opcao: 'Os dois, separados' }, depois(1))
    const t2 = await pegarTurno(w1, depois(2))
    expect(t2?.planejamento).toMatchObject({
      motivo: 'resposta',
      mensagens: [
        { autor: 'fabrica', tipo: 'pergunta', opcoes: ['Os dois, separados', 'Só o real'] },
        { autor: 'dono', opcao: 'Os dois, separados' },
      ],
    })
    await responder(t2!.execucaoId, saida(plano('medio')), depois(3))
    const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    expect(rev).toMatchObject({ estado: 'validada', modeloPlanejador: 'opus' })
    // K1: a versão guarda os itens do catálogo que o pacote trouxe (aqui, nenhum)
    expect(rev.conhecimentoConsultado).toEqual([])

    const t3 = await pegarTurno(w1, depois(4))
    expect(t3).toMatchObject({ finalidade: 'criticar', papel: 'critico' })
    expect(t3!.planejamento!.revisao).toMatchObject({ numero: 1, estado: 'validada' })
    await responder(
      t3!.execucaoId,
      { tipo: 'turno', modelo: 'sonnet', saida: { veredito: 'aprovado', achados: [] } },
      depois(5),
    )
    const criticada = await db.revisaoDoPlano.findUniqueOrThrow({ where: { id: rev.id } })
    expect(criticada).toMatchObject({ estado: 'criticada', modeloCritico: 'sonnet' })
    expect(await pegarTurno(w1, depois(6))).toBeNull()
    expect(await pegarTarefa(w1, depois(6))).toBeNull() // sem a aprovação do dono, nada começa

    await aprovarRevisao(admin, { revisaoId: rev.id, hash: rev.hash }, depois(7))
    expect(await pegarTarefa(w1, depois(8))).toMatchObject({ etapaChave: 'custos' })
    expect(await mensagens()).toEqual([
      'fabrica:pergunta',
      'dono:resposta',
      'fabrica:plano',
      'fabrica:plano',
    ])
  })

  test('mudança com o plano em andamento: o planejador vê cada etapa e diz onde a mudança entra', async () => {
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida(plano('medio')), depois(1))
    const t2 = await pegarTurno(w1, depois(2))
    await responder(
      t2!.execucaoId,
      { tipo: 'turno', modelo: 'sonnet', saida: { veredito: 'aprovado', achados: [] } },
      depois(3),
    )
    const v1 = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    await aprovarRevisao(admin, { revisaoId: v1.id, hash: v1.hash }, depois(4))
    await db.etapaOperacional.updateMany({ data: { estado: 'mergeada' } })

    await responderNoPlanejamento(admin, demandaId, { texto: 'Também em PDF.' }, depois(5))
    const t3 = await pegarTurno(w1, depois(6))
    expect(t3!.planejamento).toMatchObject({
      motivo: 'resposta',
      andamento: [{ chave: 'custos', situacao: 'pronta' }],
    })
    const comPdf = {
      ...plano('medio'),
      etapas: [etapa('custos'), etapa('pdf', { dependeDe: ['custos'] })],
    }
    // sem dizer onde a mudança entra, a versão não passa
    await responder(t3!.execucaoId, saida(comPdf), depois(7))
    const v2 = await db.revisaoDoPlano.findFirstOrThrow({
      where: { plano: { demandaId } },
      orderBy: { numero: 'desc' },
    })
    expect(v2.estado).toBe('invalida')
    expect(JSON.stringify(v2.problemas)).toMatch(/onde a mudança entra/)

    const t4 = await pegarTurno(w1, depois(8))
    await responder(
      t4!.execucaoId,
      saida({
        ...comPdf,
        conteudo: {
          ...comPdf.conteudo,
          mudanca: {
            resumo: 'Cria a etapa pdf depois de custos; custos já está pronta e não muda.',
            etapas: [
              { chave: 'custos', efeito: 'sem_mudanca' },
              { chave: 'pdf', efeito: 'nova' },
            ],
          },
        },
      }),
      depois(9),
    )
    const v3 = await db.revisaoDoPlano.findFirstOrThrow({
      where: { plano: { demandaId } },
      orderBy: { numero: 'desc' },
    })
    expect(v3.estado).toBe('validada')
    // telas: o quadro "onde entra" da versão 3, ainda sem crítica (sem botão de aprovar)
    expect(await obterMudancaDaDemanda(admin, demandaId)).toMatchObject({
      numero: 3,
      pendente: true,
      aprovar: null,
      quadro: {
        resumo: expect.stringMatching(/Cria a etapa pdf/),
        etapas: [
          { chave: 'custos', marca: 'pronta' },
          { chave: 'pdf', marca: 'nova' },
        ],
      },
    })

    // etapa pronta redefinida de forma material sem avisar: recusada mesmo marcada "sem_mudanca"
    await responderNoPlanejamento(admin, demandaId, { texto: 'E mude o teste.' }, depois(10))
    const t5 = await pegarTurno(w1, depois(11))
    await responder(
      t5!.execucaoId,
      saida({
        ...comPdf,
        etapas: [
          etapa('custos', { verificacao: 'pnpm test:integration' }),
          etapa('pdf', { dependeDe: ['custos'] }),
        ],
        conteudo: {
          ...comPdf.conteudo,
          mudanca: {
            resumo: 'Só o teste.',
            etapas: [
              { chave: 'custos', efeito: 'sem_mudanca' },
              { chave: 'pdf', efeito: 'nova' },
            ],
          },
        },
      }),
      depois(12),
    )
    const v4 = await db.revisaoDoPlano.findFirstOrThrow({
      where: { plano: { demandaId } },
      orderBy: { numero: 'desc' },
    })
    expect(v4.estado).toBe('invalida')
    expect(JSON.stringify(v4.problemas)).toMatch(/custos.*já está pronta/)
    // a versão mais nova (inválida) não tem quadro: a mudança da versão 3 não fala por ela
    expect(await obterMudancaDaDemanda(admin, demandaId)).toBeNull()
    const ultima = await db.mensagemDoPlanejamento.findFirstOrThrow({
      where: { demandaId, tipo: 'plano', texto: { startsWith: 'Versão 3' } },
    })
    expect(ultima.texto).toMatch(/Cria a etapa pdf depois de custos/)
  })

  test('pedido de ajuste depois da versão criticada: aprovar a versão velha é recusado', async () => {
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida(plano()))
    const t2 = await pegarTurno(w1, depois(1))
    await responder(t2!.execucaoId, saida({ veredito: 'aprovado' }), depois(2))
    const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    expect(rev.estado).toBe('criticada')
    await responderNoPlanejamento(admin, demandaId, { texto: 'Mude o nome da página.' }, depois(3))
    await expect(
      aprovarRevisao(admin, { revisaoId: rev.id, hash: rev.hash }, depois(4)),
    ).rejects.toThrow(/ajuste/)
  })

  test('mensagem do dono durante o turno do planejador: a versão produzida não a leu e não aprova', async () => {
    const t1 = await pegarTurno(w1, AGORA)
    await responderNoPlanejamento(admin, demandaId, { texto: 'Inclua por projeto.' }, depois(1))
    await responder(t1!.execucaoId, saida(plano()), depois(2))
    const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    // mesmo que alguém a marcasse criticada, ela não leu o pedido
    await db.revisaoDoPlano.update({ where: { id: rev.id }, data: { estado: 'criticada' } })
    await expect(
      aprovarRevisao(admin, { revisaoId: rev.id, hash: rev.hash }, depois(3)),
    ).rejects.toThrow(/ajuste/)
    expect(await pegarTurno(w1, depois(4))).toMatchObject({ planejamento: { motivo: 'resposta' } })
  })

  test('opção para uma pergunta já respondida é recusada', async () => {
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida(pergunta))
    await responderNoPlanejamento(admin, demandaId, { opcao: 'Só o real' }, depois(1))
    await expect(
      responderNoPlanejamento(admin, demandaId, { opcao: 'Os dois, separados' }, depois(2)),
    ).rejects.toThrow(/respondida/)
  })

  test('"vai sozinho": pedido do dono durante a crítica impede a aprovação pela política', async () => {
    await db.demanda.update({ where: { id: demandaId }, data: { nivel: 'VAI_SOZINHO' } })
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida(plano()))
    const t2 = await pegarTurno(w1, depois(1))
    await responderNoPlanejamento(admin, demandaId, { texto: 'Espere, inclua X.' }, depois(2))
    await responder(t2!.execucaoId, saida({ veredito: 'aprovado' }), depois(3))
    const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    expect(rev).toMatchObject({ estado: 'criticada', aprovadaPelaPolitica: false })
  })

  test('"vai sozinho" de baixo risco: a política aprova depois do crítico, sem pergunta', async () => {
    await db.demanda.update({ where: { id: demandaId }, data: { nivel: 'VAI_SOZINHO' } })
    const t1 = await pegarTurno(w1, AGORA)
    expect(t1!.planejamento).toMatchObject({ podePerguntar: false })
    await responder(t1!.execucaoId, saida(plano()))
    const t2 = await pegarTurno(w1, depois(1))
    await responder(t2!.execucaoId, saida({ veredito: 'aprovado' }), depois(2))
    const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    expect(rev).toMatchObject({
      estado: 'aprovada',
      aprovadaPelaPolitica: true,
      aprovadaPorId: null,
    })
    expect(await pegarTarefa(w1, depois(3))).toMatchObject({ etapaChave: 'custos' })
  })

  test('pergunta no "vai sozinho" é saída inválida, não vira mensagem', async () => {
    await db.demanda.update({ where: { id: demandaId }, data: { nivel: 'VAI_SOZINHO' } })
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida(pergunta))
    expect(await mensagens()).toEqual([])
    expect(
      await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t1!.execucaoId } }),
    ).toMatchObject({ falhou: true })
  })

  test('resposta do dono durante o turno do crítico não se perde', async () => {
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida(plano()))
    const t2 = await pegarTurno(w1, depois(1))
    expect(t2).toMatchObject({ finalidade: 'criticar' })
    await responderNoPlanejamento(admin, demandaId, { texto: 'Inclua por projeto.' }, depois(2))
    await responder(t2!.execucaoId, saida({ veredito: 'aprovado' }), depois(3))
    const t3 = await pegarTurno(w1, depois(4))
    expect(t3).toMatchObject({ finalidade: 'planejar', planejamento: { motivo: 'resposta' } })
    expect(t3!.planejamento!.mensagens.at(-1)).toMatchObject({ autor: 'fabrica', tipo: 'plano' })
    expect(t3!.planejamento!.mensagens.map((m) => m.texto)).toContain('Inclua por projeto.')
  })

  test('D88: "vai sozinho" com risco médio é aprovado pela política, sem o dono', async () => {
    await db.demanda.update({ where: { id: demandaId }, data: { nivel: 'VAI_SOZINHO' } })
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida(plano('medio')))
    const t2 = await pegarTurno(w1, depois(1))
    await responder(t2!.execucaoId, saida({ veredito: 'aprovado' }), depois(2))
    const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    expect(rev).toMatchObject({
      estado: 'aprovada',
      aprovadaPelaPolitica: true,
      aprovadaPorId: null,
    })
  })

  test('risco médio em "planejar comigo" continua esperando o dono', async () => {
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida(plano('medio')))
    const t2 = await pegarTurno(w1, depois(1))
    await responder(t2!.execucaoId, saida({ veredito: 'aprovado' }), depois(2))
    const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    expect(rev.estado).toBe('criticada')
  })

  test('crítico pede ajuste: o planejador refaz; plano inválido também; depois de 3 avisa uma vez', async () => {
    let agora = AGORA
    const passo = () => (agora = new Date(agora.getTime() + 60_000))
    const t1 = await pegarTurno(w1, agora)
    await responder(t1!.execucaoId, saida({ ...plano(), etapas: [] }), passo())
    for (let i = 0; i < 2; i++) {
      const t = await pegarTurno(w1, passo())
      expect(t).toMatchObject({
        finalidade: 'planejar',
        planejamento: { motivo: 'plano_invalido' },
      })
      await responder(t!.execucaoId, saida({ ...plano(), etapas: [] }), passo())
    }
    expect(await pegarTurno(w1, passo())).toBeNull()
    expect(await pegarTurno(w1, passo())).toBeNull()
    const avisos = await db.mensagemDoPlanejamento.count({ where: { demandaId, tipo: 'aviso' } })
    expect(avisos).toBe(1)

    // o dono responde: volta a planejar
    await responderNoPlanejamento(admin, demandaId, { texto: 'Pode seguir sem filtros.' }, passo())
    expect(await pegarTurno(w1, passo())).toMatchObject({ planejamento: { motivo: 'resposta' } })
  })

  test('o planejador e o crítico recebem as críticas das versões anteriores', async () => {
    let agora = AGORA
    const passo = () => (agora = new Date(agora.getTime() + 60_000))
    const ajustar = {
      veredito: 'ajustar',
      resumo: 'falta o teste',
      achados: [{ gravidade: 'alta', texto: 'Falta teste em src/custos.ts:10.' }],
    }
    const t1 = await pegarTurno(w1, agora)
    expect(t1!.planejamento!.historico).toEqual([])
    await responder(t1!.execucaoId, saida(plano('medio')), passo())
    const c1 = await pegarTurno(w1, passo())
    expect(c1).toMatchObject({ finalidade: 'criticar', planejamento: { historico: [] } })
    await responder(c1!.execucaoId, { tipo: 'turno', modelo: 'sonnet', saida: ajustar }, passo())

    const t2 = await pegarTurno(w1, passo())
    expect(t2).toMatchObject({
      finalidade: 'planejar',
      planejamento: { motivo: 'ajuste_do_critico', revisao: { numero: 1 }, historico: [] },
    })
    await responder(t2!.execucaoId, saida(plano('medio')), passo())
    const c2 = await pegarTurno(w1, passo())
    expect(c2).toMatchObject({ finalidade: 'criticar', planejamento: { revisao: { numero: 2 } } })
    expect(c2!.planejamento!.historico).toEqual([
      { numero: 1, estado: 'substituida', problemas: [], critica: ajustar },
    ])
    await responder(c2!.execucaoId, { tipo: 'turno', modelo: 'sonnet', saida: ajustar }, passo())

    const t3 = await pegarTurno(w1, passo())
    expect(t3!.planejamento!.historico).toEqual([
      { numero: 1, estado: 'substituida', problemas: [], critica: ajustar },
    ])
  })

  test('crítico que reprova três versões seguidas: a terceira fica para o dono aprovar assim mesmo', async () => {
    let agora = AGORA
    const passo = () => (agora = new Date(agora.getTime() + 60_000))
    const ajustar = {
      veredito: 'ajustar',
      resumo: 'falta o teste',
      achados: [{ gravidade: 'alta', texto: 'Falta teste em src/custos.ts:10.' }],
    }
    for (let i = 0; i < 3; i++) {
      const t = await pegarTurno(w1, passo())
      expect(t).toMatchObject({ finalidade: 'planejar' })
      await responder(t!.execucaoId, saida(plano('medio')), passo())
      const c = await pegarTurno(w1, passo())
      expect(c).toMatchObject({ finalidade: 'criticar' })
      await responder(c!.execucaoId, { tipo: 'turno', modelo: 'sonnet', saida: ajustar }, passo())
    }
    const ultima = await db.revisaoDoPlano.findFirstOrThrow({ orderBy: { numero: 'desc' } })
    expect(ultima).toMatchObject({ numero: 3, estado: 'criticada' })
    // parou de dar voltas: nenhum turno novo, e o dono aprova a versão que viu
    expect(await pegarTurno(w1, passo())).toBeNull()
    const mensagem = await db.mensagemDoPlanejamento.findFirstOrThrow({ orderBy: { seq: 'desc' } })
    expect(mensagem.texto).toContain('Você pode aprovar assim mesmo')
    await aprovarRevisao(admin, { revisaoId: ultima.id, hash: ultima.hash })
    expect(await db.revisaoDoPlano.findUniqueOrThrow({ where: { id: ultima.id } })).toMatchObject({
      estado: 'aprovada',
      aprovadaPelaPolitica: false,
    })
  })

  test('política (D88): achado médio não pede outra versão nem chama o dono; fica como risco na crítica', async () => {
    await db.demanda.update({ where: { id: demandaId }, data: { nivel: 'VAI_SOZINHO' } })
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida(plano()))
    const t2 = await pegarTurno(w1, depois(1))
    const medio = { gravidade: 'media', texto: 'Novo: falta o caso vazio em src/custos.ts:3.' }
    await responder(
      t2!.execucaoId,
      saida({ veredito: 'ajustar', resumo: 'um risco', achados: [medio] }),
      depois(2),
    )
    const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    expect(rev).toMatchObject({
      estado: 'aprovada',
      aprovadaPelaPolitica: true,
      critica: { veredito: 'aprovado', vereditoDoCritico: 'ajustar', achados: [medio] },
    })
    const mensagem = await db.mensagemDoPlanejamento.findFirstOrThrow({ orderBy: { seq: 'desc' } })
    expect(mensagem.texto).toContain('pela política')
    expect(mensagem.texto).toContain('falta o caso vazio')
  })

  test('saída fora do formato é falha com recuo; reserva vencida libera um turno novo', async () => {
    const t1 = await pegarTurno(w1, AGORA)
    await responder(t1!.execucaoId, saida({ tipo: 'sei la' }))
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t1!.execucaoId } })
    expect(turno).toMatchObject({ falhou: true })
    expect(await pegarTurno(w1, depois(1))).toBeNull() // recuo de 5 min
    const t2 = await pegarTurno(w1, depois(6))
    expect(t2).not.toBeNull()
    const vencido = new Date(depois(6).getTime() + DURACAO_DA_RESERVA_MS + 1)
    expect(await sinalizarTurno(w1, t2!.execucaoId, 1, vencido)).toBe('obsoleto')
    const t3 = await pegarTurno(w1, vencido)
    expect(t3).not.toBeNull()
    expect(await responder(t2!.execucaoId, saida(pergunta), vencido)).toBe('obsoleto')
  })

  test('resultado repetido é idempotente; de outro worker é obsoleto', async () => {
    const t1 = await pegarTurno(w1, AGORA)
    const envio = {
      idExterno: 'x-1',
      turnoId: t1!.execucaoId,
      geracao: 1,
      resultado: saida(pergunta),
    }
    expect(await receberResultadoDoTurno(w1, envio, AGORA)).toBe('aplicado')
    expect(await receberResultadoDoTurno(w1, envio, AGORA)).toBe('repetido')
    const w2 = (await criarWorker(admin, 'oficina-2')).id
    expect(await receberResultadoDoTurno(w2, { ...envio, idExterno: 'x-2' }, AGORA)).toBe(
      'obsoleto',
    )
  })

  test('demanda do motor legado não entra no planejamento', async () => {
    await db.demanda.update({ where: { id: demandaId }, data: { motor: 'legado' } })
    expect(await pegarTurno(w1, AGORA)).toBeNull()
  })
})

describe('pacote do planejador com o Estúdio (E6)', () => {
  test('o pacote do primeiro turno do planejador traz estudio com as decisões aprovadas e não traz as recusadas', async () => {
    const ideia = await db.ideia.create({
      data: {
        titulo: 'Relatório de custos',
        origem: 'ideia',
        estado: 'consolidada',
        escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
        ferramentas: {},
      },
    })
    const registro = (texto: string, tipo: string, estado: string, bloqueia = false) =>
      db.registroDaIdeia.create({
        data: { ideiaId: ideia.id, tipo, texto, estado, bloqueia, origem: { ref: 'teste' } },
      })
    await registro('Mostrar o custo real e o estimado.', 'decisao', 'aprovada')
    await registro('Exportar em PDF.', 'decisao', 'recusada')
    await registro('Agrupar por mês.', 'decisao', 'proposta')
    await registro('Por semana.', 'decisao', 'substituida')
    await registro('Quem vê o relatório?', 'pendencia', 'aberta')
    await registro('Moeda?', 'pendencia', 'resolvida')
    await db.materialDaIdeia.create({
      data: {
        ideiaId: ideia.id,
        tipo: 'referencia',
        titulo: 'Planilha de custos',
        origem: { ref: 'x', resumo: 'A planilha de hoje.' },
      },
    })
    await db.demanda.update({
      where: { id: demandaId },
      data: { ideiaId: ideia.id, nivel: 'APROVAR_DESENHO' },
    })
    const t = await pegarTurno(w1, AGORA)
    expect(t?.planejamento?.estudio).toEqual({
      decisoes: ['Mostrar o custo real e o estimado.'],
      pendencias: ['Quem vê o relatório?'],
      materiais: [
        { titulo: 'Planilha de custos', tipo: 'referencia', resumo: 'A planilha de hoje.' },
      ],
      // a pendência resolvida sem resposta escrita não vai em `respostas` (E14b)
      respostas: [],
      omitidos: { decisoes: 0, pendencias: 0, materiais: 0 },
    })
    // a demanda consolidada não pergunta de novo: o nível nunca é planejar_comigo
    expect(t?.planejamento?.podePerguntar).toBe(false)
  })

  test('demanda sem ideia continua com estudio: null', async () => {
    const t = await pegarTurno(w1, AGORA)
    expect(t?.planejamento?.estudio).toBeNull()
    expect(t?.planejamento?.podePerguntar).toBe(true)
  })

  test('estudio grande vai cortado, os mais recentes primeiro, e o pacote diz quanto ficou fora', async () => {
    const ideia = await db.ideia.create({
      data: {
        titulo: 'Relatório de custos',
        origem: 'ideia',
        estado: 'consolidada',
        escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
        ferramentas: {},
      },
    })
    const em = (i: number) => new Date(AGORA.getTime() - (100 - i) * 60_000)
    await db.registroDaIdeia.createMany({
      data: Array.from({ length: 52 }, (_, i) => ({
        ideiaId: ideia.id,
        tipo: 'decisao',
        texto: `Decisão ${i}`,
        estado: 'aprovada',
        origem: { ref: 'teste' },
        criadoEm: em(i),
      })),
    })
    await db.materialDaIdeia.createMany({
      data: Array.from({ length: 32 }, (_, i) => ({
        ideiaId: ideia.id,
        tipo: 'referencia',
        titulo: `Material ${i}`,
        criadoEm: em(i),
      })),
    })
    await db.demanda.update({ where: { id: demandaId }, data: { ideiaId: ideia.id } })
    const estudio = (await pegarTurno(w1, AGORA))?.planejamento?.estudio
    expect(estudio?.decisoes).toHaveLength(50)
    expect(estudio?.decisoes[0]).toBe('Decisão 51')
    expect(estudio?.materiais).toHaveLength(30)
    expect(estudio?.materiais[0]?.titulo).toBe('Material 31')
    expect(estudio?.omitidos).toEqual({ decisoes: 2, pendencias: 0, materiais: 2 })
  })
})

describe('anexar reunião no Planejar comigo (K2)', () => {
  async function reuniao(projetoId: string, transcrita: boolean) {
    const f = await db.fonteDeConhecimento.create({
      data: {
        titulo: 'Alinhamento fictício',
        tipo: 'audio',
        projetoId,
        estado: transcrita ? 'disponivel' : 'aguardando_processamento',
        dataDoDocumento: new Date('2026-11-18T12:00:00Z'),
        consentimento: 'teste',
        criadaPorId: admin.usuarioId,
        revisoes: {
          create: {
            numero: 1,
            hash: `h-${Math.random()}`,
            tamanho: 10,
            mime: 'audio/ogg',
            caminho: null,
            fragmentos: transcrita
              ? {
                  create: [
                    { ordem: 0, inicioSeg: 0, fimSeg: 60, texto: 'Abertura da reunião.' },
                    { ordem: 1, inicioSeg: 1620, fimSeg: 1680, texto: 'Avisar pelo WhatsApp.' },
                  ],
                }
              : undefined,
          },
        },
      },
    })
    return f.id
  }

  test('a reunião anexada vai ao pacote do planejador e o plano mostra a fonte com o minuto', async () => {
    const projetoId = (await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).projetoId
    const pronta = await reuniao(projetoId, true)
    const aguardando = await reuniao(projetoId, false)
    const outro = await db.projeto.create({ data: { nome: 'Outro', nomeNormalizado: 'outro' } })
    const deOutro = await reuniao(outro.id, true)

    await expect(
      responderNoPlanejamento(admin, demandaId, { fonteId: aguardando }),
    ).rejects.toThrow(/ainda não foi transcrita/)
    await expect(responderNoPlanejamento(admin, demandaId, { fonteId: deOutro })).rejects.toThrow(
      /não encontrada/,
    )
    await responderNoPlanejamento(admin, demandaId, { fonteId: pronta }, AGORA)
    const m = await db.mensagemDoPlanejamento.findFirstOrThrow({ where: { demandaId } })
    expect([m.texto, m.fonteId]).toEqual([
      'Anexei a reunião “Alinhamento fictício” (18/11).',
      pronta,
    ])

    const t = await pegarTurno(w1, depois(1))
    expect(t?.planejamento?.reunioes).toEqual([
      {
        fonteId: pronta,
        titulo: 'Alinhamento fictício',
        data: '2026-11-18',
        cortada: false,
        trechos: [
          { inicioSeg: 0, fimSeg: 60, texto: 'Abertura da reunião.' },
          { inicioSeg: 1620, fimSeg: 1680, texto: 'Avisar pelo WhatsApp.' },
        ],
      },
    ])

    const usadas = await fontesUsadasNaTela(admin, projetoId, [
      { fonteId: pronta, inicioSeg: 1630, ponto: 'Aviso pelo WhatsApp' },
      { fonteId: deOutro, inicioSeg: 10, ponto: 'De outro projeto' },
    ])
    expect(usadas).toHaveLength(1)
    expect(usadas[0]).toMatchObject({
      titulo: 'Alinhamento fictício',
      ponto: 'Aviso pelo WhatsApp',
      trecho: { inicioSeg: 1630, fimSeg: 1680, texto: 'Avisar pelo WhatsApp.', audio: false },
    })
    const lista = await reunioesDoProjeto(admin, projetoId)
    expect(lista.map((r) => [r.id, r.pronta])).toEqual(
      expect.arrayContaining([
        [pronta, true],
        [aguardando, false],
      ]),
    )
  })
})
