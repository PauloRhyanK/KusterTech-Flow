import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  MAX_ARQUIVOS_PEDIDOS_PELA_REVISAO,
  PROTEGIDOS_DA_ETAPA,
  PROTEGIDOS_NO_MERGE,
  arquivosQueARevisaoPede,
  decidirGates,
  proximaTarefaDeGate,
  revisaoSoDeDefeitos,
  verificacaoDoGate,
  verificacaoPorPr,
  verificacaoSemVeredito,
} from './gates-da-etapa'

const H = 'a'.repeat(40)
const ok = { codigo: 0 }
const aprovado = { resultado: 'aprovado', achados: [] }

describe('decidirGates', () => {
  test('arquivo sensível com gates verdes mergeia sozinho, com ou sem política (06/12/2026)', () => {
    const e = {
      head: H,
      ci: 'ausente' as const,
      verificacao: ok,
      revisao: aprovado,
    }
    for (const arquivos of [
      ['src/rodape/x.ts', 'src/lib/auth.ts'],
      ['vitest.config.ts', 'tsconfig.json', '.github/dependabot.yml'],
      ['prisma/schema.prisma', 'prisma/migrations/1/migration.sql', 'package.json'],
      ['fabrica/worker/worker.py', 'src/modules/fabrica-operacao/gates.ts'],
    ]) {
      for (const aprovadaPelaPolitica of [true, false]) {
        expect(decidirGates({ ...e, arquivos, aprovadaPelaPolitica }).decisao, arquivos[0]).toBe(
          'mergear',
        )
      }
    }
  })

  const base = {
    head: H,
    ci: 'ausente' as const,
    verificacao: ok,
    revisao: aprovado,
    arquivos: ['src/a.ts'],
  }

  test('com o CI só informando (fila-direta), vermelho ou pendente não seguram o merge', () => {
    for (const ci of ['vermelho', 'pendente'] as const) {
      expect(decidirGates({ ...base, ci, ciSoInforma: true }).decisao, ci).toBe('mergear')
      expect(decidirGates({ ...base, ci }).decisao, ci).not.toBe('mergear')
    }
  })

  test('com o CI só informando, arquivo protegido continua pedindo o dono', () => {
    const r = decidirGates({
      ...base,
      ci: 'vermelho',
      ciSoInforma: true,
      arquivos: ['.github/workflows/ci.yml'],
    })
    expect(r.decisao).toBe('humano')
  })

  test('verificação e revisão verdes sem CI mergeiam (CI opcional)', () => {
    expect(decidirGates(base).decisao).toBe('mergear')
  })

  test('verificação vermelha corrige sem esperar a revisão', () => {
    const r = decidirGates({ ...base, verificacao: { codigo: 1 }, revisao: null })
    expect(r.decisao).toBe('corrigir')
    expect(r.motivos).toEqual(['verificação falhou (código 1)'])
  })

  test('verificação vermelha leva o fim da saída no motivo', () => {
    const r = decidirGates({
      ...base,
      verificacao: { codigo: 1, saida: 'FAIL grep achou nomeAntigo' },
      revisao: null,
    })
    expect(r.motivos).toEqual([
      'verificação falhou (código 1). Fim da saída do comando:\nFAIL grep achou nomeAntigo',
    ])
  })

  test('saída vazia ou que não é texto não entra no motivo', () => {
    for (const saida of ['', '  ', 42, null]) {
      const r = decidirGates({ ...base, verificacao: { codigo: 2, saida }, revisao: null })
      expect(r.motivos).toEqual(['verificação falhou (código 2)'])
    }
  })

  test('sem verificação ou sem revisão aguarda', () => {
    expect(decidirGates({ ...base, verificacao: null }).decisao).toBe('aguardar')
    expect(decidirGates({ ...base, revisao: null }).decisao).toBe('aguardar')
  })

  test('revisão pedindo correções corrige', () => {
    const r = decidirGates({
      ...base,
      revisao: { resultado: 'correcoes', achados: [{ arquivo: 'a', motivo: 'b' }] },
    })
    expect(r).toMatchObject({ decisao: 'corrigir', motivos: ['revisão pediu correções: a: b'] })
  })

  test.each([
    '.env',
    '.env.example',
    'apps/web/.env.local',
    '.fabrica/planejamento/x/.env',
    '.github/workflows/ci.yml',
    '.github/actions/subir/action.yml',
  ])('%s no diff vai para humano', (arquivo) => {
    const r = decidirGates({
      ...base,
      arquivos: ['src/a.ts', arquivo],
      aprovadaPelaPolitica: true,
    })
    expect(r).toMatchObject({
      decisao: 'humano',
      motivos: [`toca arquivos protegidos: ${arquivo}`],
    })
  })

  test.each([
    '.fabrica/planejamento/m1-nucleo/pacote.json',
    '.fabrica/planos/m1-nucleo.json',
    '.seeds/issues.jsonl',
    '.fabrica/config.json',
    '.fabrica/equipes/revisor.md',
    '.fabrica/orquestrador.md',
    '.claude/settings.json',
    '.warren/estado.json',
  ])('%s no diff mergeia sozinho com os gates verdes', (arquivo) => {
    expect(decidirGates({ ...base, arquivos: ['src/a.ts', arquivo] })).toMatchObject({
      decisao: 'mergear',
      motivos: [],
    })
  })

  test('CI vermelho corrige; CI pendente aguarda', () => {
    expect(decidirGates({ ...base, ci: 'vermelho' }).decisao).toBe('corrigir')
    expect(decidirGates({ ...base, ci: 'pendente' }).decisao).toBe('aguardar')
  })

  test('no merge só a credencial é protegida; no escopo do agente, a Fábrica também', () => {
    expect(PROTEGIDOS_NO_MERGE).toEqual([
      '.env*',
      '**/.env*',
      '.github/workflows/**',
      '.github/actions/**',
    ])
    expect(PROTEGIDOS_DA_ETAPA).toEqual([
      '.fabrica/**',
      '.claude/**',
      '.warren/**',
      '.env*',
      '**/.env*',
    ])
  })
})

describe('proximaTarefaDeGate', () => {
  test('sem head não há tarefa', () => {
    expect(proximaTarefaDeGate({ head: null, verificacao: null, revisao: null })).toBeNull()
  })

  test('primeiro verifica, depois revisa, e para quando a verificação falhou ou tudo existe', () => {
    expect(proximaTarefaDeGate({ head: H, verificacao: null, revisao: null })).toBe('verificar')
    expect(proximaTarefaDeGate({ head: H, verificacao: ok, revisao: null })).toBe('revisar')
    expect(proximaTarefaDeGate({ head: H, verificacao: { codigo: 2 }, revisao: null })).toBeNull()
    expect(proximaTarefaDeGate({ head: H, verificacao: ok, revisao: aprovado })).toBeNull()
  })
})

describe('gate da política do plano mestre: auditoria (revisão do #381)', () => {
  const e = {
    head: H,
    ci: 'ausente' as const,
    verificacao: ok,
    revisao: aprovado,
    aprovadaPelaPolitica: true,
    tocaDoPlanoMestre: {
      dados: 'migracao',
      autorizacao: false,
      dependencias: true,
      infra: false,
    } as const,
  }
  test('os sensíveis que passaram pela declaração ficam na auditoria', () => {
    const r = decidirGates({
      ...e,
      arquivos: ['prisma/schema.prisma', 'package.json', 'src/a.ts'],
    })
    expect(r).toMatchObject({
      decisao: 'mergear',
      sensiveisDeclarados: ['prisma/schema.prisma', 'package.json'],
    })
    expect(
      decidirGates({ ...e, aprovadaPelaPolitica: false, arquivos: ['prisma/schema.prisma'] })
        .sensiveisDeclarados,
    ).toEqual([])
  })
})

describe('verificacaoSemVeredito', () => {
  test('tempo esgotado (124) não julga o código: vira motivo de repetir a verificação', () => {
    expect(verificacaoSemVeredito({ codigo: 124, saida: 'tempo esgotado após 1800 s' })).toBe(
      'a verificação estourou o tempo (código 124)',
    )
  })
  test('verde ou vermelha de verdade têm veredito', () => {
    expect(verificacaoSemVeredito({ codigo: 0 })).toBeNull()
    expect(verificacaoSemVeredito({ codigo: 1, saida: 'FAIL' })).toBeNull()
  })
})

describe('revisaoSoDeDefeitos', () => {
  test('as duas primeiras rodadas pedem o que quiserem; a terceira só defeito', () => {
    expect([0, 1, 2, 3, 6].map(revisaoSoDeDefeitos)).toEqual([false, false, true, true, true])
  })
})

describe('arquivosQueARevisaoPede', () => {
  const alcance = ['src/app/(app)/estudio/page.tsx', 'src/app/(app)/estudio/_componentes/**']
  const revisao = (...arquivos: unknown[]) => ({
    resultado: 'correcoes',
    achados: arquivos.map((arquivo) => ({ arquivo, motivo: 'falta' })),
  })

  test('devolve o arquivo fora do alcance que o revisor mandou corrigir', () => {
    expect(
      arquivosQueARevisaoPede(
        revisao(
          'src/app/(app)/estudio/page.tsx',
          'src/modules/estudio/queries.ts',
          'src/modules/estudio/queries.ts',
          './src/app/(app)/estudio/_componentes/central.tsx',
        ),
        alcance,
      ),
    ).toEqual(['src/modules/estudio/queries.ts'])
  })

  test('não acrescenta protegido, sensível nem caminho estranho', () => {
    expect(
      arquivosQueARevisaoPede(
        revisao(
          '.fabrica/config.json',
          '.env.local',
          'prisma/schema.prisma',
          '.Claude/settings.json',
          '.Fabrica/config.json',
          'CLAUDE.md',
          'docs/AGENTS.md',
          '.agents/politica-executor.py',
          '.mcp.json',
          'src/modules/fabrica-operacao/etapas.ts',
          'geral',
          '../fora.ts',
          '/etc/passwd',
          'src/**',
          'src/a?.ts',
          'src//a.ts',
          'src/pasta/',
          '',
          null,
          42,
        ),
        alcance,
      ),
    ).toEqual([])
  })

  test('aceita o caminho com linha no fim ou entre crases', () => {
    expect(
      arquivosQueARevisaoPede(revisao('src/m/a.ts:42', '`src/m/b.ts`', 'src/m/c.ts:10:3'), alcance),
    ).toEqual(['src/m/a.ts', 'src/m/b.ts', 'src/m/c.ts'])
  })

  test('só vale para revisão que pediu correções e etapa com alcance', () => {
    expect(arquivosQueARevisaoPede(null, alcance)).toEqual([])
    expect(
      arquivosQueARevisaoPede(
        { resultado: 'aprovado', achados: [{ arquivo: 'src/x.ts' }] },
        alcance,
      ),
    ).toEqual([])
    expect(arquivosQueARevisaoPede({ resultado: 'correcoes', achados: 'x' }, alcance)).toEqual([])
    expect(arquivosQueARevisaoPede(revisao('src/x.ts'), [])).toEqual([])
  })

  test('tem teto por revisão', () => {
    const muitos = Array.from({ length: 30 }, (_, i) => `src/m/a${i}.ts`)
    expect(arquivosQueARevisaoPede(revisao(...muitos), alcance)).toHaveLength(
      MAX_ARQUIVOS_PEDIDOS_PELA_REVISAO,
    )
  })
})

describe('sem verificação por PR (D86)', () => {
  afterEach(() => vi.unstubAllEnvs())

  test('desligada por padrão; a variável liga', () => {
    vi.stubEnv('FABRICA_VERIFICACAO_POR_PR', '')
    expect(verificacaoPorPr()).toBe(false)
    vi.stubEnv('FABRICA_VERIFICACAO_POR_PR', '1')
    expect(verificacaoPorPr()).toBe(true)
  })

  test('desligada: o gate vai direto à revisão e, revisado, não pede mais nada', () => {
    vi.stubEnv('FABRICA_VERIFICACAO_POR_PR', '')
    expect(proximaTarefaDeGate({ head: H, verificacao: null, revisao: null })).toBe('revisar')
    expect(proximaTarefaDeGate({ head: H, verificacao: null, revisao: {} })).toBeNull()
    // verificação vermelha que já existia continua segurando a revisão
    expect(proximaTarefaDeGate({ head: H, verificacao: { codigo: 1 }, revisao: null })).toBeNull()
  })

  test('desligada: sem evidência a verificação conta como verde; a que existe vale', () => {
    expect(verificacaoDoGate(null, false)).toEqual({ codigo: 0 })
    expect(verificacaoDoGate({ codigo: 1 }, false)).toEqual({ codigo: 1 })
    expect(verificacaoDoGate(null, true)).toBeNull()
    vi.stubEnv('FABRICA_VERIFICACAO_POR_PR', '')
    expect(
      decidirGates({
        head: H,
        ci: 'ausente',
        verificacao: verificacaoDoGate(null),
        revisao: aprovado,
        arquivos: ['src/a.ts'],
      }).decisao,
    ).toBe('mergear')
  })
})
