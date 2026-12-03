import { describe, expect, test } from 'vitest'
import {
  catalogoDeModelos,
  etiquetaDaTroca,
  faixaDeAviso,
  formatarTokens,
  quandoVolta,
  resumoDasCotas,
  type CartaoDeCota,
  type ContaCadastrada,
  type Medida,
} from './cotas'

// 30/11/2026 15:00 em Brasília
const AGORA = new Date('2026-11-30T18:00:00Z')
const H = 60 * 60_000
const antes = (ms: number) => new Date(AGORA.getTime() - ms)
const depois = (ms: number) => new Date(AGORA.getTime() + ms)

const conta = (
  c: Omit<
    ContaCadastrada,
    'tipo' | 'modelos' | 'modeloPadrao' | 'chaveFinal' | 'chaveTrocadaEm' | 'chaveTrocadaPor'
  > &
    Partial<ContaCadastrada>,
): ContaCadastrada => ({
  tipo: 'assinatura',
  modelos: ['sonnet'],
  modeloPadrao: 'sonnet',
  chaveFinal: null,
  chaveTrocadaEm: null,
  chaveTrocadaPor: null,
  ...c,
})

const CONTAS: ContaCadastrada[] = [
  conta({ chave: 'fabrica-codex', rotulo: 'Codex', executor: 'codex', ordem: 3, ligada: true }),
  conta({
    chave: 'fabrica',
    rotulo: 'Claude principal',
    executor: 'claude',
    ordem: 1,
    ligada: true,
  }),
  conta({
    chave: 'fabrica-reserva',
    rotulo: 'Claude reserva',
    executor: 'claude',
    ordem: 2,
    ligada: true,
  }),
  conta({ chave: 'fabrica-agy', rotulo: 'Antigravity', executor: 'agy', ordem: 4, ligada: false }),
]
const TODAS = new Set(['fabrica', 'fabrica-reserva', 'fabrica-codex', 'fabrica-agy'])

const medida = (m: Partial<Medida>): Medida => ({
  conta: 'fabrica',
  contaPrevista: 'fabrica',
  tokens: 100,
  custoUsd: null,
  iniciadaEm: antes(2 * H),
  encerradaEm: antes(H),
  ...m,
})

const cartao = (c: Partial<CartaoDeCota>): CartaoDeCota => ({
  chave: 'fabrica',
  rotulo: 'Claude principal',
  executor: 'claude',
  tipo: 'assinatura',
  ligada: true,
  estado: 'livre',
  voltaEm: null,
  tokens5h: 0,
  tokens7d: 0,
  trocas7d: 0,
  modelos: ['sonnet'],
  modeloPadrao: 'sonnet',
  ordem: 1,
  chaveApi: null,
  gasto7dUsd: null,
  ...c,
})

describe('resumoDasCotas', () => {
  test('um cartão por conta, na ordem do cadastro', () => {
    const r = resumoDasCotas(CONTAS, [], new Map(), TODAS, AGORA)
    expect(r.map((c) => c.chave)).toEqual([
      'fabrica',
      'fabrica-reserva',
      'fabrica-codex',
      'fabrica-agy',
    ])
    expect(r[0]).toMatchObject({ rotulo: 'Claude principal', executor: 'claude', ligada: true })
  })

  test('conta desligada → desligada, mesmo sem cota ou sem login', () => {
    const r = resumoDasCotas(CONTAS, [], new Map([['fabrica-agy', depois(H)]]), new Set(), AGORA)
    expect(r.find((c) => c.chave === 'fabrica-agy')).toMatchObject({
      estado: 'desligada',
      voltaEm: null,
    })
  })

  test('conta ligada que nenhum worker declara → sem_login', () => {
    const r = resumoDasCotas(CONTAS, [], new Map(), new Set(['fabrica']), AGORA)
    expect(r.find((c) => c.chave === 'fabrica-reserva')!.estado).toBe('sem_login')
    expect(r.find((c) => c.chave === 'fabrica')!.estado).toBe('livre')
  })

  test('sem cota até uma hora futura → sem_cota com voltaEm; hora passada → livre', () => {
    const r = resumoDasCotas(
      CONTAS,
      [],
      new Map([
        ['fabrica', depois(4 * H)],
        ['fabrica-reserva', antes(H)],
      ]),
      TODAS,
      AGORA,
    )
    expect(r[0]).toMatchObject({ estado: 'sem_cota', voltaEm: depois(4 * H) })
    expect(r[1]).toMatchObject({ estado: 'livre', voltaEm: null })
  })

  test('tokens5h soma só execuções e turnos encerrados nas últimas 5 h daquela conta', () => {
    const r = resumoDasCotas(
      CONTAS,
      [
        medida({ tokens: 100, encerradaEm: antes(H) }),
        medida({ tokens: 50, encerradaEm: antes(4 * H) }),
        medida({ tokens: 1000, encerradaEm: antes(6 * H) }), // fora das 5 h
        medida({ tokens: 7, encerradaEm: null }), // ainda rodando
        medida({ tokens: null, encerradaEm: antes(H) }),
        medida({ conta: 'fabrica-reserva', tokens: 9, encerradaEm: antes(H) }),
      ],
      new Map(),
      TODAS,
      AGORA,
    )
    expect(r[0]!.tokens5h).toBe(150)
    expect(r[1]!.tokens5h).toBe(9)
  })

  test('tokens7d soma os encerrados nos últimos 7 dias', () => {
    const r = resumoDasCotas(
      CONTAS,
      [
        medida({ tokens: 100, encerradaEm: antes(H) }),
        medida({ tokens: 1000, encerradaEm: antes(6 * 24 * H) }),
        medida({ tokens: 5000, encerradaEm: antes(8 * 24 * H) }),
      ],
      new Map(),
      TODAS,
      AGORA,
    )
    expect(r[0]!.tokens7d).toBe(1100)
  })

  test('medida sem conta é da principal (execução de antes do P3)', () => {
    const r = resumoDasCotas(
      CONTAS,
      [medida({ conta: null, contaPrevista: null, tokens: 40 })],
      new Map(),
      TODAS,
      AGORA,
    )
    expect(r[0]!.tokens5h).toBe(40)
  })

  test('trocas7d conta execuções com contaPrevista ≠ conta, pelo início nos últimos 7 dias', () => {
    const r = resumoDasCotas(
      CONTAS,
      [
        medida({ conta: 'fabrica-reserva', contaPrevista: 'fabrica' }),
        medida({ conta: 'fabrica-reserva', contaPrevista: 'fabrica', encerradaEm: null }),
        medida({ conta: 'fabrica-reserva', contaPrevista: 'fabrica-reserva' }),
        medida({ conta: 'fabrica-reserva', contaPrevista: null }),
        medida({
          conta: 'fabrica-reserva',
          contaPrevista: 'fabrica',
          iniciadaEm: antes(8 * 24 * H),
        }),
      ],
      new Map(),
      TODAS,
      AGORA,
    )
    expect(r[1]!.trocas7d).toBe(2)
    expect(r[0]!.trocas7d).toBe(0)
  })
})

describe('faixaDeAviso', () => {
  test('sem conta sem cota → null', () => {
    expect(faixaDeAviso([cartao({}), cartao({ chave: 'fabrica-reserva' })], AGORA)).toBeNull()
  })

  test('conta desligada não gera faixa', () => {
    expect(
      faixaDeAviso([cartao({}), cartao({ ligada: false, estado: 'desligada' })], AGORA),
    ).toBeNull()
  })

  test('faixa só aparece com conta ligada sem cota e outra assumindo', () => {
    const f = faixaDeAviso(
      [
        cartao({ estado: 'sem_cota', voltaEm: new Date('2026-11-30T22:00:00Z') }),
        cartao({ chave: 'fabrica-reserva', rotulo: 'Claude reserva' }),
      ],
      AGORA,
    )
    expect(f).toEqual({
      tipo: 'atencao',
      texto: 'Claude principal sem cota até 19:00 — seguindo na reserva.',
    })
  })

  test('outra do mesmo executor assume antes de outro executor', () => {
    const f = faixaDeAviso(
      [
        cartao({ estado: 'sem_cota', voltaEm: new Date('2026-11-30T22:00:00Z') }),
        cartao({ chave: 'fabrica-codex', rotulo: 'Codex', executor: 'codex' }),
        cartao({ chave: 'fabrica-reserva', rotulo: 'Claude reserva' }),
      ],
      AGORA,
    )
    expect(f!.texto).toContain('seguindo na reserva')
  })

  test('só outro executor livre → diz qual', () => {
    const f = faixaDeAviso(
      [
        cartao({ estado: 'sem_cota', voltaEm: new Date('2026-11-30T22:00:00Z') }),
        cartao({ chave: 'fabrica-reserva', estado: 'sem_login' }),
        cartao({ chave: 'fabrica-codex', rotulo: 'Codex', executor: 'codex' }),
      ],
      AGORA,
    )
    expect(f!.texto).toBe(
      'Claude principal sem cota até 19:00 — o que pode trocar segue no Codex; o resto espera.',
    )
  })

  test('volta em outro dia mostra o dia', () => {
    const f = faixaDeAviso(
      [
        cartao({ estado: 'sem_cota', voltaEm: new Date('2026-12-01T12:40:00Z') }),
        cartao({ chave: 'fabrica-reserva' }),
      ],
      AGORA,
    )
    expect(f!.texto).toBe('Claude principal sem cota até amanhã, 09:40 — seguindo na reserva.')
  })

  test('mais de uma sem cota → cita as duas', () => {
    const f = faixaDeAviso(
      [
        cartao({ estado: 'sem_cota', voltaEm: new Date('2026-11-30T22:00:00Z') }),
        cartao({
          chave: 'fabrica-reserva',
          rotulo: 'Claude reserva',
          estado: 'sem_cota',
          voltaEm: new Date('2026-11-30T21:00:00Z'),
        }),
        cartao({ chave: 'fabrica-codex', rotulo: 'Codex', executor: 'codex' }),
      ],
      AGORA,
    )
    expect(f!.texto).toBe(
      'Claude principal e Claude reserva sem cota — o que pode trocar segue no Codex; o resto espera.',
    )
  })

  test('todas sem cota → faixa diz que a fila espera e quando volta', () => {
    const f = faixaDeAviso(
      [
        cartao({ estado: 'sem_cota', voltaEm: new Date('2026-11-30T22:00:00Z') }),
        cartao({
          chave: 'fabrica-reserva',
          estado: 'sem_cota',
          voltaEm: new Date('2026-11-30T21:30:00Z'),
        }),
        cartao({ chave: 'fabrica-agy', ligada: false, estado: 'desligada' }),
      ],
      AGORA,
    )
    expect(f).toEqual({
      tipo: 'erro',
      texto: 'Todas as contas estão sem cota. A fila espera e volta às 18:30.',
    })
  })

  test('sem cota e o resto sem login → nenhuma livre, a fila espera', () => {
    const f = faixaDeAviso(
      [
        cartao({ estado: 'sem_cota', voltaEm: new Date('2026-11-30T22:00:00Z') }),
        cartao({ chave: 'fabrica-reserva', estado: 'sem_login' }),
      ],
      AGORA,
    )
    expect(f).toEqual({
      tipo: 'erro',
      texto: 'Nenhuma conta livre agora. A fila espera e volta às 19:00.',
    })
  })
})

describe('faixaDeAviso sem nenhuma conta trabalhando', () => {
  test('todas desligadas ou fora do ar, sem cota em nenhuma → a fila espera', () => {
    expect(
      faixaDeAviso(
        [
          cartao({ ligada: false, estado: 'desligada' }),
          cartao({ chave: 'fabrica-reserva', estado: 'sem_login' }),
        ],
        AGORA,
      ),
    ).toEqual({
      tipo: 'erro',
      texto: 'Nenhuma conta pode trabalhar agora. A fila espera.',
    })
  })

  test('lista vazia → null', () => {
    expect(faixaDeAviso([], AGORA)).toBeNull()
  })
})

describe('etiquetaDaTroca', () => {
  const executores = new Map([
    ['fabrica', 'claude'],
    ['fabrica-reserva', 'claude'],
    ['fabrica-codex', 'codex'],
    ['fabrica-agy', 'agy'],
  ])

  test('sem troca → null', () => {
    expect(etiquetaDaTroca('fabrica', 'fabrica', executores)).toBeNull()
    expect(etiquetaDaTroca('fabrica', null, executores)).toBeNull()
    expect(etiquetaDaTroca(null, 'fabrica', executores)).toBeNull()
  })

  test('mesmo executor → na reserva', () => {
    expect(etiquetaDaTroca('fabrica-reserva', 'fabrica', executores)).toBe('na reserva')
  })

  test('outro executor → diz qual', () => {
    expect(etiquetaDaTroca('fabrica-codex', 'fabrica', executores)).toBe('no Codex')
    expect(etiquetaDaTroca('fabrica-agy', 'fabrica', executores)).toBe('no Antigravity')
    expect(etiquetaDaTroca('fabrica', 'fabrica-codex', executores)).toBe('no Claude')
  })
})

describe('textos dos cartões', () => {
  test('formatarTokens: mil e mi, sem casas quando redondo', () => {
    expect(formatarTokens(0)).toBe('0')
    expect(formatarTokens(850)).toBe('850')
    expect(formatarTokens(96_400)).toBe('96 mil')
    expect(formatarTokens(3_100_000)).toBe('3,1 mi')
    expect(formatarTokens(2_000_000)).toBe('2 mi')
    expect(formatarTokens(999_600)).toBe('1 mi')
  })

  test('quandoVolta: hora no mesmo dia, amanhã, ou dia e hora', () => {
    expect(quandoVolta(new Date('2026-11-30T22:00:00Z'), AGORA)).toBe('19:00')
    expect(quandoVolta(new Date('2026-12-01T12:40:00Z'), AGORA)).toBe('amanhã, 09:40')
    expect(quandoVolta(new Date('2026-12-03T12:40:00Z'), AGORA)).toBe('03/12, 09:40')
  })
})

describe('resumoDasCotas — conta de API', () => {
  const API = conta({
    chave: 'api-1',
    rotulo: 'API',
    executor: 'claude',
    ordem: 5,
    ligada: true,
    tipo: 'api',
  })
  const COM_CHAVE = {
    ...API,
    chaveFinal: 'abcd',
    chaveTrocadaEm: antes(H),
    chaveTrocadaPor: 'Paulo',
  }

  test('api sem chave → sem_chave, ligada ou não', () => {
    const r = resumoDasCotas(
      [API, { ...API, chave: 'api-2', ligada: false }],
      [],
      new Map(),
      TODAS,
      AGORA,
    )
    expect(r.map((c) => c.estado)).toEqual(['sem_chave', 'sem_chave'])
    expect(r[0]!.chaveApi).toBeNull()
  })

  test('api com chave, ligada e declarada pelo worker → livre, com a chave', () => {
    const [c] = resumoDasCotas([COM_CHAVE], [], new Map(), new Set(['api-1']), AGORA)
    expect(c).toMatchObject({
      tipo: 'api',
      estado: 'livre',
      chaveApi: { final: 'abcd', trocadaEm: antes(H), trocadaPor: 'Paulo' },
    })
  })

  test('api com chave, ligada, mas que nenhum worker declara → sem_login', () => {
    const [c] = resumoDasCotas([COM_CHAVE], [], new Map(), new Set(), AGORA)
    expect(c!.estado).toBe('sem_login')
  })

  test('api com chave e desligada → desligada', () => {
    const [c] = resumoDasCotas([{ ...COM_CHAVE, ligada: false }], [], new Map(), TODAS, AGORA)
    expect(c!.estado).toBe('desligada')
  })

  test('gasto7dUsd soma só os custos dentro dos 7 dias; assinatura fica nula', () => {
    const [ass, api] = resumoDasCotas(
      [COM_CHAVE, CONTAS[1]!],
      [
        medida({ conta: 'api-1', custoUsd: 1.25, iniciadaEm: antes(2 * 24 * H) }),
        medida({ conta: 'api-1', custoUsd: 0.5, iniciadaEm: antes(6 * 24 * H) }),
        medida({ conta: 'api-1', custoUsd: 9, iniciadaEm: antes(8 * 24 * H) }),
        medida({ conta: 'api-1', custoUsd: null }),
        medida({ conta: 'fabrica', custoUsd: 3 }),
      ],
      new Map(),
      TODAS,
      AGORA,
    )
    expect(api!.gasto7dUsd).toBeCloseTo(1.75)
    expect(ass!.gasto7dUsd).toBeNull()
    expect(ass!.chaveApi).toBeNull()
  })
})

describe('faixaDeAviso com conta sem chave', () => {
  test('sem_chave não conta como sem cota nem como livre', () => {
    const f = faixaDeAviso(
      [
        cartao({ estado: 'sem_cota', voltaEm: new Date('2026-11-30T22:00:00Z') }),
        cartao({ chave: 'api-1', rotulo: 'API', tipo: 'api', estado: 'sem_chave' }),
      ],
      AGORA,
    )
    expect(f!.texto).toContain('Todas as contas estão sem cota')
  })

  test('só sem_chave e livre: nenhuma faixa', () => {
    expect(
      faixaDeAviso(
        [cartao({}), cartao({ chave: 'api-1', rotulo: 'API', tipo: 'api', estado: 'sem_chave' })],
        AGORA,
      ),
    ).toBeNull()
  })
})

describe('catalogoDeModelos', () => {
  test('agrupa os modelos por executor, na ordem do catálogo', () => {
    const c = catalogoDeModelos()
    expect(Object.keys(c).sort()).toEqual(['agy', 'claude', 'codex'])
    expect(c.claude!.map((m) => m.valor)).toEqual(['opus', 'sonnet', 'haiku'])
    expect(c.claude![0]).toEqual({ valor: 'opus', rotulo: 'Opus' })
  })
})
