/** O plano mestre acompanha as filhas depois de aprovado (E14b, Task 24, só os dados). Dados fictícios. */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { liberarDemandasDosPlanos } from '@/modules/estudio/liberacao'
import { obterAndamentoDoPlano } from '@/modules/estudio/plano-mestre-queries'
import { aprovarPlanoMestre } from '@/modules/estudio/plano-mestre-service'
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

beforeEach(async () => {
  a = await prepararAmbiente('admin-andamento-plano@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

describe('andamento do plano mestre (E14b)', () => {
  test('antes de aprovar não há andamento; depois, cada filha com o estado vivo', async () => {
    const p = await planoPronto(a)
    expect(await obterAndamentoDoPlano(a.admin, p.ideiaId)).toBeNull()
    const { demandas } = await aprovarPlanoMestre(
      a.admin,
      p.ideiaId,
      { revisaoId: p.revisaoId, hash: p.hash },
      new Date('2026-12-01T15:10:00.000Z'),
    )
    const [d1] = demandas.map((d) => d.id)
    let r = await obterAndamentoDoPlano(a.admin, p.ideiaId)
    expect(r?.cabecalho).toBe('Plano mestre · aprovado em 01/12')
    expect(r?.filhas.map((f) => [f.ordem, f.andamento.rotulo])).toEqual([
      [1, 'Na Fábrica'],
      [2, 'Depois da 1 no ar'],
      [3, 'Depois da 1 no ar'],
      [4, 'Depois da 2 e da 3 no ar'],
    ])
    expect(r?.filhas[0]?.href).toBe(`/demandas/${d1}`)
    expect(r?.pendencias).toEqual([
      { id: p.pendenciaId, texto: 'WhatsApp ou e-mail?', rotulo: 'bloqueia a demanda 4 do plano' },
    ])

    await db.demanda.update({
      where: { id: d1 },
      data: { noArEm: min(20), encerrada: 'concluida' },
    })
    await liberarDemandasDosPlanos(min(21))
    r = await obterAndamentoDoPlano(a.admin, p.ideiaId)
    expect(r?.filhas.map((f) => f.andamento.tipo)).toEqual([
      'no_ar',
      'na_fabrica',
      'na_fabrica',
      'esperando',
    ])
  })

  test('encerrada sem ar mostra "Espera você" nas seguintes', async () => {
    const p = await planoPronto(a)
    const { demandas } = await aprovarPlanoMestre(
      a.admin,
      p.ideiaId,
      { revisaoId: p.revisaoId, hash: p.hash },
      min(0),
    )
    await db.demanda.update({ where: { id: demandas[0]!.id }, data: { encerrada: 'cancelada' } })
    const r = await obterAndamentoDoPlano(a.admin, p.ideiaId)
    expect(r?.filhas[1]?.andamento).toEqual({
      tipo: 'espera_voce',
      rotulo: 'Espera você: a demanda 1 foi encerrada sem ir ao ar',
    })
  })

  test('leitor sem acesso à ideia recebe null', async () => {
    const p = await planoPronto(a)
    await aprovarPlanoMestre(a.admin, p.ideiaId, { revisaoId: p.revisaoId, hash: p.hash }, min(0))
    const outro = (
      await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
    ).id
    const leitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: outro }] }
    expect(await obterAndamentoDoPlano(leitor, p.ideiaId)).toBeNull()
  })
})
