/** Visão das features: o que está no ar, rodando, esperando o dono ou travado, por plano mestre aprovado. Dados fictícios. */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { aprovarPlanoMestre } from '@/modules/estudio/plano-mestre-service'
import { obterVisaoDasFeatures } from '@/modules/estudio/visao-queries'
import { planoPronto } from './estudio-aprovacao-cenario'
import {
  ideiaEmConversa,
  min,
  prepararAmbiente,
  type Ambiente,
} from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

let a: Ambiente
const AGORA = min(60 * 24 * 3)
const diasAntes = (n: number) => new Date(AGORA.getTime() - n * 86_400_000)

beforeEach(async () => {
  a = await prepararAmbiente('admin-visao-features@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

async function aprovado() {
  const p = await planoPronto(a)
  const { demandas } = await aprovarPlanoMestre(
    a.admin,
    p.ideiaId,
    { revisaoId: p.revisaoId, hash: p.hash },
    min(0),
  )
  return { p, ids: demandas.map((d) => d.id) }
}

/** Ideia com roteiro aprovado: um plano mestre aprovado por etapa, cada um com uma filha rodando. */
async function roteiroComDoisPlanos() {
  const ideiaId = await ideiaEmConversa(a)
  const r = await db.roteiro.create({ data: { ideiaId, estado: 'aprovado' } })
  const etapa = (chave: string, titulo: string) =>
    db.etapaDoRoteiro.create({
      data: {
        roteiroId: r.id,
        chave,
        titulo,
        objetivo: titulo,
        criteriosDeSaida: [],
        foraDoEscopo: [],
        estado: 'em_execucao',
      },
    })
  const plano = async (etapaId: string) => {
    const p = await db.planoMestre.create({
      data: {
        ideiaId,
        etapaId,
        estado: 'aprovado',
        aprovadoEm: min(0),
        projetoId: a.portal,
        titulo: 'Portal do paciente',
      },
    })
    await db.demanda.create({
      data: {
        projetoId: a.portal,
        repositorioId: a.repositorioId,
        titulo: 'Tela da etapa',
        nivel: 'VAI_SOZINHO',
        temTela: false,
        origem: 'FLOW',
        etapas: [],
        etapaAtual: 'desenvolvimento',
        planoMestreId: p.id,
        ordemNoPlano: 1,
        liberadaEm: min(5),
        criteriosDoPlano: ['A tela funciona.'],
      },
    })
    return p.id
  }
  const base = await plano((await etapa('e1', 'Base')).id)
  const painel = await plano((await etapa('e2', 'Painel')).id)
  return { ideiaId, base, painel }
}

describe('visão das features', () => {
  test('ideia com roteiro: cada plano mestre aprovado é uma linha, com o id do plano e a etapa', async () => {
    const { ideiaId, base, painel } = await roteiroComDoisPlanos()
    const v = await obterVisaoDasFeatures(a.admin, AGORA)
    expect(v.features).toHaveLength(2)
    const linhas = v.features.map(({ feature: f }) => [f.planoId, f.ideiaId, f.etapa])
    expect(linhas).toEqual([
      [base, ideiaId, 'Base'],
      [painel, ideiaId, 'Painel'],
    ])
    expect(new Set(v.features.map(({ feature: f }) => f.planoId)).size).toBe(2)
    expect(v.contadores.emAndamento).toBe(2)
  })

  test('plano da ideia sem roteiro não tem etapa', async () => {
    const { p } = await aprovado()
    const v = await obterVisaoDasFeatures(a.admin, AGORA)
    const plano = await db.planoMestre.findFirstOrThrow({ where: { ideiaId: p.ideiaId } })
    expect(v.features.map(({ feature: f }) => [f.planoId, f.etapa])).toEqual([[plano.id, null]])
  })

  test('uma feature com filha no ar e filha travada pede atenção, com o motivo', async () => {
    const { ids } = await aprovado()
    await db.demanda.update({ where: { id: ids[0]! }, data: { noArEm: min(10) } })
    await db.demanda.update({
      where: { id: ids[1]! },
      data: {
        liberadaEm: min(11),
        espera: 'teste_falhou',
        esperaMotivo: 'Teste do filtro falha',
        esperaDesde: min(12),
        falhasDoTeste: 3,
      },
    })
    const v = await obterVisaoDasFeatures(a.admin, AGORA)
    expect(v.features).toHaveLength(1)
    const { grupo, feature: f } = v.features[0]!
    expect(grupo).toBe('atencao')
    expect([f.situacao, f.noAr, f.total]).toEqual(['travada', 1, 4])
    expect(f.motivo?.texto).toBe('d2: Teste do filtro falha · 3 falhas no teste')
    expect(f.filhas[1]?.href).toBe(`/demandas/${ids[1]}`)
    expect(v.contadores).toMatchObject({ travadas: 1, noArRecente: 1 })
  })

  test('plano que ainda não foi aprovado não aparece', async () => {
    await planoPronto(a)
    const v = await obterVisaoDasFeatures(a.admin, AGORA)
    expect(v.features).toEqual([])
  })

  test('plano aprovado cujas filhas sumiram não aparece nem quebra', async () => {
    const { ids } = await aprovado()
    await db.demanda.deleteMany({ where: { id: { in: ids } } })
    const v = await obterVisaoDasFeatures(a.admin, AGORA)
    expect(v.features).toEqual([])
    expect(v.contadores).toEqual({ travadas: 0, esperandoVoce: 0, emAndamento: 0, noArRecente: 0 })
  })

  test('tudo no ar há 6 dias aparece; há 8 dias sai', async () => {
    const { ids } = await aprovado()
    await db.demanda.updateMany({ where: { id: { in: ids } }, data: { noArEm: diasAntes(6) } })
    expect((await obterVisaoDasFeatures(a.admin, AGORA)).features).toHaveLength(1)
    await db.demanda.updateMany({ where: { id: { in: ids } }, data: { noArEm: diasAntes(8) } })
    expect((await obterVisaoDasFeatures(a.admin, AGORA)).features).toEqual([])
  })

  test('os contadores só somam o que a lista mostra', async () => {
    const { ids } = await aprovado()
    await db.demanda.updateMany({ where: { id: { in: ids } }, data: { noArEm: diasAntes(8) } })
    const v = await obterVisaoDasFeatures(a.admin, AGORA)
    expect(v.features).toEqual([])
    expect(v.contadores.noArRecente).toBe(0)
  })

  test('leitor de outro cliente não vê a feature nem soma nos contadores', async () => {
    const { ids } = await aprovado()
    await db.demanda.update({ where: { id: ids[0]! }, data: { espera: 'travada' } })
    const outro = (
      await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
    ).id
    const leitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: outro }] }
    const v = await obterVisaoDasFeatures(leitor, AGORA)
    expect(v.features).toEqual([])
    expect(v.contadores.travadas).toBe(0)
  })

  test('quem não pode ler o desenvolvimento não lê a visão', async () => {
    await expect(obterVisaoDasFeatures({ usuarioId: 'y', papeis: [] }, AGORA)).rejects.toThrow()
  })
})
