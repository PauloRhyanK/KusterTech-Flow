import { describe, expect, test } from 'vitest'
import {
  MAX_ARQUIVOS_PEDIDOS_PELA_REVISAO,
  PROTEGIDOS_DA_ETAPA,
  arquivosQueARevisaoPede,
  decidirGates,
  proximaTarefaDeGate,
  revisaoSoDeDefeitos,
  verificacaoSemVeredito,
} from './gates-da-etapa'

const H = 'a'.repeat(40)
const ok = { codigo: 0 }
const aprovado = { resultado: 'aprovado', achados: [] }

describe('decidirGates', () => {
  test('plano aprovado pela política com arquivo sensível no PR real vai ao dono', () => {
    const e = {
      head: 'a'.repeat(40),
      ci: 'ausente' as const,
      verificacao: { codigo: 0 },
      revisao: { resultado: 'aprovado', achados: [] },
      arquivos: ['src/rodape/x.ts', 'src/lib/auth.ts'],
    }
    expect(decidirGates({ ...e, aprovadaPelaPolitica: true })).toMatchObject({ decisao: 'humano' })
    expect(
      decidirGates({ ...e, arquivos: ['vitest.config.ts'], aprovadaPelaPolitica: true }).decisao,
    ).toBe('humano')
    expect(decidirGates({ ...e, aprovadaPelaPolitica: false }).decisao).toBe('mergear')
    expect(
      decidirGates({ ...e, arquivos: ['src/rodape/x.ts'], aprovadaPelaPolitica: true }).decisao,
    ).toBe('mergear')
  })

  test('política do plano mestre: sensível declarado no toca segue; .env e o não declarado vão ao dono (E14b)', () => {
    const e = {
      head: H,
      ci: 'ausente' as const,
      verificacao: { codigo: 0 },
      revisao: { resultado: 'aprovado', achados: [] },
      aprovadaPelaPolitica: true,
    }
    const toca = {
      dados: 'migracao',
      autorizacao: false,
      dependencias: false,
      infra: false,
    } as const
    const migracao = ['src/agenda.ts', 'prisma/schema.prisma', 'prisma/migrations/1/migration.sql']
    expect(decidirGates({ ...e, arquivos: migracao, tocaDoPlanoMestre: toca }).decisao).toBe(
      'mergear',
    )
    expect(decidirGates({ ...e, arquivos: migracao }).decisao).toBe('humano')
    expect(
      decidirGates({ ...e, arquivos: ['src/lib/auth.ts'], tocaDoPlanoMestre: toca }).decisao,
    ).toBe('humano')
    expect(
      decidirGates({
        ...e,
        arquivos: ['.env.example'],
        tocaDoPlanoMestre: {
          dados: 'migracao',
          autorizacao: true,
          dependencias: true,
          infra: true,
        },
      }).decisao,
    ).toBe('humano')
  })

  const base = {
    head: H,
    ci: 'ausente' as const,
    verificacao: ok,
    revisao: aprovado,
    arquivos: ['src/a.ts'],
  }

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

  test.each(['.env', 'apps/web/.env.local', '.fabrica/config.json', '.claude/settings.json'])(
    '%s no diff vai para humano',
    (arquivo) => {
      expect(decidirGates({ ...base, arquivos: ['src/a.ts', arquivo] }).decisao).toBe('humano')
    },
  )

  test('CI vermelho corrige; CI pendente aguarda', () => {
    expect(decidirGates({ ...base, ci: 'vermelho' }).decisao).toBe('corrigir')
    expect(decidirGates({ ...base, ci: 'pendente' }).decisao).toBe('aguardar')
  })

  test('protegidos fixos', () => {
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

describe('gate da política do plano mestre: scripts e auditoria (revisão do #381)', () => {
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
  test('package.json declarado segue; com a seção scripts mudada vai ao dono', () => {
    const arquivos = ['package.json', 'pnpm-lock.yaml', 'src/a.ts']
    expect(decidirGates({ ...e, arquivos }).decisao).toBe('mergear')
    const r = decidirGates({ ...e, arquivos, scriptsMudaram: ['package.json'] })
    expect(r.decisao).toBe('humano')
    expect(r.motivos[0]).toMatch(/seção "scripts"/)
  })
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
  test('CI, configs de verificação e a Fábrica vão ao dono mesmo declarados', () => {
    const tudo = { dados: 'migracao', autorizacao: true, dependencias: true, infra: true } as const
    for (const a of [
      '.github/workflows/ci.yml',
      'vitest.config.ts',
      'tsconfig.json',
      'fabrica/worker/worker.py',
    ]) {
      expect(decidirGates({ ...e, tocaDoPlanoMestre: tudo, arquivos: [a] }).decisao, a).toBe(
        'humano',
      )
    }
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
