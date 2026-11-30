import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { buscarConhecimento } from '@/modules/conhecimento/busca'
import { adicionarFonte } from '@/modules/conhecimento/fontes'
import { criarItem, mudarSituacao } from '@/modules/conhecimento/itens'
import {
  pegarTarefaDeConhecimento,
  receberResultadoDeConhecimento,
  reprocessarFonte,
} from '@/modules/conhecimento/processamento'
import { listarFontes } from '@/modules/conhecimento/queries'
import { trechosParaDemanda } from '@/modules/conhecimento/service'
import {
  anexarNaIdeia,
  CONSENTIMENTO_DO_ESTUDIO,
  LIMITE_DO_AUDIO_CURTO,
} from '@/modules/estudio/audio'
import { obterConversa } from '@/modules/estudio/queries'
import { configurarIdeia, criarIdeia } from '@/modules/estudio/service'
import type { PacoteDaConversa } from '@/modules/estudio/turno'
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
const anterior = process.env.FLOW_ARQUIVOS_DIR

let dir: string
let admin: Sujeito
let clinica: string
let agenda: string
let repositorioId: string
let workerId: string
let token: string

beforeEach(async () => {
  modulos.estudio = true
  dir = await mkdtemp(join(tmpdir(), 'flow-estudio-audio-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-estudio-audio@local.test', nome: 'Paulo', senhaHash: 'x' },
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
        githubId: BigInt(9301),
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
  const w = await criarWorker(admin, 'oficina-estudio-audio')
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

const bytes = (texto: string) => new Blob([texto]).stream()
/** Começo de um WebM (EBML) e de um MP3 (ID3): a assinatura confere com o tipo declarado. */
const EBML = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])
const webm = (texto: string) => new Blob([EBML, texto]).stream()
const mp3 = (texto: string) => new Blob(['ID3', texto]).stream()

type Anexo = Parameters<typeof anexarNaIdeia>[2]
const gravacao = (extra: Partial<Anexo> = {}): Anexo => ({
  mime: 'audio/webm;codecs=opus',
  stream: webm(`áudio falso ${randomUUID()}`),
  nome: 'Gravação de 30/11 12:00',
  duracaoSeg: 42,
  gravadoNoEstudio: true,
  consentimento: null,
  comoMensagem: true,
  ...extra,
})

/** Áudio longo vem como arquivo (a gravação do Estúdio para em 3 min): pede quem autorizou. */
const longo = (extra: Partial<Anexo> = {}): Anexo =>
  gravacao({ duracaoSeg: 600, gravadoNoEstudio: false, consentimento: 'Cliente (teste)', ...extra })

const documento = (nome: string, mime: string, texto: string, comoMensagem = false): Anexo => ({
  mime,
  stream: bytes(texto),
  nome,
  duracaoSeg: null,
  gravadoNoEstudio: false,
  consentimento: null,
  comoMensagem,
})

async function ideia(e: { clienteId?: string; projetoId?: string } = {}): Promise<string> {
  const { ideiaId } = await criarIdeia(
    admin,
    {
      origem: e.projetoId ? 'evolucao' : 'ideia',
      texto: 'Agenda online',
      clienteId: e.clienteId ?? null,
      projetoId: e.projetoId ?? null,
    },
    min(-60),
  )
  return ideiaId
}

async function emConversa(ideiaId: string): Promise<void> {
  await configurarIdeia(
    admin,
    ideiaId,
    {
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: 'aprovar_desenho',
      escopo: { clientes: [], projetos: [], padroes: false },
      ferramentas: {},
    },
    min(-60),
  )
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

const transcricao = (tentativa: number, texto: string) => ({
  tentativa,
  fragmentos: [{ ordem: 0, inicioSeg: 0, fimSeg: 42, texto }],
})

async function transcreverCurto(texto: string, agora: Date = AGORA) {
  const t = await pegarTarefaDeConhecimento(['transcrever_curto'], agora)
  expect(t).not.toBeNull()
  expect(t!.tipo).toBe('transcrever')
  expect(await receberResultadoDeConhecimento(t!.id, transcricao(t!.tentativa, texto), agora)).toBe(
    'aplicado',
  )
}

describe('anexar na ideia', () => {
  test('gravação vira fonte da ideia, material e mensagem do dono, com o consentimento do Estúdio', async () => {
    const ideiaId = await ideia()
    const r = await anexarNaIdeia(admin, ideiaId, gravacao(), AGORA)
    expect(r.mensagemId).not.toBeNull()
    const fonte = await db.fonteDeConhecimento.findFirstOrThrow({ where: { ideiaId } })
    expect(fonte).toMatchObject({
      tipo: 'audio',
      duracaoSeg: 42,
      consentimento: CONSENTIMENTO_DO_ESTUDIO,
      classificacao: 'interna',
      clienteId: null,
      projetoId: null,
    })
    expect(
      await db.materialDaIdeia.findUniqueOrThrow({ where: { id: r.materialId } }),
    ).toMatchObject({ ideiaId, tipo: 'audio', fonteId: fonte.id })
    expect(
      await db.mensagemDaIdeia.findUniqueOrThrow({ where: { id: r.mensagemId! } }),
    ).toMatchObject({ ideiaId, autor: 'dono', texto: '', fonteId: fonte.id })
  })

  test('fonte de ideia com projeto leva o projeto da ideia', async () => {
    const ideiaId = await ideia({ projetoId: agenda })
    await anexarNaIdeia(admin, ideiaId, gravacao(), AGORA)
    expect(await db.fonteDeConhecimento.findFirstOrThrow({ where: { ideiaId } })).toMatchObject({
      projetoId: agenda,
    })
  })

  test('arquivo de áudio sem consentimento → "Diga quem autorizou a gravação."', async () => {
    const ideiaId = await ideia()
    await expect(
      anexarNaIdeia(
        admin,
        ideiaId,
        gravacao({
          gravadoNoEstudio: false,
          consentimento: '  ',
          mime: 'audio/mpeg',
          stream: mp3('som'),
        }),
        AGORA,
      ),
    ).rejects.toEqual(new ErroDeDominio('Diga quem autorizou a gravação.'))
    expect(await db.fonteDeConhecimento.count()).toBe(0)
    await anexarNaIdeia(
      admin,
      ideiaId,
      gravacao({
        gravadoNoEstudio: false,
        consentimento: 'Cliente na reunião',
        mime: 'audio/mpeg',
        stream: mp3('som'),
      }),
      AGORA,
    )
    expect(await db.fonteDeConhecimento.findFirstOrThrow({ where: { ideiaId } })).toMatchObject({
      consentimento: 'Cliente na reunião',
    })
  })

  test('conteúdo que não bate com o tipo declarado é recusado', async () => {
    const ideiaId = await ideia()
    await expect(
      anexarNaIdeia(admin, ideiaId, gravacao({ stream: bytes('%PDF-1.7 disfarçado') }), AGORA),
    ).rejects.toEqual(new ErroDeDominio('O conteúdo do arquivo não bate com o tipo dele.'))
    expect(await db.fonteDeConhecimento.count()).toBe(0)
  })

  test('"gravado no Estúdio" só vale para gravação webm/ogg/mp4 de até 180 s', async () => {
    const ideiaId = await ideia()
    for (const extra of [
      { duracaoSeg: 600 },
      { duracaoSeg: null },
      { mime: 'audio/mpeg', stream: mp3('som') },
    ]) {
      await expect(anexarNaIdeia(admin, ideiaId, gravacao(extra), AGORA)).rejects.toEqual(
        new ErroDeDominio('Diga quem autorizou a gravação.'),
      )
    }
    await anexarNaIdeia(
      admin,
      ideiaId,
      gravacao({ mime: 'audio/ogg', stream: new Blob(['OggS', 'som']).stream() }),
      AGORA,
    )
    expect(await db.fonteDeConhecimento.findFirstOrThrow({ where: { ideiaId } })).toMatchObject({
      consentimento: CONSENTIMENTO_DO_ESTUDIO,
    })
  })

  test('imagem é recusada com a mensagem do P0', async () => {
    const ideiaId = await ideia()
    await expect(
      anexarNaIdeia(admin, ideiaId, gravacao({ mime: 'image/png', nome: 'foto.png' }), AGORA),
    ).rejects.toEqual(
      new ErroDeDominio('Imagens ainda não entram no Estúdio. Descreva a imagem ou anexe um PDF.'),
    )
  })

  test('documento .md entra como material e é lido; .pdf entra como material "PDF ainda não é lido"', async () => {
    const ideiaId = await ideia()
    await emConversa(ideiaId)
    const md = await anexarNaIdeia(
      admin,
      ideiaId,
      documento(
        'regras.md',
        'text/markdown',
        '# Regras\nA recepção confirma cada horário marcado.',
        true,
      ),
      AGORA,
    )
    await anexarNaIdeia(
      admin,
      ideiaId,
      documento('contrato.pdf', 'application/pdf', '%PDF-1.4 falso'),
      AGORA,
    )
    expect(
      await db.fonteDeConhecimento.findFirstOrThrow({
        where: { ideiaId, titulo: 'regras.md' },
      }),
    ).toMatchObject({ tipo: 'documento', estado: 'disponivel' })
    expect(await db.fragmento.count({ where: { revisao: { fonte: { ideiaId } } } })).toBe(1)
    expect(
      await db.mensagemDaIdeia.findUniqueOrThrow({ where: { id: md.mensagemId! } }),
    ).toMatchObject({ texto: 'Anexei "regras.md".', fonteId: null })
    const tela = await obterConversa(admin, ideiaId, AGORA)
    expect(tela!.painel.materiais.map((m) => [m.titulo, m.selo])).toEqual([
      ['regras.md', 'Documento'],
      ['contrato.pdf', 'PDF ainda não é lido'],
    ])
    expect(tela!.mensagens.at(-1)).toMatchObject({ texto: 'Anexei "regras.md".', audio: null })
  })

  test('ideia consolidada ou de outro escopo não recebe anexo', async () => {
    const ideiaId = await ideia()
    await db.ideia.update({ where: { id: ideiaId }, data: { estado: 'consolidada' } })
    await expect(anexarNaIdeia(admin, ideiaId, gravacao(), AGORA)).rejects.toEqual(
      new ErroDeDominio('Esta ideia já virou demanda.'),
    )
    const deOutro = await ideia({ clienteId: clinica })
    const outroCliente = (
      await db.cliente.create({ data: { nome: 'Outro', nomeNormalizado: 'outro' } })
    ).id
    const deFora: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: outroCliente }],
    }
    await expect(anexarNaIdeia(deFora, deOutro, gravacao(), AGORA)).rejects.toBeTruthy()
    expect(await db.fonteDeConhecimento.count()).toBe(0)
  })

  test('falha ao gravar o material remove a fonte que acabou de entrar', async () => {
    const ideiaId = await ideia()
    const original = db.$transaction.bind(db)
    let chamadas = 0
    vi.spyOn(db, '$transaction').mockImplementation(((...args: unknown[]) => {
      chamadas++
      // 1ª: a fonte (adicionarFonte); 2ª: material e mensagem; 3ª: a remoção
      if (chamadas === 2) throw new Error('banco caiu')
      return (original as (...a: unknown[]) => unknown)(...args)
    }) as never)
    await expect(anexarNaIdeia(admin, ideiaId, gravacao(), AGORA)).rejects.toThrow('banco caiu')
    vi.restoreAllMocks()
    expect(
      await db.fonteDeConhecimento.findMany({ where: { ideiaId }, select: { estado: true } }),
    ).toEqual([{ estado: 'removida' }])
    expect(await db.materialDaIdeia.count()).toBe(0)
  })
})

describe('isolamento da fonte de ideia (Review Focus 1)', () => {
  test('áudio da ideia não entra no pacote do planejador de uma demanda', async () => {
    const semProjeto = await ideia()
    const comProjeto = await ideia({ projetoId: agenda })
    for (const id of [semProjeto, comProjeto]) {
      await anexarNaIdeia(admin, id, gravacao(), AGORA)
      await transcreverCurto('A recepção confirma cada horário marcado.')
    }
    await adicionarFonte(
      admin,
      {
        titulo: 'Ata do projeto',
        tipo: 'texto',
        projetoId: agenda,
        classificacao: 'interna',
        texto: 'Na ata: a recepção confirma o horário por telefone.',
      },
      AGORA,
    )
    const demandaId = await criarDemandaV2(agenda, repositorioId)
    const trechos = await trechosParaDemanda(db, demandaId, ['recepção', 'horário'])
    expect(trechos.map((t) => t.fonte)).toEqual(['Ata do projeto'])
  })

  test('áudio da ideia não aparece na busca do conhecimento nem na lista de fontes', async () => {
    const ideiaId = await ideia({ projetoId: agenda })
    await anexarNaIdeia(admin, ideiaId, gravacao({ nome: 'Gravação secreta' }), AGORA)
    await transcreverCurto('A recepção confirma cada horário marcado.')
    const achado = await buscarConhecimento(admin, 'recepção horário', {}, AGORA)
    expect(achado.trechos).toEqual([])
    expect((await listarFontes(admin)).map((f) => f.titulo)).not.toContain('Gravação secreta')
    expect((await listarFontes(admin, agenda)).map((f) => f.titulo)).toEqual([])
  })

  test('duas ideias com áudios de mesmo nome criam duas fontes', async () => {
    const a = await ideia()
    const b = await ideia()
    const mesmo = 'mesmo áudio'
    await anexarNaIdeia(admin, a, gravacao({ stream: webm(mesmo) }), AGORA)
    await anexarNaIdeia(admin, b, gravacao({ stream: webm(mesmo) }), AGORA)
    const fontes = await db.fonteDeConhecimento.findMany({ select: { ideiaId: true } })
    expect(fontes.map((f) => f.ideiaId).sort()).toEqual([a, b].sort())
  })

  test('dois áudios de mesmo nome na mesma ideia são duas fontes (um não apaga o outro)', async () => {
    const ideiaId = await ideia()
    await anexarNaIdeia(admin, ideiaId, gravacao(), AGORA)
    await anexarNaIdeia(admin, ideiaId, gravacao(), AGORA)
    expect(await db.fonteDeConhecimento.count({ where: { ideiaId } })).toBe(2)
    expect(await db.revisaoDaFonte.count({ where: { numero: { gt: 1 } } })).toBe(0)
  })

  test('transcrição de fonte de ideia não abre extração; documento da ideia também não', async () => {
    const ideiaId = await ideia()
    await anexarNaIdeia(admin, ideiaId, gravacao(), AGORA)
    await transcreverCurto('Decidimos que a recepção confirma.')
    await anexarNaIdeia(
      admin,
      ideiaId,
      documento('notas.txt', 'text/plain', 'Regra: retorno só até 30 dias.'),
      AGORA,
    )
    expect(await db.tarefaDeConhecimento.count({ where: { tipo: 'extrair' } })).toBe(0)
    const fonte = await db.fonteDeConhecimento.findFirstOrThrow({
      where: { ideiaId, tipo: 'audio' },
    })
    await expect(reprocessarFonte(admin, fonte.id, 'extrair')).rejects.toEqual(
      new ErroDeDominio('Fonte de ideia do Estúdio não vira conhecimento.'),
    )
  })
})

describe('curadoria não cita fonte de ideia', () => {
  test('revisão de fonte de ideia não vira evidência de item', async () => {
    const ideiaId = await ideia({ projetoId: agenda })
    await anexarNaIdeia(
      admin,
      ideiaId,
      documento('notas.md', 'text/markdown', 'A recepção confirma cada horário.'),
      AGORA,
    )
    const revisao = await db.revisaoDaFonte.findFirstOrThrow({
      where: { fonte: { ideiaId } },
    })
    const itemId = await criarItem(
      admin,
      {
        titulo: 'Recepção confirma horários',
        resumo: 'A recepção confirma cada horário.',
        tipo: 'decisao',
        dimensao: 'negocio',
        projetoId: agenda,
      },
      AGORA,
    )
    await expect(
      mudarSituacao(
        admin,
        itemId,
        'confirmado',
        { motivo: 'ideia', evidencias: [{ revisaoId: revisao.id }] },
        AGORA,
      ),
    ).rejects.toEqual(new ErroDeDominio('Fonte não encontrada.'))
    expect(await db.evidenciaDoItem.count()).toBe(0)
  })
})

describe('transcrever_curto (decisão 5)', () => {
  async function reuniaoDeProjeto() {
    return adicionarFonte(
      admin,
      {
        titulo: 'Reunião de projeto',
        tipo: 'audio',
        projetoId: agenda,
        classificacao: 'interna',
        consentimento: 'participantes avisados (teste)',
        arquivo: { nome: 'r.ogg', mime: 'audio/ogg', stream: bytes('reunião') },
      },
      AGORA,
    )
  }

  test('transcrever_curto entrega áudio de ideia com 120 s e não entrega com 600 s nem o de uma reunião de projeto', async () => {
    await reuniaoDeProjeto()
    await anexarNaIdeia(admin, await ideia(), longo(), AGORA)
    await anexarNaIdeia(
      admin,
      await ideia(),
      gravacao({ duracaoSeg: null, gravadoNoEstudio: false, consentimento: 'eu' }),
      AGORA,
    )
    expect(await pegarTarefaDeConhecimento(['transcrever_curto'], AGORA)).toBeNull()
    const curta = await ideia()
    await anexarNaIdeia(admin, curta, gravacao({ duracaoSeg: 120 }), AGORA)
    const t = await pegarTarefaDeConhecimento(['transcrever_curto'], AGORA)
    expect(t).toMatchObject({ tipo: 'transcrever', fonte: { tipo: 'audio' } })
    const pega = await db.tarefaDeConhecimento.findUniqueOrThrow({
      where: { id: t!.id },
      select: { revisao: { select: { fonte: { select: { ideiaId: true } } } } },
    })
    expect(pega.revisao.fonte.ideiaId).toBe(curta)
    expect(await pegarTarefaDeConhecimento(['transcrever_curto'], AGORA)).toBeNull()
  })

  test('áudio de ideia maior que 3 MiB não é curto', async () => {
    await anexarNaIdeia(
      admin,
      await ideia(),
      gravacao({
        stream: new Blob([EBML, new Uint8Array(LIMITE_DO_AUDIO_CURTO + 1)]).stream(),
      }),
      AGORA,
    )
    expect(await pegarTarefaDeConhecimento(['transcrever_curto'], AGORA)).toBeNull()
  })

  test('transcrever (janela) continua entregando todos', async () => {
    await reuniaoDeProjeto()
    await anexarNaIdeia(admin, await ideia(), longo(), min(1))
    await anexarNaIdeia(admin, await ideia(), gravacao({ duracaoSeg: 60 }), min(2))
    for (let i = 0; i < 3; i++) {
      expect(await pegarTarefaDeConhecimento(['transcrever'], min(3))).not.toBeNull()
    }
    expect(await pegarTarefaDeConhecimento(['transcrever'], min(3))).toBeNull()
  })

  test('transcrição curta presa volta à fila em 30 min, não em 8 h', async () => {
    await anexarNaIdeia(admin, await ideia(), gravacao(), AGORA)
    expect(await pegarTarefaDeConhecimento(['transcrever_curto'], AGORA)).not.toBeNull()
    expect(await pegarTarefaDeConhecimento(['transcrever_curto'], min(29))).toBeNull()
    expect(await pegarTarefaDeConhecimento(['transcrever_curto'], min(31))).not.toBeNull()
  })

  test('a tarefa curta vai marcada curto: true; a reunião de projeto não', async () => {
    await reuniaoDeProjeto()
    await anexarNaIdeia(admin, await ideia(), gravacao({ duracaoSeg: 60 }), min(1))
    const curta = await pegarTarefaDeConhecimento(['transcrever_curto'], min(2))
    expect(curta).toMatchObject({ tipo: 'transcrever', curto: true })
    const reuniao = await pegarTarefaDeConhecimento(['transcrever'], min(2))
    expect(reuniao).not.toHaveProperty('curto')
  })

  test('o worker mediu mais de 180 s: a duração fica gravada e o áudio sai do curto (vai para a noite)', async () => {
    const ideiaId = await ideia()
    await anexarNaIdeia(admin, ideiaId, gravacao({ duracaoSeg: 60 }), AGORA)
    const t = await pegarTarefaDeConhecimento(['transcrever_curto'], AGORA)
    expect(
      await receberResultadoDeConhecimento(
        t!.id,
        { tentativa: t!.tentativa, falha: 'o áudio tem 612 s', duracaoSeg: 612 },
        AGORA,
      ),
    ).toBe('aplicado')
    expect(await db.fonteDeConhecimento.findFirstOrThrow({ where: { ideiaId } })).toMatchObject({
      duracaoSeg: 612,
    })
    expect(await pegarTarefaDeConhecimento(['transcrever_curto'], min(1))).toBeNull()
    expect(await pegarTarefaDeConhecimento(['transcrever'], min(1))).not.toBeNull()
  })

  test('duração medida não muda fonte que não é de ideia', async () => {
    await reuniaoDeProjeto()
    const t = await pegarTarefaDeConhecimento(['transcrever'], AGORA)
    await receberResultadoDeConhecimento(
      t!.id,
      { tentativa: t!.tentativa, falha: 'x', duracaoSeg: 5 },
      AGORA,
    )
    expect(
      await db.fonteDeConhecimento.findFirstOrThrow({ where: { titulo: 'Reunião de projeto' } }),
    ).toMatchObject({ duracaoSeg: null })
  })

  test('com o Estúdio desligado, transcrever_curto não entrega nada', async () => {
    await anexarNaIdeia(admin, await ideia(), gravacao(), AGORA)
    modulos.estudio = false
    expect(await pegarTarefaDeConhecimento(['transcrever_curto'], AGORA)).toBeNull()
  })
})

describe('áudio na conversa', () => {
  test('mensagem de áudio espera a transcrição; ao chegar, o pacote leva o texto e a vez é do parceiro', async () => {
    const ideiaId = await ideia()
    await emConversa(ideiaId)
    const t1 = await pedir()
    await responder(t1!, { mensagem: 'Conte mais.' })
    await anexarNaIdeia(admin, ideiaId, gravacao(), min(1))
    expect(await pedir(min(2))).toBeNull()
    const tela = await obterConversa(admin, ideiaId, min(2))
    expect(tela!.mensagens.at(-1)).toMatchObject({
      autor: 'dono',
      audio: { duracaoSeg: 42, estado: 'transcrevendo', aNoite: false },
    })
    await transcreverCurto('Quero que a recepção confirme cada horário.', min(3))
    const p = conversa(await pedir(min(4)))
    expect(p.mensagens.at(-1)).toMatchObject({
      autor: 'dono',
      texto: 'Quero que a recepção confirme cada horário.',
    })
    const depois = await obterConversa(admin, ideiaId, min(4))
    expect(depois!.mensagens.find((m) => m.audio !== null)).toMatchObject({
      texto: 'Quero que a recepção confirme cada horário.',
      audio: { duracaoSeg: 42, estado: 'transcrito' },
    })
  })

  test('tarefa que falhou de vez: o pacote leva "[áudio sem transcrição]"', async () => {
    const ideiaId = await ideia()
    await emConversa(ideiaId)
    const t1 = await pedir()
    await responder(t1!, { mensagem: 'Conte mais.' })
    await anexarNaIdeia(admin, ideiaId, gravacao(), min(1))
    for (let i = 0; i < 3; i++) {
      const t = await pegarTarefaDeConhecimento(['transcrever_curto'], min(2 + i))
      expect(
        await receberResultadoDeConhecimento(
          t!.id,
          { tentativa: t!.tentativa, falha: 'sem whisper' },
          min(2 + i),
        ),
      ).toBe('aplicado')
    }
    expect(await db.tarefaDeConhecimento.findFirstOrThrow()).toMatchObject({ estado: 'falhou' })
    const p = conversa(await pedir(min(6)))
    expect(p.mensagens.at(-1)).toMatchObject({ autor: 'dono', texto: '[áudio sem transcrição]' })
  })

  test('áudio longo ou sem duração aparece como "transcreve à noite"', async () => {
    const ideiaId = await ideia()
    await emConversa(ideiaId)
    await anexarNaIdeia(admin, ideiaId, longo(), min(1))
    await anexarNaIdeia(
      admin,
      ideiaId,
      gravacao({ duracaoSeg: null, gravadoNoEstudio: false, consentimento: 'eu' }),
      min(2),
    )
    const tela = await obterConversa(admin, ideiaId, min(3))
    expect(tela!.mensagens.filter((m) => m.audio).map((m) => m.audio)).toEqual([
      { duracaoSeg: 600, estado: 'transcrevendo', aNoite: true },
      { duracaoSeg: 0, estado: 'transcrevendo', aNoite: true },
    ])
  })

  test('áudio longo não trava a conversa: o pacote leva "[áudio será transcrito à noite]"', async () => {
    const ideiaId = await ideia()
    await emConversa(ideiaId)
    const t1 = await pedir()
    await responder(t1!, { mensagem: 'Conte mais.' })
    await anexarNaIdeia(admin, ideiaId, longo(), min(1))
    const p = conversa(await pedir(min(2)))
    expect(p.motivo).toBe('mensagem')
    expect(p.mensagens.at(-1)).toMatchObject({
      autor: 'dono',
      texto: '[áudio será transcrito à noite]',
    })
  })

  test('áudio curto pendente ainda segura a vez; longo pendente não', async () => {
    const ideiaId = await ideia()
    await emConversa(ideiaId)
    const t1 = await pedir()
    await responder(t1!, { mensagem: 'Conte mais.' })
    await anexarNaIdeia(admin, ideiaId, longo(), min(1))
    await anexarNaIdeia(admin, ideiaId, gravacao({ duracaoSeg: 30 }), min(1))
    expect(await pedir(min(2))).toBeNull()
  })

  test('a transcrição do áudio longo que chega depois abre um turno novo (continuar), uma vez só', async () => {
    const ideiaId = await ideia()
    await emConversa(ideiaId)
    const t1 = await pedir()
    await responder(t1!, { mensagem: 'Conte mais.' })
    await anexarNaIdeia(admin, ideiaId, longo(), min(1))
    const t2 = await pedir(min(2))
    await responder(t2!, { mensagem: 'Vou esperar o áudio.' }, min(3))
    expect(await pedir(min(4))).toBeNull()
    // a janela da noite transcreve
    const t = await pegarTarefaDeConhecimento(['transcrever'], min(5))
    expect(
      await receberResultadoDeConhecimento(
        t!.id,
        transcricao(t!.tentativa, 'A recepção liga para cada paciente.'),
        min(5),
      ),
    ).toBe('aplicado')
    const t3 = await pedir(min(6))
    const p = conversa(t3)
    expect(p.motivo).toBe('continuar')
    expect(p.mensagens.map((m) => m.texto)).toContain('A recepção liga para cada paciente.')
    await responder(t3!, { mensagem: 'Entendi.' }, min(7))
    expect(await pedir(min(8))).toBeNull()
  })

  test('ideia criada com áudio começa sem mensagem de texto', async () => {
    const { ideiaId } = await criarIdeia(
      admin,
      { origem: 'reuniao', texto: '  ', comAnexo: true },
      AGORA,
    )
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId } })).toBe(0)
    await anexarNaIdeia(admin, ideiaId, gravacao(), AGORA)
    expect(await db.mensagemDaIdeia.count({ where: { ideiaId } })).toBe(1)
  })
})
