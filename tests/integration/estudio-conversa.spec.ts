import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { obterConversa } from '@/modules/estudio/queries'
import { configurarIdeia, criarIdeia, liberarWeb } from '@/modules/estudio/service'
import { pegarTurnoDaConversa } from '@/modules/estudio/turno'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { criarWorker } from '@/modules/fabrica-operacao/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)

let admin: Sujeito
let clinica: string
let loja: string
let workerId: string

beforeEach(async () => {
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
  loja = (
    await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
  ).id
  workerId = (await criarWorker(admin, 'oficina-estudio')).id
})

afterAll(async () => {
  await db.$disconnect()
})

async function ideia(clienteId: string, ferramentas: Record<string, string> = {}) {
  const { ideiaId } = await criarIdeia(
    admin,
    { origem: 'ideia', texto: 'Agenda online', clienteId },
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
      escopo: { clientes: [clienteId], projetos: [], padroes: false },
      ferramentas: ferramentas as never,
    },
    min(-60),
  )
  return ideiaId
}

describe('obterConversa', () => {
  test('leitor do cliente A não vê a conversa do cliente B (404)', async () => {
    const daLoja = await ideia(loja)
    const daClinica = await ideia(clinica)
    const leitorDaClinica: Sujeito = {
      usuarioId: 'leitor',
      papeis: [{ papel: 'LEITOR', clienteId: clinica }],
    }
    expect(await obterConversa(leitorDaClinica, daLoja)).toBeNull()
    expect((await obterConversa(leitorDaClinica, daClinica))?.ideia.id).toBe(daClinica)
    expect(await obterConversa(admin, randomUUID())).toBeNull()
  })

  test('mostra a espera, a resposta, o painel com selos e as ferramentas manuais', async () => {
    const ideiaId = await ideia(clinica, { conhecimento: 'manual' })
    let tela = await obterConversa(admin, ideiaId, AGORA)
    expect(tela?.espera).toBe('Na fila, começa em instantes.')
    expect(tela?.ideia).toMatchObject({
      titulo: 'Agenda online',
      origemRotulo: 'Ideia',
      projeto: null,
      parceiroRotulo: 'Claude · Opus',
      autonomiaRotulo: 'Assistido',
      webLiberada: false,
      siteDoProjeto: null,
    })
    expect(tela?.ferramentasManuais).toEqual([
      { nome: 'conhecimento', rotulo: 'Base de conhecimento' },
    ])
    expect(tela?.consolidar).toEqual({
      ok: false,
      motivo: 'Escolha o projeto onde a demanda vai nascer.',
    })

    const t = await pegarTurnoDaConversa(workerId, AGORA)
    expect((await obterConversa(admin, ideiaId, AGORA))?.espera).toBe('O parceiro está pensando…')
    await receberResultadoDoTurno(
      workerId,
      {
        idExterno: randomUUID(),
        turnoId: t!.execucaoId,
        geracao: 1,
        resultado: {
          tipo: 'turno',
          modelo: 'opus',
          saida: {
            mensagem: 'Vejo dois caminhos.',
            propostas: {
              decisoes: [{ texto: 'Recepção confirma.' }],
              materiais: [{ titulo: 'Agendas', tipo: 'pesquisa' }],
            },
            pergunta: { texto: 'Qual canal?', opcoes: ['WhatsApp', 'E-mail'], bloqueia: true },
          },
        },
      },
      AGORA,
    )
    await liberarWeb(admin, ideiaId, min(1))
    tela = await obterConversa(admin, ideiaId, min(1))
    expect(tela?.espera).toBeNull()
    expect(tela?.ideia.webLiberada).toBe(true)
    expect(tela?.mensagens.map((m) => [m.autor, m.quem, m.texto])).toEqual([
      ['dono', 'Paulo', 'Agenda online'],
      ['parceiro', 'Claude Opus', 'Vejo dois caminhos.'],
    ])
    expect(tela?.mensagens[1]).toMatchObject({
      pergunta: { texto: 'Qual canal?', opcoes: ['WhatsApp', 'E-mail'], bloqueia: true },
      aberta: true,
    })
    // decisão e pendência levam à resposta do parceiro de onde vieram (a pendência pelo caminho da pergunta)
    const daResposta = tela?.mensagens[1]?.id
    expect(tela?.painel.decisoes).toEqual([
      expect.objectContaining({
        texto: 'Recepção confirma.',
        selo: { texto: 'Proposta', tom: 'atencao' },
        decidir: true,
        mensagemId: daResposta,
      }),
    ])
    expect(tela?.painel.pendencias).toEqual([
      expect.objectContaining({
        texto: 'Qual canal?',
        selo: { texto: 'Espera você', tom: 'atencao' },
        detalhe: 'bloqueia o plano',
        resolver: true,
        mensagemId: daResposta,
      }),
    ])
    // origem fora da conversa na tela: nada de link
    await db.registroDaIdeia.create({
      data: {
        ideiaId,
        tipo: 'decisao',
        texto: 'Veio de mensagem antiga.',
        estado: 'proposta',
        origem: { mensagemId: randomUUID() },
        criadoEm: min(1),
      },
    })
    expect(
      (await obterConversa(admin, ideiaId, min(1)))?.painel.decisoes.find(
        (d) => d.texto === 'Veio de mensagem antiga.',
      )?.mensagemId,
    ).toBeNull()
    expect(tela?.painel.materiais).toEqual([
      expect.objectContaining({ titulo: 'Agendas', selo: 'Pesquisa' }),
    ])
    expect(tela?.consolidar.ok).toBe(false)
  })

  test('o site do projeto vem do ambiente de produção, só com host público (chip Abrir site, E17)', async () => {
    const projetoId = (
      await db.projeto.create({
        data: {
          nome: 'Agenda online',
          nomeNormalizado: 'agenda online',
          clientes: { create: { clienteId: clinica } },
          ambientes: {
            create: [
              { tipo: 'DEV', url: 'http://localhost:3000' },
              { tipo: 'PROD', url: 'https://agenda.exemplo.test' },
              { tipo: 'QA', url: 'https://qa.agenda.exemplo.test' },
            ],
          },
        },
      })
    ).id
    const { ideiaId } = await criarIdeia(
      admin,
      { origem: 'ideia', texto: 'Agenda online', clienteId: clinica, projetoId },
      min(-60),
    )
    const site = async () => (await obterConversa(admin, ideiaId, AGORA))?.ideia.siteDoProjeto
    expect(await site()).toBe('https://agenda.exemplo.test')
    // produção na rede da oficina: vale o de QA; QA também interno: só sobra o localhost, que não vale
    await db.ambiente.updateMany({
      where: { projetoId, tipo: 'PROD' },
      data: { url: 'https://flow.tail1234.ts.net' },
    })
    expect(await site()).toBe('https://qa.agenda.exemplo.test')
    await db.ambiente.updateMany({
      where: { projetoId, tipo: 'QA' },
      data: { url: 'http://192.168.1.20' },
    })
    expect(await site()).toBeNull()
  })
})
