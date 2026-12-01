import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import {
  pegarTarefaDeConhecimento,
  receberResultadoDeConhecimento,
} from '@/modules/conhecimento/processamento'
import { anexarNaIdeia } from '@/modules/estudio/audio'
import { obterConversa } from '@/modules/estudio/queries'
import {
  anexarReuniaoNaIdeia,
  reunioesParaAnexarNaIdeia,
} from '@/modules/estudio/reunioes-da-ideia'
import { configurarIdeia, criarIdeia } from '@/modules/estudio/service'
import { lerFerramentasDoTurno, type PacoteDaConversa } from '@/modules/estudio/turno'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import { criarWorker, type TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { limparBanco } from './banco-de-teste'

const modulos = vi.hoisted(() => ({ estudio: true }))
vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? modulos.estudio : real.moduloAtivo(id),
  }
})

// a lista que o seletor viu pode estar velha: a anexação confere de novo dentro da transação
const listaVelha = vi.hoisted(() => ({ reunioes: null as unknown[] | null }))
vi.mock('@/modules/conhecimento/reunioes', async (original) => {
  const real = await original<typeof import('@/modules/conhecimento/reunioes')>()
  return {
    ...real,
    reunioesDoProjeto: async (...a: Parameters<typeof real.reunioesDoProjeto>) =>
      listaVelha.reunioes ?? real.reunioesDoProjeto(...a),
  }
})

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)
const anterior = process.env.FLOW_ARQUIVOS_DIR

let dir: string
let admin: Sujeito
let clinica: string
let portal: string
let agenda: string
let outroProjeto: string
let workerId: string
let token: string

beforeEach(async () => {
  modulos.estudio = true
  listaVelha.reunioes = null
  dir = await mkdtemp(join(tmpdir(), 'flow-estudio-reuniao-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-estudio-reuniao@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  portal = (
    await db.cliente.create({ data: { nome: 'Portal Exemplo', nomeNormalizado: 'portal exemplo' } })
  ).id
  // um projeto dos dois clientes: a reunião de um não vaza para a ideia do outro
  agenda = (
    await db.projeto.create({
      data: {
        nome: 'Agenda online',
        nomeNormalizado: 'agenda online',
        clientes: { create: [{ clienteId: clinica }, { clienteId: portal }] },
      },
    })
  ).id
  outroProjeto = (
    await db.projeto.create({
      data: {
        nome: 'Outro projeto',
        nomeNormalizado: 'outro projeto',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  const w = await criarWorker(admin, 'oficina-estudio-reuniao')
  workerId = w.id
  token = w.token
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

/** Reunião K2 fictícia (sem arquivo): 20 min, com dois trechos; `transcrita: false` espera a noite. */
async function reuniao(
  e: { projetoId?: string; clienteId?: string | null; transcrita?: boolean; titulo?: string } = {},
): Promise<string> {
  const transcrita = e.transcrita ?? true
  const f = await db.fonteDeConhecimento.create({
    data: {
      titulo: e.titulo ?? 'Reunião com a clínica',
      tipo: 'audio',
      projetoId: e.projetoId ?? agenda,
      clienteId: e.clienteId === undefined ? clinica : e.clienteId,
      estado: transcrita ? 'disponivel' : 'aguardando_processamento',
      dataDoDocumento: new Date('2026-11-12T13:00:00Z'),
      duracaoSeg: 1200,
      consentimento: 'participantes avisados (teste)',
      criadaPorId: admin.usuarioId,
      revisoes: {
        create: {
          numero: 1,
          hash: `h-${randomUUID()}`,
          tamanho: 10,
          mime: 'audio/ogg',
          caminho: null,
          fragmentos: transcrita
            ? {
                create: [
                  { ordem: 0, inicioSeg: 0, fimSeg: 60, texto: 'Abertura da reunião.' },
                  {
                    ordem: 1,
                    inicioSeg: 780,
                    fimSeg: 900,
                    texto: 'Retorno só até 30 dias da consulta.',
                  },
                ],
              }
            : undefined,
        },
      },
    },
  })
  return f.id
}

async function ideia(
  e: { clienteId?: string | null; projetoId?: string | null; clientesNoEscopo?: string[] } = {},
): Promise<string> {
  const projetoId = e.projetoId === undefined ? agenda : e.projetoId
  const { ideiaId } = await criarIdeia(
    admin,
    {
      origem: projetoId ? 'evolucao' : 'ideia',
      texto: 'Agenda online',
      clienteId: e.clienteId === undefined ? clinica : e.clienteId,
      projetoId,
    },
    min(-60),
  )
  await configurarIdeia(
    admin,
    ideiaId,
    {
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: 'aprovar_desenho',
      escopo: {
        clientes: e.clientesNoEscopo ?? [],
        projetos: projetoId ? [projetoId] : [],
        padroes: false,
      },
      ferramentas: {},
    },
    min(-60),
  )
  return ideiaId
}

async function pedir(agora: Date = AGORA): Promise<TarefaParaWorker | null> {
  const r = await pedirTarefa(`Bearer ${token}`, agora, 'planejamento,estudio')
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

const conversa = (t: TarefaParaWorker | null): PacoteDaConversa => {
  expect(t?.finalidade).toBe('conversar')
  return t!.conversa!
}

async function responder(t: TarefaParaWorker, saida: unknown, agora: Date = AGORA) {
  return receberResultadoDoTurno(
    workerId,
    {
      idExterno: randomUUID(),
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: t.modelo ?? 'opus', saida },
    },
    agora,
  )
}

describe('reuniões para anexar na ideia', () => {
  test('lista só as reuniões prontas do projeto da ideia que o dono pode ler', async () => {
    const pronta = await reuniao()
    const aguardando = await reuniao({ transcrita: false, titulo: 'Reunião de 20/11' })
    await reuniao({ projetoId: outroProjeto, titulo: 'De outro projeto' })
    const ideiaId = await ideia()
    const lista = await reunioesParaAnexarNaIdeia(admin, ideiaId)
    expect(lista.map((r) => [r.id, r.pronta]).sort()).toEqual(
      [
        [pronta, true],
        [aguardando, false],
      ].sort(),
    )
    await expect(anexarReuniaoNaIdeia(admin, ideiaId, aguardando, AGORA)).rejects.toEqual(
      new ErroDeDominio('Esta reunião ainda não foi transcrita.'),
    )
    // ideia sem projeto usa o anexo de áudio ou documento
    expect(await reunioesParaAnexarNaIdeia(admin, await ideia({ projetoId: null }))).toEqual([])
  })

  test('reunião de outro cliente fora do escopo da ideia não aparece nem anexa', async () => {
    const doPortal = await reuniao({ clienteId: portal, titulo: 'Reunião com o portal' })
    const ideiaId = await ideia()
    expect((await reunioesParaAnexarNaIdeia(admin, ideiaId)).map((r) => r.id)).not.toContain(
      doPortal,
    )
    await expect(anexarReuniaoNaIdeia(admin, ideiaId, doPortal, AGORA)).rejects.toEqual(
      new ErroDeDominio('Reunião não encontrada neste projeto.'),
    )
    // o dono marcou o cliente no escopo: aí serve
    const comPortal = await ideia({ clientesNoEscopo: [portal] })
    expect((await reunioesParaAnexarNaIdeia(admin, comPortal)).map((r) => r.id)).toContain(doPortal)
  })

  test('ideia sem cliente num projeto compartilhado não recebe a reunião de um cliente que não marcou', async () => {
    const doPortal = await reuniao({ clienteId: portal, titulo: 'Reunião com o portal' })
    const semCliente = await reuniao({ clienteId: null, titulo: 'Reunião interna' })
    const ideiaId = await ideia({ clienteId: null })
    const lista = (await reunioesParaAnexarNaIdeia(admin, ideiaId)).map((r) => r.id)
    expect(lista).toContain(semCliente)
    expect(lista).not.toContain(doPortal)
    await expect(anexarReuniaoNaIdeia(admin, ideiaId, doPortal, AGORA)).rejects.toEqual(
      new ErroDeDominio('Reunião não encontrada neste projeto.'),
    )
    // mesmo gravada na conversa por outro caminho, não vai ao pacote
    await db.mensagemDaIdeia.create({
      data: { ideiaId, autor: 'dono', texto: 'Anexei.', reuniaoId: doPortal, criadaEm: AGORA },
    })
    expect(conversa(await pedir(min(1))).reunioes).toEqual([])
    // com o cliente marcado no escopo, serve
    const marcada = await ideia({ clienteId: null, clientesNoEscopo: [portal] })
    expect((await reunioesParaAnexarNaIdeia(admin, marcada)).map((r) => r.id)).toContain(doPortal)
  })

  test('leitor sem podeVerIdeia recebe Ideia não encontrada.', async () => {
    const pronta = await reuniao()
    const ideiaId = await ideia()
    const deFora: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: portal }],
    }
    await expect(reunioesParaAnexarNaIdeia(deFora, ideiaId)).rejects.toEqual(
      new ErroDeDominio('Ideia não encontrada.'),
    )
    // anexar exige quem configura (só o ADMIN, que vê tudo): o leitor de outro cliente nem chega à ideia
    await expect(anexarReuniaoNaIdeia(deFora, ideiaId, pronta, AGORA)).rejects.toThrow()
    expect(await db.materialDaIdeia.count()).toBe(0)
  })
})

describe('anexar reunião na conversa', () => {
  test('anexar cria material e mensagem e passa a vez ao parceiro', async () => {
    const pronta = await reuniao()
    const ideiaId = await ideia()
    const t1 = await pedir()
    await responder(t1!, { mensagem: 'Conte mais.' })
    expect(await pedir(min(1))).toBeNull()

    const r = await anexarReuniaoNaIdeia(admin, ideiaId, pronta, min(2))
    expect(
      await db.materialDaIdeia.findUniqueOrThrow({ where: { id: r.materialId } }),
    ).toMatchObject({
      ideiaId,
      tipo: 'reuniao',
      fonteId: pronta,
      titulo: 'Reunião com a clínica · 12/11',
    })
    expect(
      await db.mensagemDaIdeia.findUniqueOrThrow({ where: { id: r.mensagemId } }),
    ).toMatchObject({
      autor: 'dono',
      texto: 'Anexei a reunião “Reunião com a clínica” (12/11).',
      reuniaoId: pronta,
      fonteId: null,
    })
    const t2 = await pedir(min(3))
    const p = conversa(t2)
    expect(p.motivo).toBe('mensagem')
    expect(p.reunioesDeFora).toEqual([])
    expect(p.reunioes).toEqual([
      {
        fonteId: pronta,
        titulo: 'Reunião com a clínica',
        data: '2026-11-12',
        cortada: false,
        trechos: [
          { inicioSeg: 0, fimSeg: 60, texto: 'Abertura da reunião.' },
          { inicioSeg: 780, fimSeg: 900, texto: 'Retorno só até 30 dias da consulta.' },
        ],
      },
    ])
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t2!.execucaoId } })
    expect(lerFerramentasDoTurno(turno.ferramentas).fontes).toEqual([
      {
        fonteId: pronta,
        duracaoSeg: 900,
        trechos: [
          [0, 60],
          [780, 900],
        ],
      },
    ])
    const tela = await obterConversa(admin, ideiaId, min(3))
    expect(tela!.painel.materiais).toEqual([
      expect.objectContaining({ titulo: 'Reunião com a clínica · 12/11', selo: '2 trechos' }),
    ])
  })

  test('anexar de novo não duplica o material', async () => {
    const pronta = await reuniao()
    const ideiaId = await ideia()
    const a = await anexarReuniaoNaIdeia(admin, ideiaId, pronta, AGORA)
    const b = await anexarReuniaoNaIdeia(admin, ideiaId, pronta, min(1))
    expect(b.materialId).toBe(a.materialId)
    expect(await db.materialDaIdeia.count({ where: { ideiaId } })).toBe(1)
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, reuniaoId: pronta } })).toBe(2)
  })

  test('a lista velha não basta: removida ou não transcrita é conferida dentro da transação', async () => {
    const pronta = await reuniao()
    const aguardando = await reuniao({ transcrita: false, titulo: 'Reunião de 20/11' })
    const ideiaId = await ideia()
    const comoPronta = (id: string) => ({
      id,
      titulo: 'Reunião',
      data: AGORA,
      duracaoSeg: 1200,
      pronta: true,
      itens: 0,
    })
    listaVelha.reunioes = [comoPronta(pronta), comoPronta(aguardando)]
    await db.fonteDeConhecimento.update({ where: { id: pronta }, data: { estado: 'removida' } })
    await expect(anexarReuniaoNaIdeia(admin, ideiaId, pronta, AGORA)).rejects.toEqual(
      new ErroDeDominio('Reunião não encontrada neste projeto.'),
    )
    await expect(anexarReuniaoNaIdeia(admin, ideiaId, aguardando, AGORA)).rejects.toEqual(
      new ErroDeDominio('Esta reunião ainda não foi transcrita.'),
    )
    // de outro projeto, mesmo que a lista diga que é deste
    const deFora = await reuniao({ projetoId: outroProjeto, titulo: 'De outro projeto' })
    listaVelha.reunioes = [comoPronta(deFora)]
    await expect(anexarReuniaoNaIdeia(admin, ideiaId, deFora, AGORA)).rejects.toEqual(
      new ErroDeDominio('Reunião não encontrada neste projeto.'),
    )
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, reuniaoId: { not: null } } })).toBe(0)
  })

  test('ideia consolidada recusa', async () => {
    const pronta = await reuniao()
    const ideiaId = await ideia()
    await db.ideia.update({ where: { id: ideiaId }, data: { estado: 'consolidada' } })
    await expect(anexarReuniaoNaIdeia(admin, ideiaId, pronta, AGORA)).rejects.toEqual(
      new ErroDeDominio('Esta ideia já virou demanda.'),
    )
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId, reuniaoId: pronta } })).toBe(0)
  })
})

describe('reuniões no pacote do parceiro', () => {
  test('o pacote leva a reunião com os trechos e o minuto', async () => {
    const pronta = await reuniao()
    const ideiaId = await ideia()
    await anexarReuniaoNaIdeia(admin, ideiaId, pronta, AGORA)
    const p = conversa(await pedir(min(1)))
    expect(p.reunioes[0]?.trechos.map((t) => [t.inicioSeg, t.fimSeg])).toEqual([
      [0, 60],
      [780, 900],
    ])
    expect(p.mensagens.at(-1)).toMatchObject({
      autor: 'dono',
      texto: 'Anexei a reunião “Reunião com a clínica” (12/11).',
    })
  })

  test('áudio longo da ideia entra no pacote quando a transcrição fica pronta', async () => {
    const ideiaId = await ideia()
    await anexarNaIdeia(
      admin,
      ideiaId,
      {
        mime: 'audio/webm',
        stream: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), randomUUID()]).stream(),
        nome: 'Conversa com a recepção',
        duracaoSeg: 600,
        gravadoNoEstudio: false,
        consentimento: 'Recepção (teste)',
        comoMensagem: true,
      },
      AGORA,
    )
    const p1 = conversa(await pedir(min(1)))
    expect(p1.reunioes).toEqual([])
    await responder(
      { execucaoId: (await db.turnoDePlanejamento.findFirstOrThrow()).id } as TarefaParaWorker,
      {
        mensagem: 'Espero o áudio.',
      },
      min(2),
    )
    const t = await pegarTarefaDeConhecimento(['transcrever'], min(3))
    expect(
      await receberResultadoDeConhecimento(
        t!.id,
        {
          tentativa: t!.tentativa,
          fragmentos: [
            { ordem: 0, inicioSeg: 0, fimSeg: 300, texto: 'A recepção liga para cada paciente.' },
            { ordem: 1, inicioSeg: 300, fimSeg: 600, texto: 'O retorno é grátis.' },
          ],
        },
        min(3),
      ),
    ).toBe('aplicado')
    const p2 = conversa(await pedir(min(4)))
    expect(p2.reunioes).toEqual([
      expect.objectContaining({
        titulo: 'Conversa com a recepção',
        trechos: [
          { inicioSeg: 0, fimSeg: 300, texto: 'A recepção liga para cada paciente.' },
          { inicioSeg: 300, fimSeg: 600, texto: 'O retorno é grátis.' },
        ],
      }),
    ])
  })

  test('reunião sem nenhum trecho dentro do teto não vai ao pacote nem pode ser citada', async () => {
    const pronta = await reuniao()
    // o primeiro trecho já passa do teto de 60 mil caracteres: nada dela seria entregue
    const enorme = await reuniao({ titulo: 'Reunião enorme' })
    await db.fragmento.updateMany({
      where: { revisao: { fonteId: enorme }, ordem: 0 },
      data: { texto: 'x'.repeat(60_001) },
    })
    const ideiaId = await ideia()
    await anexarReuniaoNaIdeia(admin, ideiaId, pronta, AGORA)
    await anexarReuniaoNaIdeia(admin, ideiaId, enorme, min(1))
    const t = await pedir(min(2))
    expect(conversa(t).reunioes.map((r) => r.fonteId)).toEqual([pronta])
    // não sai em silêncio: o parceiro sabe que ela ficou de fora
    expect(conversa(t).reunioesDeFora).toEqual([
      { fonteId: enorme, titulo: 'Reunião enorme', motivo: 'sem_espaco' },
    ])
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(lerFerramentasDoTurno(turno.ferramentas).fontes.map((f) => f.fonteId)).toEqual([pronta])
    await responder(
      t!,
      {
        mensagem: 'Olhei.',
        propostas: { decisoes: [{ texto: 'Da enorme.', ref: `fonte:${enorme}#0` }] },
      },
      min(3),
    )
    const d = await db.registroDaIdeia.findFirstOrThrow({ where: { ideiaId, texto: 'Da enorme.' } })
    expect((d.origem as { ref?: string }).ref).toBeUndefined()
  })

  test('reunião anexada tem prioridade sobre os documentos da própria ideia; a que sobra é avisada', async () => {
    const pronta = await reuniao()
    const ideiaId = await ideia()
    await anexarReuniaoNaIdeia(admin, ideiaId, pronta, AGORA)
    // três documentos da ideia, todos mais novos que a reunião anexada
    for (const n of [1, 2, 3]) {
      await db.fonteDeConhecimento.create({
        data: {
          titulo: `Documento ${n}`,
          tipo: 'documento',
          ideiaId,
          projetoId: agenda,
          estado: 'disponivel',
          criadaEm: min(n),
          criadaPorId: admin.usuarioId,
          revisoes: {
            create: {
              numero: 1,
              hash: `h-${randomUUID()}`,
              tamanho: 10,
              mime: 'text/plain',
              caminho: null,
              fragmentos: { create: [{ ordem: 0, texto: `Texto do documento ${n}.` }] },
            },
          },
        },
      })
    }
    const p = conversa(await pedir(min(5)))
    expect(p.reunioes.map((r) => r.titulo)).toEqual([
      'Reunião com a clínica',
      'Documento 3',
      'Documento 2',
    ])
    expect(p.reunioesDeFora).toEqual([
      { fonteId: expect.any(String), titulo: 'Documento 1', motivo: 'mais_de_3' },
    ])
  })

  test('reunião removida depois de anexada sai do pacote', async () => {
    const pronta = await reuniao()
    const ideiaId = await ideia()
    await anexarReuniaoNaIdeia(admin, ideiaId, pronta, AGORA)
    await db.fonteDeConhecimento.update({ where: { id: pronta }, data: { estado: 'removida' } })
    expect(conversa(await pedir(min(1))).reunioes).toEqual([])
    // apagada de vez: a mensagem fica, sem a reunião
    await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId, reuniaoId: pronta } })
    await db.fonteDeConhecimento.delete({ where: { id: pronta } })
    expect(
      (await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId, autor: 'dono' } })).reuniaoId,
    ).toBeNull()
  })

  test('reunião que deixou de servir à ideia (escopo mudou) sai do pacote', async () => {
    const pronta = await reuniao()
    const ideiaId = await ideia()
    await anexarReuniaoNaIdeia(admin, ideiaId, pronta, AGORA)
    await db.ideia.update({
      where: { id: ideiaId },
      data: { escopo: { clientes: [], projetos: [], padroes: false } },
    })
    expect(conversa(await pedir(min(1))).reunioes).toEqual([])
  })

  test('decisão do parceiro cita fonte:<id>#840 e a tela recebe o ref', async () => {
    const pronta = await reuniao()
    const doPortal = await reuniao({ clienteId: portal, titulo: 'Reunião com o portal' })
    const ideiaId = await ideia()
    await anexarReuniaoNaIdeia(admin, ideiaId, pronta, AGORA)
    const t = await pedir(min(1))
    await responder(
      t!,
      {
        mensagem: 'Na reunião ficou combinado o retorno.',
        propostas: {
          decisoes: [
            { texto: 'Retorno só até 30 dias da consulta.', ref: `fonte:${pronta}#840` },
            { texto: 'Minuto inventado.', ref: `fonte:${pronta}#300` },
            { texto: 'Reunião de outro cliente.', ref: `fonte:${doPortal}#840` },
          ],
        },
      },
      min(2),
    )
    const registros = await db.registroDaIdeia.findMany({
      where: { ideiaId, tipo: 'decisao' },
      orderBy: { texto: 'asc' },
    })
    expect(registros.map((r) => [r.texto, (r.origem as { ref?: string }).ref ?? null])).toEqual([
      ['Minuto inventado.', null],
      ['Retorno só até 30 dias da consulta.', `fonte:${pronta}#840`],
      ['Reunião de outro cliente.', null],
    ])
    const tela = await obterConversa(admin, ideiaId, min(3))
    const d = tela!.painel.decisoes.find((x) => x.texto === 'Retorno só até 30 dias da consulta.')
    expect(d?.fonte).toEqual({
      rotulo: 'reunião 12/11 · min 14',
      trecho: {
        revisaoId: expect.any(String),
        inicioSeg: 840,
        fimSeg: 900,
        texto: 'Retorno só até 30 dias da consulta.',
        audio: false,
      },
    })
  })
})
