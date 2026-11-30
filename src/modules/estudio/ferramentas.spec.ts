import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { FERRAMENTAS_DO_PARCEIRO, ferramentasLiberadas, modosDasFerramentas } from './ferramentas'
import type { EscopoDaIdeia } from './model'

interface FerramentaDoManifesto {
  nome: string
  perfis: string[]
}

const manifesto = JSON.parse(
  readFileSync(join(process.cwd(), 'fabrica/toolkit/manifesto.json'), 'utf8'),
) as { perfis: Record<string, string>; ferramentas: FerramentaDoManifesto[] }

const ESCOPO: EscopoDaIdeia = { conversa: true, clientes: [], projetos: [], padroes: false }

describe('catálogo de ferramentas do parceiro', () => {
  test('cada ferramenta do perfil parceiro no manifesto existe no catálogo e vice-versa', () => {
    expect(manifesto.perfis).toHaveProperty('parceiro')
    const doFlow = manifesto.ferramentas
      .filter((f) => f.perfis.includes('parceiro') && !['claude', 'git'].includes(f.nome))
      .map((f) => f.nome.replaceAll('-', '_'))
      .sort()
    expect(doFlow).toEqual(FERRAMENTAS_DO_PARCEIRO.map((f) => f.nome).sort())
  })

  test('o parceiro usa o claude e o git do worker', () => {
    for (const nome of ['claude', 'git']) {
      expect(manifesto.ferramentas.find((f) => f.nome === nome)?.perfis).toContain('parceiro')
    }
  })

  test('só conhecimento e demandas parecidas aparecem na configuração, automáticas', () => {
    expect(
      FERRAMENTAS_DO_PARCEIRO.filter((f) => f.naConfiguracao).map((f) => [f.nome, f.modoPadrao]),
    ).toEqual([
      ['conhecimento', 'auto'],
      ['demandas_parecidas', 'auto'],
    ])
  })
})

describe('ferramentasLiberadas', () => {
  test('liberadas: auto entra, manual só se pedida, nao nunca', () => {
    const ideia = {
      ferramentas: {
        conhecimento: 'auto',
        demandas_parecidas: 'manual',
        ler_projeto: 'nao',
      } as const,
      escopo: { ...ESCOPO, projetos: ['p-1'] },
    }
    expect(ferramentasLiberadas(ideia, [])).toEqual(['conhecimento'])
    expect(ferramentasLiberadas(ideia, ['demandas_parecidas'])).toEqual([
      'conhecimento',
      'demandas_parecidas',
    ])
    expect(ferramentasLiberadas(ideia, ['ler_projeto'])).toEqual(['conhecimento'])
  })

  test('ler_projeto só com projeto no escopo', () => {
    const ferramentas = {
      conhecimento: 'nao',
      demandas_parecidas: 'nao',
      ler_projeto: 'auto',
    } as const
    expect(ferramentasLiberadas({ ferramentas, escopo: ESCOPO }, ['ler_projeto'])).toEqual([])
    expect(
      ferramentasLiberadas({ ferramentas, escopo: { ...ESCOPO, projetos: ['p-1'] } }, []),
    ).toEqual(['ler_projeto'])
  })
})

describe('modosDasFerramentas', () => {
  test('completa com o padrão e ignora valor estranho', () => {
    expect(modosDasFerramentas({ conhecimento: 'manual', demandas_parecidas: 'talvez' })).toEqual({
      conhecimento: 'manual',
      demandas_parecidas: 'auto',
      ler_projeto: 'auto',
    })
    expect(modosDasFerramentas(null)).toEqual({
      conhecimento: 'auto',
      demandas_parecidas: 'auto',
      ler_projeto: 'auto',
    })
  })
})
