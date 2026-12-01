/** Visão das features: o que está no ar, rodando, esperando o dono ou travado, por plano mestre aprovado. Dados fictícios. */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { aprovarPlanoMestre } from '@/modules/estudio/plano-mestre-service'
import { obterVisaoDasFeatures } from '@/modules/estudio/visao-queries'
import { planoPronto } from './estudio-aprovacao-cenario'
import { min, prepararAmbiente, type Ambiente } from './estudio-plano-mestre-cenario'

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

describe('visão das features', () => {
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
