/** Acompanhamento da demanda no Estúdio: permissão, demanda inexistente, etapa, verificação e evidências. Dados fictícios. */
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { obterAcompanhamento } from '@/modules/estudio/acompanhamento-queries'
import { aprovarRevisao } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'
import { criarDemandaV2, levarAteODono } from './cenario-de-planejamento'

const AGORA = new Date('2026-12-01T15:00:00.000Z')

let admin: Sujeito
let demandaId: string
let repositorioId: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-acompanhamento@local.test',
    nome: 'Admin Acompanhamento',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9201),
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
  demandaId = await criarDemandaV2(projeto.id, repositorioId)
})

afterAll(async () => {
  await db.$disconnect()
})

describe('obterAcompanhamento', () => {
  test('exige desenvolvimento.ler', async () => {
    const semAcesso: Sujeito = { usuarioId: 'x', papeis: [] }
    await expect(obterAcompanhamento(semAcesso, demandaId)).rejects.toThrow()
  })

  test('demanda inexistente devolve null', async () => {
    expect(await obterAcompanhamento(admin, '00000000-0000-4000-8000-000000000000')).toBeNull()
  })

  test('com pergunta aberta: espera o dono e ainda não há etapa', async () => {
    await levarAteODono(admin, repositorioId, 'pergunta')
    const r = await obterAcompanhamento(admin, demandaId)
    expect(r?.etapaAtual).toBeNull()
    expect(r?.verificacao).toBeNull()
    expect(r?.evidencias).toEqual([])
    expect(r?.espera.itens.map((i) => i.tipo)).toEqual(['pergunta'])
  })

  test('plano aprovado: etapa atual, última verificação e evidências com o resultado', async () => {
    await levarAteODono(admin, repositorioId, 'aprovar')
    const rev = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    await aprovarRevisao(admin, { revisaoId: rev.id, hash: rev.hash }, AGORA)
    const etapa = await db.etapaOperacional.findFirstOrThrow({
      where: { revisaoId: rev.id, chave: 'custos' },
    })
    await db.etapaOperacional.update({
      where: { id: etapa.id },
      data: { estado: 'aguardando_gates', prUrl: 'https://github.com/exemplo/flow/pull/7' },
    })
    await db.execucaoOperacional.create({
      data: {
        etapaId: etapa.id,
        tentativa: 1,
        papel: 'engenheiro',
        finalidade: 'verificar',
        sha: 'a'.repeat(40),
        resultado: { tipo: 'verificacao', codigo: 1, saida: 'falhou no teste X' },
        iniciadaEm: AGORA,
        encerradaEm: AGORA,
      },
    })
    await db.evidenciaDaEtapa.createMany({
      data: [
        {
          etapaId: etapa.id,
          tipo: 'verificacao',
          sha: 'a'.repeat(40),
          dados: { codigo: 0 },
          criadaEm: new Date(AGORA.getTime() + 1000),
        },
        {
          etapaId: etapa.id,
          tipo: 'revisao',
          sha: 'a'.repeat(40),
          dados: { resultado: 'aprovado' },
          criadaEm: new Date(AGORA.getTime() + 2000),
        },
        {
          etapaId: etapa.id,
          tipo: 'revisao',
          sha: 'b'.repeat(40),
          dados: { resultado: 'correcoes' },
          criadaEm: new Date(AGORA.getTime() + 3000),
        },
      ],
    })
    const r = await obterAcompanhamento(admin, demandaId)
    expect(r?.etapaAtual).toMatchObject({
      chave: 'custos',
      estado: 'aguardando_gates',
      prUrl: 'https://github.com/exemplo/flow/pull/7',
    })
    expect(r?.verificacao).toMatchObject({
      etapa: 'custos',
      situacao: 'falhou',
      codigo: 1,
      saida: 'falhou no teste X',
    })
    expect(r?.evidencias.map((e) => [e.tipo, e.situacao])).toEqual([
      ['revisao', 'falhou'],
      ['revisao', 'ok'],
      ['verificacao', 'ok'],
    ])
  })
})
