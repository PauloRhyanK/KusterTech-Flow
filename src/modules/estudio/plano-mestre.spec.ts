import { describe, expect, it } from 'vitest'
import { planoDoPrototipo } from './__fixtures__/plano-mestre'
import type { PlanoMestreProposto } from './contrato'
import {
  AVISO_DAS_FALHAS_DO_PLANO,
  AVISO_DAS_INVALIDAS,
  baseDoPainel,
  hashDoPlanoMestre,
  mesmaBase,
  ordemTopologica,
  problemaDaUma,
  resumoDoPlanoMestre,
  rotuloDaLiberacao,
  validarPlanoMestre,
  vezDoPlanoMestre,
  type ContextoDoPlanoMestre,
} from './plano-mestre'

const REPO = '11111111-1111-4111-8111-111111111111'
const OUTRO_REPO = '22222222-2222-4222-8222-222222222222'
const T = [
  'a1111111-1111-4111-8111-111111111111',
  'a2222222-2222-4222-8222-222222222222',
  'a3333333-3333-4333-8333-333333333333',
  'a4444444-4444-4444-8444-444444444444',
] as [string, string, string, string]
const PENDENCIA = 'b1111111-1111-4111-8111-111111111111'
const OUTRA_PENDENCIA = 'b2222222-2222-4222-8222-222222222222'

const prototipo = () => planoDoPrototipo({ repositorioId: REPO, telas: T, pendenciaId: PENDENCIA })

const ctx = (o: Partial<ContextoDoPlanoMestre> = {}): ContextoDoPlanoMestre => ({
  repositorios: [REPO],
  telasAprovadas: new Map(T.map((t, i) => [t, `v${i}`])),
  pendenciasAbertas: [{ id: PENDENCIA, bloqueia: true, texto: 'WhatsApp ou e-mail?' }],
  ...o,
})

const mudar = (
  f: (p: PlanoMestreProposto) => void,
  p: PlanoMestreProposto = prototipo(),
): PlanoMestreProposto => {
  f(p)
  return p
}

describe('validarPlanoMestre', () => {
  it('plano do protótipo (4 demandas) é válido', () => {
    expect(validarPlanoMestre(prototipo(), ctx())).toEqual([])
  })

  it('chave repetida', () => {
    const p = mudar((p) => (p.demandas[1]!.chave = 'd1'))
    expect(validarPlanoMestre(p, ctx()).join(' ')).toMatch(/d1 aparece mais de uma vez/)
  })

  it('d1, d3 sem d2', () => {
    const p = mudar((p) => {
      p.demandas = [p.demandas[0]!, { ...p.demandas[2]!, dependeDe: ['d1'] }]
      p.demandas[1]!.chave = 'd3'
    })
    expect(validarPlanoMestre(p, ctx({ pendenciasAbertas: [] })).join(' ')).toMatch(
      /de d1 a d2, sem pular/,
    )
  })

  it('dependência de chave que não existe', () => {
    const p = mudar((p) => (p.demandas[1]!.dependeDe = ['d7']))
    expect(validarPlanoMestre(p, ctx()).join(' ')).toMatch(/d2 depende de d7, que não existe/)
  })

  it('dependência da própria', () => {
    const p = mudar((p) => (p.demandas[1]!.dependeDe = ['d2']))
    expect(validarPlanoMestre(p, ctx()).join(' ')).toMatch(/d2 depende dela mesma/)
  })

  it('ciclo d1→d2→d1', () => {
    const p = mudar((p) => {
      p.demandas[0]!.dependeDe = ['d2']
      p.demandas[2]!.dependeDe = []
    })
    expect(validarPlanoMestre(p, ctx()).join(' ')).toMatch(/ciclo/)
  })

  it('todas dependem de alguém', () => {
    const p = mudar((p) => (p.demandas[0]!.dependeDe = ['d4']))
    const problemas = validarPlanoMestre(p, ctx()).join(' ')
    expect(problemas).toMatch(/Nenhuma demanda pode começar/)
  })

  it('tela sem versão aprovada', () => {
    const aprovadas = new Map([[T[0], 'v0']])
    expect(validarPlanoMestre(prototipo(), ctx({ telasAprovadas: aprovadas })).join(' ')).toMatch(
      /d2 usa uma tela sem desenho aprovado/,
    )
  })

  it('tela com proposta mais nova que a aprovada', () => {
    // a tela com proposta mais nova não entra no contexto (telaParaADemanda a recusa)
    const aprovadas = new Map(T.slice(0, 3).map((t) => [t, 'v']))
    expect(validarPlanoMestre(prototipo(), ctx({ telasAprovadas: aprovadas })).join(' ')).toMatch(
      /d3 usa uma tela sem desenho aprovado/,
    )
  })

  it('mesma tela em duas demandas', () => {
    const p = mudar((p) => (p.demandas[2]!.telas = [T[0]]))
    expect(validarPlanoMestre(p, ctx()).join(' ')).toMatch(/mesma tela está em mais de uma demanda/)
  })

  it('repositório de outro projeto', () => {
    const p = mudar((p) => (p.demandas[0]!.repositorioId = OUTRO_REPO))
    expect(validarPlanoMestre(p, ctx()).join(' ')).toMatch(/d1 aponta um repositório/)
  })

  it('aguarda pendência resolvida', () => {
    const p = mudar((p) => (p.demandas[3]!.aguarda = [PENDENCIA, OUTRA_PENDENCIA]))
    expect(validarPlanoMestre(p, ctx()).join(' ')).toMatch(
      /d4 espera uma pendência que não está aberta/,
    )
  })

  it('pendência que bloqueia sem demanda que a aguarde', () => {
    const p = mudar((p) => (p.demandas[3]!.aguarda = []))
    expect(validarPlanoMestre(p, ctx()).join(' ')).toMatch(
      /"WhatsApp ou e-mail\?" bloqueia e nenhuma demanda espera por ela/,
    )
  })

  it('títulos repetidos', () => {
    const p = mudar((p) => (p.demandas[1]!.titulo = 'AGENDA e horarios livres'))
    expect(validarPlanoMestre(p, ctx()).join(' ')).toMatch(/mesmo título/)
  })

  it('pendência aberta que não bloqueia não precisa de demanda', () => {
    const p = mudar((p) => (p.demandas[3]!.aguarda = []))
    expect(
      validarPlanoMestre(p, ctx({ pendenciasAbertas: [{ id: PENDENCIA, bloqueia: false }] })),
    ).toEqual([])
  })
})

describe('problemaDaUma', () => {
  it('com pendência que bloqueia pede a resposta', () => {
    expect(problemaDaUma(ctx())).toBe('Responda o que está esperando você antes de consolidar.')
  })
  it('sem pendência que bloqueia não há problema', () => {
    expect(
      problemaDaUma(ctx({ pendenciasAbertas: [{ id: PENDENCIA, bloqueia: false }] })),
    ).toBeNull()
  })
})

describe('hashDoPlanoMestre e base do painel', () => {
  const base = baseDoPainel({
    decisoesAprovadas: ['b', 'a'],
    versoesAprovadas: ['v'],
    pendenciasAbertas: [],
  })

  it('ordem das chaves do JSON não muda o hash', () => {
    const p = prototipo()
    const invertido = JSON.parse(
      JSON.stringify(p, (_k, v: unknown) =>
        v !== null && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).reverse())
          : v,
      ),
    ) as PlanoMestreProposto
    expect(hashDoPlanoMestre(invertido, base)).toBe(hashDoPlanoMestre(p, base))
    expect(hashDoPlanoMestre(p, base)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('base diferente muda o hash', () => {
    const outra = baseDoPainel({
      decisoesAprovadas: ['a'],
      versoesAprovadas: ['v'],
      pendenciasAbertas: [],
    })
    expect(hashDoPlanoMestre(prototipo(), outra)).not.toBe(hashDoPlanoMestre(prototipo(), base))
  })

  it('mesmaBase ignora ordem', () => {
    const a = baseDoPainel({
      decisoesAprovadas: ['x', 'y'],
      versoesAprovadas: ['2', '1'],
      pendenciasAbertas: ['p'],
    })
    const b = { decisoes: ['y', 'x'], telas: ['1', '2'], pendencias: ['p'] }
    expect(mesmaBase(a, b)).toBe(true)
    expect(mesmaBase(a, { ...b, pendencias: [] })).toBe(false)
  })
})

describe('ordem, resumo e liberação', () => {
  it('ordemTopologica do protótipo → d1, d2, d3, d4', () => {
    const embaralhado = [...prototipo().demandas].reverse()
    expect(ordemTopologica(embaralhado)).toEqual(['d1', 'd2', 'd3', 'd4'])
  })

  it('resumoDoPlanoMestre do protótipo → 6/4/13/5', () => {
    expect(resumoDoPlanoMestre(prototipo(), { decisoes: 6, materiais: 5 })).toEqual({
      decisoes: 6,
      desenhos: 4,
      criterios: 13,
      materiais: 5,
    })
  })

  it('rotuloDaLiberacao com os três textos do protótipo', () => {
    expect(rotuloDaLiberacao({ dependeDe: [] })).toBe('Começa quando você aprovar')
    expect(rotuloDaLiberacao({ dependeDe: [1] })).toBe('Depois da 1 no ar')
    expect(rotuloDaLiberacao({ dependeDe: [3, 2] })).toBe('Depois da 2 e da 3 no ar')
    expect(rotuloDaLiberacao({ dependeDe: [1, 2, 3] })).toBe('Depois da 1, da 2 e da 3 no ar')
  })
})

describe('vezDoPlanoMestre', () => {
  const foto = (o: Partial<Parameters<typeof vezDoPlanoMestre>[0]> = {}) => ({
    estado: 'consolidando' as const,
    turnoEmCurso: false,
    revisao: null,
    pedidoDoDono: false,
    invalidasSeguidas: 0,
    rodadasSemODono: 0,
    ultimoTurno: null,
    falhasSeguidas: 0,
    ultimoAvisoEm: null,
    ...o,
  })
  const AGORA = new Date('2026-12-01T15:00:00.000Z')
  const antes = (min: number) => new Date(AGORA.getTime() - min * 60_000)
  const invalida = { id: 'r1', estado: 'invalida', critica: null }

  it('consolidando sem revisão → consolidar inicio', () => {
    expect(vezDoPlanoMestre(foto(), AGORA)).toEqual({ tipo: 'consolidar', motivo: 'inicio' })
  })

  it('consolidando de novo depois de uma revisão antiga → consolidar inicio', () => {
    const r = { id: 'r1', estado: 'substituida', critica: null }
    expect(vezDoPlanoMestre(foto({ revisao: r }), AGORA)).toEqual({
      tipo: 'consolidar',
      motivo: 'inicio',
    })
  })

  it('inválida → plano_invalido', () => {
    expect(
      vezDoPlanoMestre(
        foto({ estado: 'em_critica', revisao: invalida, invalidasSeguidas: 1 }),
        AGORA,
      ),
    ).toEqual({ tipo: 'consolidar', motivo: 'plano_invalido' })
  })

  it('três inválidas seguidas → aviso uma vez', () => {
    const f = foto({
      estado: 'em_critica',
      revisao: invalida,
      invalidasSeguidas: 3,
      ultimoTurno: { falhou: false, em: antes(5), tentarDepoisDe: null },
    })
    expect(vezDoPlanoMestre(f, AGORA)).toEqual({ tipo: 'avisar_dono', texto: AVISO_DAS_INVALIDAS })
    expect(vezDoPlanoMestre({ ...f, ultimoAvisoEm: antes(1) }, AGORA)).toBeNull()
  })

  it('válida espera o crítico (E15a): nada sozinho por enquanto', () => {
    const r = { id: 'r1', estado: 'validada', critica: null }
    expect(vezDoPlanoMestre(foto({ estado: 'em_critica', revisao: r }), AGORA)).toBeNull()
  })

  it('pedido do dono → consolidar pedido_do_dono', () => {
    const r = { id: 'r1', estado: 'criticada', critica: 'aprovado' as const }
    expect(
      vezDoPlanoMestre(foto({ estado: 'em_critica', revisao: r, pedidoDoDono: true }), AGORA),
    ).toEqual({ tipo: 'consolidar', motivo: 'pedido_do_dono' })
  })

  it('turno em curso → null', () => {
    expect(vezDoPlanoMestre(foto({ turnoEmCurso: true }), AGORA)).toBeNull()
  })

  it('aprovado, uma demanda, esperando o dono ou cancelado → null', () => {
    for (const estado of [
      'aprovado',
      'uma_demanda',
      'espera_o_dono',
      'cancelado',
      'pronto',
    ] as const) {
      expect(vezDoPlanoMestre(foto({ estado }), AGORA)).toBeNull()
    }
  })

  it('falha recente espera o recuo', () => {
    const f = foto({
      ultimoTurno: {
        falhou: true,
        em: antes(1),
        tentarDepoisDe: new Date(AGORA.getTime() + 60_000),
      },
      falhasSeguidas: 1,
    })
    expect(vezDoPlanoMestre(f, AGORA)).toBeNull()
    expect(vezDoPlanoMestre(f, new Date(AGORA.getTime() + 120_000))).toEqual({
      tipo: 'consolidar',
      motivo: 'inicio',
    })
  })

  it('três falhas seguidas → aviso uma vez', () => {
    const f = foto({
      ultimoTurno: { falhou: true, em: antes(5), tentarDepoisDe: null },
      falhasSeguidas: 3,
    })
    expect(vezDoPlanoMestre(f, AGORA)).toEqual({
      tipo: 'avisar_dono',
      texto: AVISO_DAS_FALHAS_DO_PLANO,
    })
    expect(vezDoPlanoMestre({ ...f, ultimoAvisoEm: antes(1) }, AGORA)).toBeNull()
  })
})
