import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { abrirDemanda, retomarDemanda } from '@/modules/demandas/service'
import { sincronizarDemandasV2 } from '@/modules/fabrica-operacao/sincronizacao'
import { pegarTurno, receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { receberCapturaDoTeste } from '@/modules/fabrica-operacao/recepcao'
import { criarWorker, registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const SHA = 'e'.repeat(40)
const anterior = process.env.FLOW_ARQUIVOS_DIR

let admin: Sujeito
let projetoId: string
let repositorioId: string
let w1: string
let token: string
let dir: string

beforeEach(async () => {
  await limparBanco()
  dir = await mkdtemp(join(tmpdir(), 'flow-desenho-v2-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  const u = await criarUsuario({
    email: 'admin-desenho@local.test',
    nome: 'Admin Desenho',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetoId = (
    await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow', motorPadrao: 'v2' } })
  ).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9401),
        instalacaoId: BigInt(1),
        nomeCompleto: 'PauloRhyanK/KusterTech-Flow',
        urlHtml: 'https://github.com/PauloRhyanK/KusterTech-Flow',
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  const criado = await criarWorker(admin, 'oficina-1')
  w1 = criado.id
  token = criado.token
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

/** Demanda com tela já em "testada": plano aprovado com telas de QA, parte feita no commit que está no ar. */
async function demandaEmTeste(qa = true) {
  const { id } = await db.$transaction((tx) =>
    abrirDemanda(
      tx,
      {
        projetoId,
        repositorioId,
        titulo: 'Tela de custos',
        descricao: null,
        tipo: 'ajuste',
        nivel: 'vai_sozinho',
        temTela: true,
        origem: 'flow',
        usuarioId: admin.usuarioId,
      },
      AGORA,
    ),
  )
  await registrarPlanoAprovado(admin, {
    demandaId: id,
    conteudo: {
      objetivo: 'x',
      ...(qa ? { qa: [{ rota: '/fabrica/operacao', conferir: 'A tela abre.' }] } : {}),
    },
    etapas: [
      {
        chave: 'desenho',
        tipo: 'desenho',
        papel: 'designer',
        instrucoes: 'Desenhe.',
        verificacao: '',
        repositorioId,
        arquivos: [],
        dependeDe: [],
        prioridade: 0,
      },
    ],
  })
  // como em produção: com todas as partes feitas e a versão no ar, a demanda já tem `entregueEm`
  await db.demanda.update({
    where: { id },
    data: { etapaAtual: 'testada', espera: null, entregueEm: new Date() },
  })
  await db.parteDaDemanda.updateMany({
    where: { demandaId: id },
    data: { estado: 'NO_AR', chegaAoAr: 'VERSAO', commitAlvo: SHA },
  })
  await db.configuracaoDePublicacao.upsert({
    where: { repositorioId },
    create: { repositorioId, workflow: '', deployAutomatico: true, versaoNoAr: SHA },
    update: { deployAutomatico: true, versaoNoAr: SHA },
  })
  return id
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

async function enviarCaptura(turnoId: string, tela: 'desktop' | 'celular', id: string) {
  return receberCapturaDoTeste(
    `Bearer ${token}`,
    turnoId,
    new URLSearchParams({ id, tela }),
    new Headers({ 'content-length': String(PNG.byteLength), 'content-type': 'image/png' }),
    new Blob([PNG]).stream(),
  )
}

describe('teste no navegador (M5b)', () => {
  test('worker com a capacidade recebe o teste; capturas e "passou" concluem a etapa testada', async () => {
    const id = await demandaEmTeste()
    expect(await pegarTurno(w1, AGORA, () => false, false, true)).toBeNull() // sem a capacidade
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    expect(t).toMatchObject({
      finalidade: 'testar',
      sha: SHA,
      qa: { rotas: [{ rota: '/fabrica/operacao' }] },
    })
    const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    expect((await enviarCaptura(t!.execucaoId, 'desktop', ids[0]!)).status).toBe(201)
    expect((await enviarCaptura(t!.execucaoId, 'celular', ids[1]!)).status).toBe(201)
    expect(
      await receberResultadoDoTurno(
        w1,
        {
          idExterno: 'qa-1',
          turnoId: t!.execucaoId,
          geracao: 1,
          resultado: {
            tipo: 'turno',
            modelo: 'playwright',
            saida: { resultado: 'passou', resumo: 'Tudo abriu.', capturas: ids },
          },
        },
        AGORA,
      ),
    ).toBe('aplicado')
    const d = await db.demanda.findUniqueOrThrow({ where: { id }, select: { etapaAtual: true } })
    expect(d.etapaAtual).not.toBe('testada')
    expect(await db.eventoDaDemanda.count({ where: { demandaId: id, tipo: 'teste' } })).toBe(1)
    // já testado neste commit: nada novo
    expect(await pegarTurno(w1, AGORA, () => false, true, false)).toBeNull()
  })

  test('"passou" sem as duas capturas é recusado e conta como falha do turno', async () => {
    await demandaEmTeste()
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    await receberResultadoDoTurno(
      w1,
      {
        idExterno: 'qa-2',
        turnoId: t!.execucaoId,
        geracao: 1,
        resultado: {
          tipo: 'turno',
          modelo: 'playwright',
          saida: { resultado: 'passou', resumo: 'x', capturas: [] },
        },
      },
      AGORA,
    )
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.falhou).toBe(true)
  })

  test('reprovação: a demanda espera o dono na testada, sem teste novo; "tentar de novo" roda o teste outra vez no mesmo commit', async () => {
    const id = await demandaEmTeste()
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    await receberResultadoDoTurno(
      w1,
      {
        idExterno: 'qa-reprovou',
        turnoId: t!.execucaoId,
        geracao: 1,
        resultado: {
          tipo: 'turno',
          modelo: 'playwright',
          saida: { resultado: 'falhou', resumo: 'O botão Salvar não responde.', capturas: [] },
        },
      },
      AGORA,
    )
    const parada = () =>
      db.demanda.findUniqueOrThrow({
        where: { id },
        select: { etapaAtual: true, espera: true, esperaMotivo: true },
      })
    expect(await parada()).toEqual({
      etapaAtual: 'testada',
      espera: 'teste_falhou',
      esperaMotivo: 'O botão Salvar não responde.',
    })
    // nada anda sozinho: nem passo novo da demanda, nem outro teste
    const eventos = () => db.eventoDaDemanda.count({ where: { demandaId: id } })
    const antes = await eventos()
    await sincronizarDemandasV2(new Date(AGORA.getTime() + 60_000))
    expect(await eventos()).toBe(antes)
    expect(
      await pegarTurno(w1, new Date(AGORA.getTime() + 120_000), () => false, true, false),
    ).toBeNull()

    await retomarDemanda(admin, id)
    expect((await parada()).espera).toBeNull()
    const de_novo = await pegarTurno(w1, new Date(Date.now() + 60_000), () => false, true, false)
    expect(de_novo).toMatchObject({ finalidade: 'testar' })
    expect(de_novo!.execucaoId).not.toBe(t!.execucaoId)
  })

  test('falha da máquina no teste não gasta as 3 tentativas: espera e oferece de novo', async () => {
    await demandaEmTeste()
    let quando = AGORA
    const esperas = [5, 15, 30, 60]
    for (let i = 1; i <= 4; i++) {
      const t = await pegarTurno(w1, quando, () => false, true, false)
      expect(t).toMatchObject({ finalidade: 'testar' })
      await receberResultadoDoTurno(
        w1,
        {
          idExterno: `qa-amb-${i}`,
          turnoId: t!.execucaoId,
          geracao: 1,
          resultado: { tipo: 'falha_tecnica', motivo: 'o teste no navegador passou do prazo' },
        },
        quando,
      )
      const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
      expect(turno.tentarDepoisDe).toEqual(new Date(quando.getTime() + esperas[i - 1]! * 60_000))
      quando = turno.tentarDepoisDe!
    }
    expect(await pegarTurno(w1, quando, () => false, true, false)).toMatchObject({
      finalidade: 'testar',
    })
  })

  test('worker que só testa outro repositório não recebe o teste', async () => {
    await demandaEmTeste()
    expect(await pegarTurno(w1, AGORA, () => false, true, false, ['outro/repositorio'])).toBeNull()
    expect(
      await pegarTurno(w1, AGORA, () => false, true, false, ['PauloRhyanK/KusterTech-Flow']),
    ).toMatchObject({ finalidade: 'testar' })
  })

  test('sem telas de QA no plano (ou versão no ar diferente) não há teste', async () => {
    await demandaEmTeste(false)
    expect(await pegarTurno(w1, AGORA, () => false, true, false)).toBeNull()
  })

  test('versão no ar mais nova que o commit (outras demandas entraram depois): a parte no ar é testada', async () => {
    const id = await demandaEmTeste()
    await db.configuracaoDePublicacao.updateMany({ data: { versaoNoAr: 'b'.repeat(40) } })
    expect(await pegarTurno(w1, AGORA, () => false, true, false)).toMatchObject({
      finalidade: 'testar',
    })
    // parte ainda não confirmada no ar, com outra versão: sem teste
    await db.turnoDePlanejamento.deleteMany({ where: { demandaId: id } })
    await db.parteDaDemanda.updateMany({ data: { estado: 'PUBLICANDO' } })
    expect(await pegarTurno(w1, AGORA, () => false, true, false)).toBeNull()
  })

  test('projeto com `qa` na config: o teste vai ao ambiente temporário no commit mergeado, sem esperar o ar', async () => {
    const id = await demandaEmTeste()
    // projeto de cliente: publica pela fila, ainda não está no ar
    await db.configuracaoDePublicacao.updateMany({
      data: { deployAutomatico: false, versaoNoAr: null },
    })
    await db.parteDaDemanda.updateMany({
      where: { demandaId: id },
      data: { estado: 'FEITA', chegaAoAr: 'PUBLICACAO' },
    })
    // sem `qa`, nem o site nem o ambiente
    expect(await pegarTurno(w1, AGORA, () => false, true, false, null, true)).toBeNull()
    await db.repositorioGitHub.update({ where: { id: repositorioId }, data: { qaNaConfig: true } })
    // worker só com o teste do site não recebe
    expect(await pegarTurno(w1, AGORA, () => false, true, false, null, false)).toBeNull()
    expect(await pegarTurno(w1, AGORA, () => false, false, false, null, true)).toMatchObject({
      finalidade: 'testar',
      sha: SHA,
      repo: 'PauloRhyanK/KusterTech-Flow',
      qa: { rotas: [{ rota: '/fabrica/operacao' }], ambiente: true },
    })
  })

  test('com `qa` na config, até o site que se publica sozinho é testado no ambiente temporário', async () => {
    await demandaEmTeste()
    await db.repositorioGitHub.update({ where: { id: repositorioId }, data: { qaNaConfig: true } })
    expect(await pegarTurno(w1, AGORA, () => false, true, false)).toBeNull()
    expect(await pegarTurno(w1, AGORA, () => false, false, false, null, true)).toMatchObject({
      qa: { ambiente: true },
    })
  })

  test('captura de outro worker ou de turno encerrado é recusada', async () => {
    await demandaEmTeste()
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    const outro = await criarWorker(admin, 'oficina-2')
    const r = await receberCapturaDoTeste(
      `Bearer ${outro.token}`,
      t!.execucaoId,
      new URLSearchParams({ id: '33333333-3333-4333-8333-333333333333', tela: 'desktop' }),
      new Headers({ 'content-length': String(PNG.byteLength), 'content-type': 'image/png' }),
      new Blob([PNG]).stream(),
    )
    expect(r.status).toBe(409)
  })
})
