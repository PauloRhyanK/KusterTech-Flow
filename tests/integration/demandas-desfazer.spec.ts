import { afterAll, beforeEach, expect, test } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { desfazerConferenciaDaParte } from '@/modules/demandas/desfazer-service'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { conferirNoArPeloPaulo } from '@/modules/demandas/partes-service'
import { obterPaginaDaDemanda } from '@/modules/demandas/queries'
import { conferirRessalvaPeloPaulo } from '@/modules/demandas/ressalva-service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date()
const HA_UMA_HORA = new Date(AGORA.getTime() - 3_600_000)
const ANTES_DO_NO_AR = ['recebida', 'planejada', 'desenho', 'desenvolvida', 'testada', 'entregue']

let admin: Sujeito
let id: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-desfazer@local.test',
    nome: 'Admin Desfazer',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({
    data: { nome: 'Projeto Alfa', nomeNormalizado: 'projeto-alfa' },
  })
  const repo = await db.repositorioGitHub.create({
    data: {
      githubId: BigInt(8401),
      instalacaoId: BigInt(900001),
      nomeCompleto: 'exemplo/alfa',
      urlHtml: 'https://github.com/exemplo/alfa',
      privado: false,
      projetoId: projeto.id,
      vinculadoEm: AGORA,
      catalogadoEm: AGORA,
    },
  })
  const d = await db.demanda.create({
    data: {
      projetoId: projeto.id,
      repositorioId: repo.id,
      titulo: 'Publicada sem conferir',
      nivel: 'VAI_SOZINHO',
      temTela: true,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as unknown as object,
      etapaAtual: 'no_ar',
      concluidas: ANTES_DO_NO_AR,
      naoChegouDesde: HA_UMA_HORA,
    },
  })
  id = d.id
  await db.parteDaDemanda.deleteMany({ where: { demandaId: id } })
  await db.parteDaDemanda.create({
    data: {
      demandaId: id,
      repositorioId: repo.id,
      chave: 'alfa',
      ordem: 1,
      dependeDe: [],
      estado: 'NAO_CHEGOU',
      motivo: 'Publicada sem conferir o site',
      commitAlvo: 'abc1234def',
    },
  })
})

afterAll(async () => {
  await db.$disconnect()
})

async function relatoDaDemanda() {
  const d = await db.demanda.findUniqueOrThrow({ where: { id } })
  const sistema = await db.sistemaConectado.create({
    data: {
      nome: 'Sistema Alfa',
      url: 'https://alfa.example.com/v1',
      projetoId: d.projetoId,
      repositorioId: d.repositorioId,
    },
  })
  return db.relato.create({
    data: {
      sistemaId: sistema.id,
      idExterno: 'r-1',
      resultado: 'SEGUE',
      canal: 'SISTEMA',
      em: AGORA,
      autorIdExterno: 'u-1',
      autorNome: 'Pessoa',
      autorPapel: 'usuario',
      demandaId: id,
    },
  })
}

const estado = async () => ({
  demanda: await db.demanda.findUniqueOrThrow({ where: { id } }),
  parte: await db.parteDaDemanda.findFirstOrThrow({ where: { demandaId: id } }),
})

async function voltouAoQueEra() {
  const { demanda, parte } = await estado()
  expect(parte).toMatchObject({
    estado: 'NAO_CHEGOU',
    motivo: 'Publicada sem conferir o site',
    conferidaPorId: null,
    commitNoAr: null,
    noArEm: null,
  })
  expect(demanda).toMatchObject({
    encerrada: null,
    noArEm: null,
    etapaAtual: 'no_ar',
    concluidas: ANTES_DO_NO_AR,
  })
  expect(demanda.naoChegouDesde).not.toBeNull()
}

test('desfazer volta parte e demanda ao que eram, e dá para conferir de novo', async () => {
  await conferirNoArPeloPaulo(admin, id, 'alfa')
  expect((await obterPaginaDaDemanda(admin, id, new Date()))!.desfazer).toEqual({
    ressalva: false,
    partes: ['alfa'],
  })

  await desfazerConferenciaDaParte(admin, id, 'alfa')
  await voltouAoQueEra()
  expect((await obterPaginaDaDemanda(admin, id, new Date()))!.desfazer.partes).toEqual([])

  await conferirNoArPeloPaulo(admin, id, 'alfa')
  expect((await estado()).demanda.encerrada).toBe('no_ar')
})

test('conferência antiga, sem o estado anterior gravado, também desfaz', async () => {
  await conferirNoArPeloPaulo(admin, id, 'alfa')
  await db.eventoDaDemanda.updateMany({
    where: { demandaId: id, tipo: 'parte_conferida_pelo_paulo' },
    data: { dados: { chave: 'alfa' } },
  })
  await desfazerConferenciaDaParte(admin, id, 'alfa')
  await voltouAoQueEra()
})

test('sem permissão ou sem conferência, nada muda', async () => {
  await expect(desfazerConferenciaDaParte(admin, id, 'alfa')).rejects.toThrow(
    'Não há conferência sua a desfazer nesta parte.',
  )
  await conferirNoArPeloPaulo(admin, id, 'alfa')
  const leitor: Sujeito = {
    usuarioId: admin.usuarioId,
    papeis: [{ papel: 'APROVADOR', clienteId: null }],
  }
  await expect(desfazerConferenciaDaParte(leitor, id, 'alfa')).rejects.toBeInstanceOf(
    ErroDeAutorizacao,
  )
  expect((await estado()).demanda.encerrada).toBe('no_ar')
})

test('o aviso "no ar" ainda não enviado a quem pediu é retirado', async () => {
  await conferirNoArPeloPaulo(admin, id, 'alfa')
  const relato = await relatoDaDemanda()
  await db.envioDeAndamento.createMany({
    data: [
      { relatoId: relato.id, estado: 'entregue', mensagem: 'No ar', origem: 'automatico' },
      {
        relatoId: relato.id,
        estado: 'em_analise',
        mensagem: 'Em análise',
        origem: 'automatico',
        situacao: 'ENVIADO',
      },
    ],
  })
  await desfazerConferenciaDaParte(admin, id, 'alfa')
  const envios = await db.envioDeAndamento.findMany({ select: { estado: true } })
  expect(envios.map((e) => e.estado)).toEqual(['em_analise'])
})

test('"Não chegou" é recalculado pelas partes que sobram', async () => {
  const antiga = new Date(AGORA.getTime() - 5 * 3_600_000)
  await db.parteDaDemanda.create({
    data: {
      demandaId: id,
      repositorioId: (await estado()).parte.repositorioId,
      chave: 'beta',
      ordem: 2,
      dependeDe: [],
      estado: 'NO_AR',
    },
  })
  await conferirNoArPeloPaulo(admin, id, 'alfa')
  await db.parteDaDemanda.update({
    where: { demandaId_chave: { demandaId: id, chave: 'beta' } },
    data: { estado: 'NAO_CHEGOU', naoChegouEm: antiga },
  })
  await db.parteDaDemanda.update({
    where: { demandaId_chave: { demandaId: id, chave: 'alfa' } },
    data: { naoChegouEm: AGORA },
  })
  await desfazerConferenciaDaParte(admin, id, 'alfa')
  expect((await estado()).demanda.naoChegouDesde).toEqual(antiga)
})

test('desfazer a parte também reabre a ressalva já conferida', async () => {
  await conferirNoArPeloPaulo(admin, id, 'alfa')
  const motivo = 'Sem as rotas. Retomar publica mesmo assim; Encerrar não publica.'
  for (const [tipo, dados] of [
    ['travada', { motivo }],
    ['retomada', {}],
  ] as const) {
    await db.eventoDaDemanda.create({
      data: { idExterno: `t-${tipo}`, demandaId: id, tipo, origem: 'paulo', dados, em: AGORA },
    })
  }
  await conferirRessalvaPeloPaulo(admin, id)
  await desfazerConferenciaDaParte(admin, id, 'alfa')
  await conferirNoArPeloPaulo(admin, id, 'alfa')
  expect((await obterPaginaDaDemanda(admin, id, new Date()))!.ressalva?.conferidaEm).toBeNull()
})
