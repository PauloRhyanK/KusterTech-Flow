import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, expect, test } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { buscarDemandasParaAFabrica } from '@/modules/demandas/recepcao-fabrica'
import { criarFonteDaFabrica } from '@/modules/fabrica/service'
import {
  obterListaDeDemandas,
  obterPaginaDaDemanda,
  obterResolucao,
} from '@/modules/demandas/queries'
import {
  conferirRessalvaPeloPaulo,
  reabrirRessalvaPeloPaulo,
} from '@/modules/demandas/ressalva-service'
import { criarDemanda } from '@/modules/demandas/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date()
const MOTIVO = 'O servidor não tem as rotas. Retomar publica mesmo assim; Encerrar não publica.'

let admin: Sujeito
const semPermissao: Sujeito = {
  usuarioId: '00000000-0000-0000-0000-000000000000',
  papeis: [{ papel: 'APROVADOR', clienteId: null }],
}
let id: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-ressalva@local.test',
    nome: 'Admin Ressalva',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({
    data: { nome: 'Projeto Alfa', nomeNormalizado: 'projeto-alfa' },
  })
  const repo = await db.repositorioGitHub.create({
    data: {
      githubId: BigInt(8301),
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
      titulo: 'Editor de telas',
      nivel: 'VAI_SOZINHO',
      temTela: true,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as unknown as object,
      etapaAtual: 'no_ar',
      concluidas: [],
      encerrada: 'no_ar',
      noArEm: AGORA,
    },
  })
  id = d.id
  for (const [tipo, dados] of [
    ['travada', { motivo: MOTIVO }],
    ['retomada', {}],
  ] as const) {
    await db.eventoDaDemanda.create({
      data: { idExterno: randomUUID(), demandaId: id, tipo, origem: 'paulo', dados, em: AGORA },
    })
  }
})

afterAll(async () => {
  await db.$disconnect()
})

const linhaNoAr = async () =>
  (await obterListaDeDemandas(admin, null, new Date())).grupos.find((g) => g.chave === 'no_ar')!
    .linhas[0]!

test('lista e página mostram a ressalva da publicada mesmo assim', async () => {
  expect((await linhaNoAr()).estado.texto).toBe('No ar com ressalva')
  const pagina = await obterPaginaDaDemanda(admin, id, new Date())
  expect(pagina!.ressalva).toMatchObject({
    motivo: 'O servidor não tem as rotas.',
    conferidaEm: null,
  })
})

test('"Conferi, funciona" registra quem conferiu e tira a ressalva', async () => {
  await conferirRessalvaPeloPaulo(admin, id)
  expect((await linhaNoAr()).estado.texto).not.toBe('No ar com ressalva')
  const evento = await db.eventoDaDemanda.findFirstOrThrow({
    where: { demandaId: id, tipo: 'ressalva_conferida' },
  })
  expect(evento).toMatchObject({ origem: 'paulo', usuarioId: admin.usuarioId })
})

test('conferir duas vezes é recusado', async () => {
  await conferirRessalvaPeloPaulo(admin, id)
  await expect(conferirRessalvaPeloPaulo(admin, id)).rejects.toThrow(
    'Esta demanda não tem ressalva a conferir.',
  )
})

test('sem permissão → ErroDeAutorizacao e nada é gravado', async () => {
  await expect(conferirRessalvaPeloPaulo(semPermissao, id)).rejects.toBeInstanceOf(
    ErroDeAutorizacao,
  )
  expect(await db.eventoDaDemanda.count({ where: { tipo: 'ressalva_conferida' } })).toBe(0)
})

test('sem conferir, a ressalva antiga continua na tela Demandas', async () => {
  const ha60 = new Date(Date.now() - 60 * 24 * 60 * 60_000)
  await db.demanda.update({ where: { id }, data: { noArEm: ha60 } })
  expect((await linhaNoAr()).estado.texto).toBe('No ar com ressalva')
})

test('a conferência não volta para a Fábrica', async () => {
  const { token } = await criarFonteDaFabrica(admin, 'kit')
  const antes = await buscarDemandasParaAFabrica(`Bearer ${token}`, '0', new Date())
  const cursor = (antes.corpo as { cursor: string }).cursor
  await conferirRessalvaPeloPaulo(admin, id)
  const depois = await buscarDemandasParaAFabrica(`Bearer ${token}`, cursor, new Date())
  expect((depois.corpo as { demandas: unknown[] }).demandas).toEqual([])
})

test('desfazer traz a ressalva de volta', async () => {
  await conferirRessalvaPeloPaulo(admin, id)
  expect((await obterPaginaDaDemanda(admin, id, new Date()))!.desfazer.ressalva).toBe(true)
  await reabrirRessalvaPeloPaulo(admin, id)
  expect((await linhaNoAr()).estado.texto).toBe('No ar com ressalva')
  await expect(reabrirRessalvaPeloPaulo(admin, id)).rejects.toThrow(
    'Esta demanda não tem conferência a desfazer.',
  )
})

test('Resolver preenche a demanda nova com o aviso', async () => {
  const r = await obterResolucao(admin, id)
  const { projetoId } = await db.demanda.findUniqueOrThrow({ where: { id } })
  expect(r).toEqual({
    demandaId: id,
    projetoId,
    titulo: 'Resolver: Editor de telas',
    descricao:
      'A demanda “Editor de telas” foi publicada com aviso: O servidor não tem as rotas. Entregar o que falta para ela funcionar.',
  })
})

test('a demanda aberta pelo Resolver fica ligada e muda o que se vê na original', async () => {
  const { projetoId, repositorioId } = await db.demanda.findUniqueOrThrow({ where: { id } })
  const { id: filha } = await criarDemanda(admin, {
    projetoId,
    repositorioId,
    titulo: 'Resolver: Editor de telas',
    descricao: null,
    temTela: false,
    anexos: [],
    resolve: id,
  })
  const original = async () => (await obterPaginaDaDemanda(admin, id, new Date()))!.ressalva!
  expect((await original()).resolucao).toMatchObject({ demandaId: filha, situacao: 'resolvendo' })
  expect((await linhaNoAr()).estado.texto).toBe('Ressalva · resolvendo')

  await db.demanda.update({ where: { id: filha }, data: { encerrada: 'no_ar', noArEm: AGORA } })
  expect((await original()).resolucao?.situacao).toBe('pronta')

  await db.demanda.update({ where: { id: filha }, data: { encerrada: 'descartada' } })
  expect((await original()).resolucao).toBeUndefined()
  expect((await linhaNoAr()).estado.texto).toBe('No ar com ressalva')
})

test('pedido repetido e descartado não esconde o primeiro; projeto arquivado volta ao aviso', async () => {
  const { projetoId, repositorioId } = await db.demanda.findUniqueOrThrow({ where: { id } })
  const outro = await db.projeto.create({ data: { nome: 'Beta', nomeNormalizado: 'beta' } })
  const pedir = async () =>
    (
      await criarDemanda(admin, {
        projetoId,
        repositorioId,
        titulo: 'Resolver: Editor de telas',
        descricao: null,
        temTela: false,
        anexos: [],
        resolve: id,
      })
    ).id
  const primeira = await pedir()
  const segunda = await pedir()
  await db.demanda.update({ where: { id: segunda }, data: { encerrada: 'descartada' } })
  const resolucao = async () =>
    (await obterPaginaDaDemanda(admin, id, new Date()))!.ressalva!.resolucao
  expect((await resolucao())?.demandaId).toBe(primeira)

  await db.demanda.update({ where: { id: primeira }, data: { projetoId: outro.id } })
  await db.projeto.update({ where: { id: outro.id }, data: { arquivadoEm: AGORA } })
  expect(await resolucao()).toBeUndefined()
})
