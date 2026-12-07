import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { confirmarCartao } from '@/modules/decidir/confirmacao'
import { chaveDaDemanda } from '@/modules/decidir/model'
import { obterPilha } from '@/modules/decidir/queries'
import { abrirItem, ajustarCartao, responderRapido } from '@/modules/decidir/service'
import type { Espera } from '@/modules/demandas/model'
import { abrirDemanda } from '@/modules/demandas/service'
import { registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import { sincronizarDemandasV2 } from '@/modules/fabrica-operacao/sincronizacao'
import { criarFonteFixtures } from '@/modules/github/fonte-fixtures'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-05T15:00:00.000Z')
const MOTIVO = 'O plano terminou sem nenhuma mudança de código para publicar.'

let admin: Sujeito
let projetoId: string
let repositorioId: string

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-trava-demanda@local.test',
    nome: 'Admin Trava',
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
        githubId: BigInt(9402),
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

/** Demanda v2 com plano aprovado cuja única etapa terminou sem PR: a demanda inteira trava. */
async function semCodigo() {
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
    etapas: [etapa('exportar')],
  })
  await sincronizarDemandasV2(AGORA)
  await db.etapaOperacional.updateMany({
    where: { chave: 'exportar' },
    data: { estado: 'concluida', prUrl: null },
  })
  for (let i = 0; i < 4; i++) await sincronizarDemandasV2(AGORA)
  const d = await db.demanda.findUniqueOrThrow({ where: { id } })
  expect(d.espera).toBe('travada')
  expect(d.esperaMotivo).toBe(MOTIVO)
  return { id, chave: chaveDaDemanda(id, d.espera as Espera, d.esperaDesde!) }
}

async function confirmar(chave: string, campos: unknown) {
  const { conversaId } = await abrirItem(admin, chave, AGORA, { fonte: () => criarFonteFixtures() })
  const { cartaoId } = await ajustarCartao(admin, { conversaId, campos }, AGORA)
  return confirmarCartao(admin, cartaoId, AGORA, { fonte: criarFonteFixtures() })
}

describe('Decidir: a trava da demanda inteira', () => {
  test('o item aparece com a pergunta clara, explicar ou encerrar, sem os fatos da triagem', async () => {
    const { chave } = await semCodigo()
    const pilha = await obterPilha(admin, AGORA)
    const item = pilha.itens.find((i) => i.chave === chave)
    expect(item?.pergunta).toBe(
      'A Fábrica terminou o plano sem mudar código. O pedido já está atendido?',
    )
    expect(item?.trava?.acoes.map((a) => a.rotulo)).toEqual([
      'Explicar de novo',
      'Encerrar a demanda',
    ])
    expect(item?.fatos.map((f) => f.rotulo)).not.toContain('Tamanho')
  })

  test('"Explicar de novo" pede o texto e o vazio é recusado', async () => {
    const { chave } = await semCodigo()
    const { conversaId } = await abrirItem(admin, chave, AGORA, {
      fonte: () => criarFonteFixtures(),
    })
    const r = await responderRapido(
      admin,
      { conversaId, id: randomUUID(), chave: 'explicar' },
      AGORA,
    )
    expect(r).toMatchObject({ faltam: ['texto'] })
    await expect(
      ajustarCartao(admin, { conversaId, campos: { acao: 'explicar', texto: '  ' } }, AGORA),
    ).rejects.toThrow('Escreva o que a Fábrica deve fazer.')
  })

  test('confirmar grava a explicação como mensagem do dono no planejamento', async () => {
    const { id, chave } = await semCodigo()
    const r = await confirmar(chave, { acao: 'explicar', texto: 'Falta a tela de lista.' })
    expect(r.resultado).toBe('confirmado')
    const m = await db.mensagemDoPlanejamento.findFirstOrThrow({
      where: { demandaId: id, autor: 'dono' },
      orderBy: { seq: 'desc' },
    })
    expect(m.texto).toBe('Falta a tela de lista.')
  })
})
