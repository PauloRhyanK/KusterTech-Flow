/** Acompanhamento da demanda no Estúdio: permissão, demanda inexistente, etapa, verificação (só da versão aprovada mais recente do plano) e evidências. Dados fictícios. */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { obterAcompanhamento } from '@/modules/estudio/acompanhamento-queries'
import { obterAndamentoDoPlano, obterPlanoMestre } from '@/modules/estudio/plano-mestre-queries'
import { aprovarPlanoMestre } from '@/modules/estudio/plano-mestre-service'
import { aprovarRevisao } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'
import { criarDemandaV2, levarAteODono } from './cenario-de-planejamento'
import { planoPronto } from './estudio-aprovacao-cenario'
import { prepararAmbiente } from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-12-01T15:00:00.000Z')
const depois = (s: number) => new Date(AGORA.getTime() + s * 1000)

let admin: Sujeito
let demandaId: string
let repositorioId: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-acompanhar@local.test',
    nome: 'Admin Acompanhar',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9202),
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

async function verificar(etapaId: string, codigo: number, em: Date) {
  await db.execucaoOperacional.create({
    data: {
      etapaId,
      tentativa: 1,
      papel: 'engenheiro',
      finalidade: 'verificar',
      sha: 'c'.repeat(40),
      resultado: { tipo: 'verificacao', codigo, saida: `saida ${codigo}` },
      iniciadaEm: em,
      encerradaEm: em,
    },
  })
}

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

describe('obterAcompanhamento com mais de uma versão aprovada do plano', () => {
  test('ignora a verificação de etapas de uma versão antiga do plano', async () => {
    await levarAteODono(admin, repositorioId, 'aprovar')
    const antiga = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    await aprovarRevisao(admin, { revisaoId: antiga.id, hash: antiga.hash }, AGORA)
    const etapaAntiga = await db.etapaOperacional.findFirstOrThrow({
      where: { revisaoId: antiga.id, chave: 'custos' },
    })

    const nova = await db.revisaoDoPlano.create({
      data: {
        planoId: antiga.planoId,
        numero: antiga.numero + 1,
        conteudo: antiga.conteudo as never,
        hash: 'f'.repeat(64),
        estado: 'aprovada',
        aprovadaEm: depois(1),
      },
    })
    const etapaNova = await db.etapaOperacional.create({
      data: {
        revisaoId: nova.id,
        chave: 'nova',
        tipo: 'implementacao',
        papel: 'engenheiro',
        repositorioId,
        arquivos: [],
        dependeDe: [],
        estado: 'aguardando_gates',
      },
    })

    // só a versão antiga tem verificação: nada a mostrar
    await verificar(etapaAntiga.id, 1, depois(10))
    let r = await obterAcompanhamento(admin, demandaId)
    expect(r?.etapas.map((e) => e.chave)).toEqual(['nova'])
    expect(r?.verificacao).toBeNull()

    // a verificação da versão atual aparece, mesmo sendo anterior à da versão antiga
    await verificar(etapaNova.id, 0, depois(5))
    r = await obterAcompanhamento(admin, demandaId)
    expect(r?.verificacao).toMatchObject({ etapa: 'nova', situacao: 'ok', codigo: 0 })
  })
})

describe('link para o acompanhamento no plano mestre aprovado', () => {
  test('cada filha leva a /estudio/demandas/<id>, no andamento e na tela do plano', async () => {
    const a = await prepararAmbiente('admin-acompanhar-plano@local.test')
    const p = await planoPronto(a)
    const { demandas } = await aprovarPlanoMestre(
      a.admin,
      p.ideiaId,
      { revisaoId: p.revisaoId, hash: p.hash },
      new Date('2026-12-01T15:10:00.000Z'),
    )
    const ids = [...demandas].sort((x, y) => x.ordem - y.ordem).map((d) => d.id)
    const andamento = await obterAndamentoDoPlano(a.admin, p.ideiaId)
    expect(andamento?.filhas.map((f) => f.acompanhar)).toEqual(
      ids.map((id) => `/estudio/demandas/${id}`),
    )
    const tela = await obterPlanoMestre(a.admin, p.ideiaId)
    expect(tela?.demandas.map((d) => d.andamento?.acompanhar)).toEqual(
      ids.map((id) => `/estudio/demandas/${id}`),
    )
  })
})
