import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  FERRAMENTAS_DO_BOTAO,
  FERRAMENTAS_DO_PARCEIRO,
  lerFerramentasDoCli,
  MAX_MS_DA_FERRAMENTA,
  msDaFerramenta,
  NAVEGADOR_DO_CLI,
  ferramentasLiberadas,
  modoAceito,
  modosDasFerramentas,
} from './ferramentas'
import type { EscopoDaIdeia } from './model'

interface FerramentaDoManifesto {
  nome: string
  perfis: string[]
  modoPadrao?: string
  permissoes?: string
}

const DO_WORKER = ['claude', 'git', 'archify']

const manifesto = JSON.parse(
  readFileSync(join(process.cwd(), 'fabrica/toolkit/manifesto.json'), 'utf8'),
) as { perfis: Record<string, string>; ferramentas: FerramentaDoManifesto[] }

const ESCOPO: EscopoDaIdeia = { conversa: true, clientes: [], projetos: [], padroes: false }

describe('catálogo de ferramentas do parceiro', () => {
  test('cada ferramenta do catálogo tem a linha no manifesto, com os mesmos perfis, e vice-versa', () => {
    expect(manifesto.perfis).toHaveProperty('parceiro')
    expect(manifesto.perfis).toHaveProperty('especialista')
    const doFlow = manifesto.ferramentas
      .filter(
        (f) =>
          (f.perfis.includes('parceiro') || f.perfis.includes('especialista')) &&
          !DO_WORKER.includes(f.nome),
      )
      .map((f) => [f.nome.replaceAll('-', '_'), [...f.perfis].sort()])
      .sort()
    expect(doFlow).toEqual(
      [...FERRAMENTAS_DO_PARCEIRO, ...FERRAMENTAS_DO_BOTAO]
        .map((f) => [f.nome, [...f.perfis].sort()])
        .sort(),
    )
  })

  test('pesquisa e navegador estão no manifesto como do botão Liberar, manuais', () => {
    for (const nome of ['pesquisa-web', 'navegador']) {
      const f = manifesto.ferramentas.find((x) => x.nome === nome)
      expect(f).toMatchObject({ perfis: ['parceiro', 'especialista'], modoPadrao: 'manual' })
      expect(f?.permissoes).toContain('Liberar pesquisa e navegador')
    }
    expect(FERRAMENTAS_DO_BOTAO.map((f) => f.rotulo)).toEqual(['Pesquisar na web', 'Abrir site'])
  })

  test('a auditoria de segurança é do especialista, manual, e lê só a cópia do projeto', () => {
    const f = manifesto.ferramentas.find((x) => x.nome === 'auditoria-seguranca') as
      (FerramentaDoManifesto & { origem: string; custo: string; opcional: boolean }) | undefined
    expect(f).toMatchObject({
      perfis: ['especialista'],
      modoPadrao: 'manual',
      custo: 'minutos',
      opcional: true,
      origem: 'skill security-audit na conta do agente',
    })
    expect(FERRAMENTAS_DO_PARCEIRO.find((x) => x.nome === 'auditoria_seguranca')).toMatchObject({
      rotulo: 'Auditoria de segurança',
      ajuda: 'Revisão do código do projeto',
      modoPadrao: 'manual',
      naConfiguracao: true,
      perfis: ['especialista'],
    })
  })

  test('o parceiro e o especialista usam o claude e o git do worker', () => {
    for (const nome of ['claude', 'git']) {
      expect(manifesto.ferramentas.find((f) => f.nome === nome)?.perfis).toEqual(
        expect.arrayContaining(['parceiro', 'especialista']),
      )
    }
  })

  test('conhecimento, demandas parecidas e diagramas aparecem na configuração, automáticas', () => {
    expect(
      FERRAMENTAS_DO_PARCEIRO.filter((f) => f.naConfiguracao).map((f) => [f.nome, f.modoPadrao]),
    ).toEqual([
      ['conhecimento', 'auto'],
      ['demandas_parecidas', 'auto'],
      ['diagramas_e_telas', 'auto'],
      ['auditoria_seguranca', 'manual'],
    ])
    expect(FERRAMENTAS_DO_PARCEIRO.find((f) => f.nome === 'diagramas_e_telas')).toMatchObject({
      rotulo: 'Diagramas e Canvas',
      ajuda: 'Archify, telas e protótipos',
    })
  })

  test('o Archify é do parceiro e a ferramenta de desenhos vem da pasta saida/', () => {
    const archify = manifesto.ferramentas.find((f) => f.nome === 'archify')
    expect(archify?.perfis).toContain('parceiro')
    const desenhos = manifesto.ferramentas.find((f) => f.nome === 'diagramas-e-telas') as
      (FerramentaDoManifesto & { origem: string; custo: string; permissoes: string }) | undefined
    expect(desenhos).toMatchObject({
      perfis: ['parceiro'],
      origem: 'worker: pasta saida/ do agente',
      custo: 'minutos',
      permissoes: 'o agente escreve só HTML em saida/; o worker lê com limite',
    })
  })
})

describe('ferramentasLiberadas', () => {
  test('liberadas: auto entra, manual só se pedida, nao nunca', () => {
    const ideia = {
      ferramentas: {
        conhecimento: 'auto',
        demandas_parecidas: 'manual',
        ler_projeto: 'nao',
        ler_material: 'nao',
        diagramas_e_telas: 'manual',
        auditoria_seguranca: 'manual',
      } as const,
      escopo: { ...ESCOPO, projetos: ['p-1'] },
    }
    expect(ferramentasLiberadas(ideia, [])).toEqual(['conhecimento'])
    expect(ferramentasLiberadas(ideia, ['demandas_parecidas'])).toEqual([
      'conhecimento',
      'demandas_parecidas',
    ])
    expect(ferramentasLiberadas(ideia, ['ler_projeto'])).toEqual(['conhecimento'])
    expect(ferramentasLiberadas(ideia, ['diagramas_e_telas'])).toEqual([
      'conhecimento',
      'diagramas_e_telas',
    ])
  })

  test('a auditoria nunca é ferramenta do parceiro, mesmo pedida', () => {
    const ideia = {
      ferramentas: {
        conhecimento: 'nao',
        demandas_parecidas: 'nao',
        ler_projeto: 'nao',
        ler_material: 'nao',
        diagramas_e_telas: 'nao',
        auditoria_seguranca: 'manual',
      } as const,
      escopo: { ...ESCOPO, projetos: ['p-1'] },
    }
    expect(ferramentasLiberadas(ideia, ['auditoria_seguranca'])).toEqual([])
  })

  test('ler_projeto só com projeto no escopo', () => {
    const ferramentas = {
      conhecimento: 'nao',
      demandas_parecidas: 'nao',
      ler_projeto: 'auto',
      ler_material: 'nao',
      diagramas_e_telas: 'nao',
      auditoria_seguranca: 'nao',
    } as const
    expect(ferramentasLiberadas({ ferramentas, escopo: ESCOPO }, ['ler_projeto'])).toEqual([])
    expect(
      ferramentasLiberadas({ ferramentas, escopo: { ...ESCOPO, projetos: ['p-1'] } }, []),
    ).toEqual(['ler_projeto'])
  })
})

describe('ler_material', () => {
  const ferramentas = {
    conhecimento: 'nao',
    demandas_parecidas: 'nao',
    ler_projeto: 'nao',
    ler_material: 'auto',
    diagramas_e_telas: 'nao',
    auditoria_seguranca: 'nao',
  } as const

  test('ler_material só aparece em ferramentasDoTurno quando a ideia tem pacote ativo', () => {
    expect(ferramentasLiberadas({ ferramentas, escopo: ESCOPO }, [])).toEqual([])
    expect(ferramentasLiberadas({ ferramentas, escopo: ESCOPO, temPacote: false }, [])).toEqual([])
    expect(ferramentasLiberadas({ ferramentas, escopo: ESCOPO, temPacote: true }, [])).toEqual([
      'ler_material',
    ])
  })

  test('com o modo "nao" o dono desliga mesmo com pacote', () => {
    const i = { ferramentas: { ...ferramentas, ler_material: 'nao' as const }, escopo: ESCOPO }
    expect(ferramentasLiberadas({ ...i, temPacote: true }, [])).toEqual([])
  })

  test('é do parceiro e do especialista, fora da tela Como vamos trabalhar', () => {
    const f = FERRAMENTAS_DO_PARCEIRO.find((x) => x.nome === 'ler_material')
    expect(f).toMatchObject({ modoPadrao: 'auto', naConfiguracao: false })
    expect([...f!.perfis].sort()).toEqual(['especialista', 'parceiro'])
  })
})

describe('modosDasFerramentas', () => {
  test('completa com o padrão e ignora valor estranho', () => {
    expect(modosDasFerramentas({ conhecimento: 'manual', demandas_parecidas: 'talvez' })).toEqual({
      conhecimento: 'manual',
      demandas_parecidas: 'auto',
      ler_projeto: 'auto',
      ler_material: 'auto',
      diagramas_e_telas: 'auto',
      auditoria_seguranca: 'manual',
    })
    expect(modosDasFerramentas(null)).toEqual({
      conhecimento: 'auto',
      demandas_parecidas: 'auto',
      ler_projeto: 'auto',
      ler_material: 'auto',
      diagramas_e_telas: 'auto',
      auditoria_seguranca: 'manual',
    })
  })

  test('auditoria nunca fica auto', () => {
    expect(modosDasFerramentas({ auditoria_seguranca: 'auto' }).auditoria_seguranca).toBe('manual')
    expect(modosDasFerramentas({ auditoria_seguranca: 'nao' }).auditoria_seguranca).toBe('nao')
    expect(modoAceito('auditoria_seguranca', 'auto')).toBe(false)
    expect(modoAceito('auditoria_seguranca', 'manual')).toBe(true)
    expect(modoAceito('conhecimento', 'auto')).toBe(true)
    expect(FERRAMENTAS_DO_PARCEIRO.find((f) => f.nome === 'auditoria_seguranca')?.modos).toEqual([
      'manual',
      'nao',
    ])
  })
})

describe('medida das ferramentas (E21)', () => {
  test('ferramentasDoCli com nome desconhecido é descartado; contagem limitada a 50', () => {
    expect(
      lerFerramentasDoCli({
        WebSearch: 2,
        WebFetch: 999,
        Bash: 3,
        mcp__playwright__browser_navigate: 1,
        mcp__playwright__browser_evaluate: 1,
        'mcp__x y__browser_click': 1,
        Read: 1,
      }),
    ).toEqual({ WebSearch: 2, WebFetch: 50, mcp__playwright__browser_navigate: 1 })
  })

  test('contagem negativa, zero, fracionária ou que não é número é descartada', () => {
    expect(lerFerramentasDoCli({ WebSearch: -1, WebFetch: 0, mcp__p__browser_click: 1.5 })).toEqual(
      {},
    )
    expect(lerFerramentasDoCli({ WebSearch: '2' })).toEqual({})
    expect(lerFerramentasDoCli(null)).toEqual({})
    expect(lerFerramentasDoCli([1])).toEqual({})
  })

  test('no máximo 20 nomes', () => {
    const muitos = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`mcp__s${i}__browser_click`, 1]),
    )
    expect(Object.keys(lerFerramentasDoCli(muitos))).toHaveLength(20)
  })

  test('ms: negativo, NaN ou texto vira sem medida; acima do teto é cortado', () => {
    expect(msDaFerramenta(12.4)).toBe(12)
    expect(msDaFerramenta(0)).toBe(0)
    expect(msDaFerramenta(-5)).toBeNull()
    expect(msDaFerramenta(Number.NaN)).toBeNull()
    expect(msDaFerramenta('10')).toBeNull()
    expect(msDaFerramenta(undefined)).toBeNull()
    expect(msDaFerramenta(1e12)).toBe(MAX_MS_DA_FERRAMENTA)
  })

  test('o navegador aceito é o mesmo que o worker libera (NAVEGADOR_PERMITIDO)', () => {
    const py = readFileSync(join(process.cwd(), 'fabrica/worker/estudio.py'), 'utf8')
    const bloco = /NAVEGADOR_PERMITIDO = \(([^)]*)\)/.exec(py)![1]!
    const nomes = [...bloco.matchAll(/"([a-z_]+)"/g)].map((m) => m[1])
    expect([...NAVEGADOR_DO_CLI].sort()).toEqual(nomes.sort())
  })
})
