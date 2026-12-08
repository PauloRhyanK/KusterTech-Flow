import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { confirmarCartao } from '@/modules/decidir/confirmacao'
import { chaveDaDemanda } from '@/modules/decidir/model'
import { obterPilha } from '@/modules/decidir/queries'
import { abrirItem, ajustarCartao, deixarParaAmanha } from '@/modules/decidir/service'
import type { Espera } from '@/modules/demandas/model'
import { abrirDemanda } from '@/modules/demandas/service'
import {
  aprovarRevisao,
  proporRevisao,
  registrarPlanoAprovado,
} from '@/modules/fabrica-operacao/service'
import { sincronizarDemandasV2 } from '@/modules/fabrica-operacao/sincronizacao'
import { criarFonteFixtures } from '@/modules/github/fonte-fixtures'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-05T15:00:00.000Z')
const MOTIVO = 'parte que não sai: 8 execuções em 6.2 h depois de refazer o plano'

let admin: Sujeito
let projetoId: string
let repositorioId: string

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-parte@local.test',
    nome: 'Admin Parte',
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
        nomeCompleto: 'exemplo/flow',
        urlHtml: 'https://github.com/exemplo/flow',
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

const etapa = (chave: string) => ({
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

/** Demanda v2 com plano aprovado; a etapa `exportar` travou no segundo estouro do orçamento. */
async function parteQueNaoSai(chaves: string[] = ['exportar'], motivo = MOTIVO) {
  const { id } = await db.$transaction((tx) =>
    abrirDemanda(
      tx,
      {
        projetoId,
        repositorioId,
        titulo: 'Exportar pessoas sem responsável',
        descricao: null,
        tipo: 'ajuste',
        nivel: 'vai_sozinho',
        temTela: false,
        origem: 'flow',
        usuarioId: admin.usuarioId,
      },
      AGORA,
    ),
  )
  await registrarPlanoAprovado(admin, {
    demandaId: id,
    conteudo: { objetivo: 'x', triagem: { risco: 'baixo', mexeEm: 'exportação' } },
    etapas: chaves.map(etapa),
  })
  await sincronizarDemandasV2(AGORA)
  const alvo = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'exportar' } })
  await db.etapaOperacional.update({
    where: { id: alvo.id },
    data: { estado: 'bloqueada', motivo, replanejadaPorOrcamento: true },
  })
  await sincronizarDemandasV2(AGORA)
  const d = await db.demanda.findUniqueOrThrow({ where: { id } })
  expect(d.espera).toBe('travada')
  return { id, etapaId: alvo.id, chave: chaveDaDemanda(id, d.espera as Espera, d.esperaDesde!) }
}

async function confirmar(chave: string, campos: unknown) {
  const { conversaId } = await abrirItem(admin, chave, AGORA, { fonte: () => criarFonteFixtures() })
  const { cartaoId } = await ajustarCartao(admin, { conversaId, campos }, AGORA)
  return confirmarCartao(admin, cartaoId, AGORA, { fonte: criarFonteFixtures() })
}

describe('Decidir: "Esta parte não sai" (F3)', () => {
  test('o item aparece com a pergunta e os três botões', async () => {
    const { chave } = await parteQueNaoSai()
    const pilha = await obterPilha(admin, AGORA)
    const item = pilha.itens.find((i) => i.chave === chave)
    expect(item?.trava?.pergunta).toBe('Esta parte não sai. Como seguimos?')
    expect(item?.trava?.acoes.map((a) => a.rotulo)).toEqual(['Dividir mais', 'Adiar', 'Descartar'])
  })

  test('dividir grava a mensagem do dono no planejamento, com o texto dele', async () => {
    const { id, chave } = await parteQueNaoSai()
    const r = await confirmar(chave, { acao: 'dividir', resposta: 'primeiro a lista na tela' })
    expect(r.resultado).toBe('confirmado')
    const m = await db.mensagemDoPlanejamento.findFirstOrThrow({
      where: { demandaId: id, autor: 'dono' },
      orderBy: { seq: 'desc' },
    })
    expect(m.texto).toBe(
      'Divida a parte "exportar" em partes menores, cada uma com o seu PR.\n\nprimeiro a lista na tela',
    )
  })

  test('a versão nova aprovada cancela a parte que não sai', async () => {
    const { id, etapaId } = await parteQueNaoSai()
    const r = await proporRevisao({
      demandaId: id,
      conteudo: { o: 2 },
      etapas: [etapa('exportar-tela'), etapa('exportar-arquivo')],
      origem: 'dono',
    })
    await aprovarRevisao(admin, { revisaoId: r.revisaoId, hash: r.hash, semCritica: true })
    expect(await db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })).toMatchObject({
      estado: 'cancelada',
      motivo: 'refeita pela versão 2 do plano',
    })
  })

  test('descartar cancela a parte, tira o PR da fila e encerra a demanda de uma etapa só', async () => {
    const { id, etapaId, chave } = await parteQueNaoSai()
    await db.itemDaFila.create({
      data: {
        repositorioId,
        prNumero: 7,
        prUrl: 'https://github.com/exemplo/flow/pull/7',
        etapaId,
        headSha: 'a'.repeat(40),
      },
    })
    const r = await confirmar(chave, { acao: 'descartar' })
    expect(r.resultado).toBe('confirmado')
    expect(await db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })).toMatchObject({
      estado: 'cancelada',
      motivo: 'descartada pelo dono',
    })
    expect((await db.itemDaFila.findFirstOrThrow({ where: { etapaId } })).estado).toBe('cancelado')
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.encerrada).toBe('descartada')
  })

  test('descartar numa demanda com outra etapa em curso não encerra a demanda', async () => {
    const { id, etapaId, chave } = await parteQueNaoSai(['exportar', 'tela'])
    const r = await confirmar(chave, { acao: 'descartar' })
    expect(r.resultado).toBe('confirmado')
    expect((await db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })).estado).toBe(
      'cancelada',
    )
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).encerrada).toBeNull()
  })

  test('descartar de novo é recusado: a parte já não está travada', async () => {
    const { etapaId, chave } = await parteQueNaoSai(['exportar', 'tela'])
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { estado: 'pendente', motivo: null },
    })
    // o item ainda está na pilha (a demanda não foi sincronizada), mas a etapa mudou
    const r = await confirmar(chave, { acao: 'descartar' })
    expect(r).toMatchObject({ resultado: 'recusado', erro: 'Esta parte não está mais travada.' })
  })

  test('adiar some do Decidir até amanhã', async () => {
    const { chave } = await parteQueNaoSai()
    await deixarParaAmanha(admin, chave, AGORA)
    const hoje = await obterPilha(admin, AGORA)
    expect(hoje.itens.some((i) => i.chave === chave)).toBe(false)
    const amanha = await obterPilha(admin, new Date(AGORA.getTime() + 24 * 3600_000))
    expect(amanha.itens.some((i) => i.chave === chave)).toBe(true)
  })
})

describe('Decidir só com negócio (F3)', () => {
  test.each([
    ['ambiente', 'a máquina falhou 10 vezes seguidas: prazo de 60 s estourado'],
    ['configuração', 'verificador: config de contêiner inválida: imagem vazia'],
    [
      'orçamento (a Fábrica refaz)',
      'orçamento estourado: 8 execuções em 6.2 h; a Fábrica vai refazer o plano desta parte',
    ],
  ])('%s não vira item', async (_, motivo) => {
    const { chave } = await parteQueNaoSai(['exportar'], motivo)
    const pilha = await obterPilha(admin, AGORA)
    expect(pilha.itens.some((i) => i.chave === chave)).toBe(false)
  })

  test('máquina travada numa etapa não esconde a decisão de negócio da outra (revisão da F3)', async () => {
    const { id } = await parteQueNaoSai(
      ['exportar', 'listar'],
      'a máquina falhou 10 vezes seguidas: prazo de 60 s estourado',
    )
    const listar = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'listar' } })
    await db.etapaOperacional.update({
      where: { id: listar.id },
      data: { estado: 'bloqueada', motivo: 'toca arquivos protegidos: .env' },
    })
    await sincronizarDemandasV2(AGORA)
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    const pilha = await obterPilha(admin, AGORA)
    expect(
      pilha.itens.some((i) => i.chave === chaveDaDemanda(id, d.espera as Espera, d.esperaDesde!)),
    ).toBe(true)
  })

  test('arquivo protegido (humano) continua no Decidir', async () => {
    const { chave } = await parteQueNaoSai(['exportar'], 'toca arquivos protegidos: .env')
    const pilha = await obterPilha(admin, AGORA)
    expect(pilha.itens.some((i) => i.chave === chave)).toBe(true)
  })
})
