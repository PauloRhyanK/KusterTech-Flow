import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { abrirDemanda } from '@/modules/demandas/service'
import type { Origem } from '@/modules/demandas/model'
import { pegarTurno } from '@/modules/fabrica-operacao/planejamento'
import { criarWorker } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date()

let admin: Sujeito
let w1: string
const projetos: Record<'v2' | 'legado', { projetoId: string; repositorioId: string }> = {} as never

async function criarProjeto(motor: 'v2' | 'legado', githubId: number) {
  const projetoId = (
    await db.projeto.create({
      data: { nome: `P ${motor}`, nomeNormalizado: `p ${motor}`, motorPadrao: motor },
    })
  ).id
  const repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(githubId),
        instalacaoId: BigInt(1),
        nomeCompleto: `exemplo/${motor}`,
        urlHtml: `https://github.com/exemplo/${motor}`,
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  return { projetoId, repositorioId }
}

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-triagem@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetos.v2 = await criarProjeto('v2', 9601)
  projetos.legado = await criarProjeto('legado', 9602)
  w1 = (await criarWorker(admin, 'oficina-1')).id
})

afterAll(async () => {
  await db.$disconnect()
})

async function abrir(
  origem: Origem,
  motor: 'v2' | 'legado' = 'v2',
  descricao = 'A tela não abre.',
) {
  const { id } = await db.$transaction((tx) =>
    abrirDemanda(
      tx,
      {
        ...projetos[motor],
        titulo: `Pedido ${origem}`,
        descricao,
        tipo: null,
        nivel: 'vai_sozinho',
        temTela: false,
        origem,
      },
      AGORA,
    ),
  )
  return id
}

const demanda = (id: string) => db.demanda.findUniqueOrThrow({ where: { id } })

describe('triagem na entrada (F4, 4.13)', () => {
  test('pedido de usuário no motor v2 nasce em triagem', async () => {
    const d = await demanda(await abrir('usuario'))
    expect(d).toMatchObject({ motor: 'v2', espera: 'triagem', esperaDesde: AGORA })
  })

  test('GlitchTip, Flow e sessão nascem sem espera', async () => {
    for (const origem of ['glitchtip', 'flow', 'sessao'] as const) {
      expect((await demanda(await abrir(origem))).espera).toBeNull()
    }
  })

  test('pedido de usuário em projeto do motor legado segue o caminho de hoje', async () => {
    const d = await demanda(await abrir('usuario', 'legado'))
    expect(d).toMatchObject({ motor: 'legado', espera: null })
  })

  test('o planejamento não pega a demanda em triagem', async () => {
    await abrir('usuario')
    const t = await pegarTurno(w1, AGORA)
    expect(t?.finalidade).not.toBe('planejar')
    const doDono = await abrir('flow')
    const t2 = await pegarTurno(w1, AGORA)
    expect(t2).toMatchObject({ finalidade: 'planejar' })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t2!.execucaoId } })
    expect(turno.demandaId).toBe(doDono)
  })
})
