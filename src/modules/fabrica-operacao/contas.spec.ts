import { describe, expect, test } from 'vitest'
import {
  contasDeCadaWorker,
  modeloMaisForte,
  lerContasDeclaradas,
  lerModeloEscolhido,
  chaveDoLoginVencido,
  LOGIN_LIMPO_MS,
  passosDoLoginVencido,
  tituloDoLoginVencido,
  opcoesDaFila,
  opcoesDeModelo,
  rotuloDoModeloEscolhido,
  situacaoDoModeloEscolhido,
  type ContasDeUmWorker,
} from './contas'
import type { ContaLigada } from './roteamento'

const CONTAS: ContaLigada[] = [
  {
    chave: 'fabrica-reserva',
    executor: 'claude',
    tipo: 'assinatura',
    ordem: 2,
    modeloPadrao: 'sonnet',
    modelos: ['opus', 'sonnet'],
  },
  {
    chave: 'fabrica',
    executor: 'claude',
    tipo: 'assinatura',
    ordem: 1,
    modeloPadrao: 'sonnet',
    modelos: ['opus', 'sonnet', 'haiku'],
  },
  {
    chave: 'fabrica-codex',
    executor: 'codex',
    tipo: 'assinatura',
    ordem: 3,
    modeloPadrao: 'gpt-6.2-sol',
    modelos: ['gpt-6.2-sol', 'gpt-6.2-astra'],
  },
]

describe('lerContasDeclaradas', () => {
  test('lista separada por vírgula, com espaços', () => {
    expect(lerContasDeclaradas('fabrica, fabrica-reserva')).toEqual(
      new Set(['fabrica', 'fabrica-reserva']),
    )
  })
  test('sem cabeçalho → vazio', () => {
    expect(lerContasDeclaradas(null)).toEqual(new Set())
    expect(lerContasDeclaradas('')).toEqual(new Set())
  })
  test('ignora nomes inválidos', () => {
    expect(lerContasDeclaradas('fabrica,Root!,../x,,fabrica-agy')).toEqual(
      new Set(['fabrica', 'fabrica-agy']),
    )
  })
})

describe('lerModeloEscolhido', () => {
  test("'claude:opus' → a primeira conta Claude pela ordem", () => {
    expect(lerModeloEscolhido('claude:opus', CONTAS)).toEqual({
      executor: 'claude',
      conta: 'fabrica',
      modelo: 'opus',
    })
  })
  test("'codex:gpt-6.2-astra' → conta do Codex", () => {
    expect(lerModeloEscolhido('codex:gpt-6.2-astra', CONTAS)).toEqual({
      executor: 'codex',
      conta: 'fabrica-codex',
      modelo: 'gpt-6.2-astra',
    })
  })
  test('modelo fora da lista, executor sem conta ou formato ruim → null', () => {
    expect(lerModeloEscolhido('codex:inexistente', CONTAS)).toBeNull()
    expect(lerModeloEscolhido('agy:gemini-4-neon-high', CONTAS)).toBeNull()
    expect(lerModeloEscolhido('conteiner:x', CONTAS)).toBeNull()
    expect(lerModeloEscolhido('opus', CONTAS)).toBeNull()
    expect(lerModeloEscolhido('', CONTAS)).toBeNull()
  })
})

describe('opcoesDeModelo', () => {
  test('grupos por executor, na ordem das contas, só com os modelos liberados e sem repetir', () => {
    expect(opcoesDeModelo(CONTAS)).toEqual([
      {
        executor: 'claude',
        rotulo: 'Claude',
        opcoes: [
          { valor: 'claude:opus', rotulo: 'Opus', nota: 'mais forte' },
          { valor: 'claude:sonnet', rotulo: 'Sonnet', nota: 'o de sempre' },
          { valor: 'claude:haiku', rotulo: 'Haiku', nota: 'leve' },
        ],
      },
      {
        executor: 'codex',
        rotulo: 'Codex',
        opcoes: [
          { valor: 'codex:gpt-6.2-sol', rotulo: 'GPT-6.2 Sol', nota: 'o de sempre' },
          { valor: 'codex:gpt-6.2-astra', rotulo: 'GPT-6.2 Astra', nota: 'mais forte' },
        ],
      },
    ])
  })
  test('sem contas, sem grupos', () => {
    expect(opcoesDeModelo([])).toEqual([])
  })
})

describe('rotuloDoModeloEscolhido', () => {
  test('executor e modelo por extenso; modelo sem nome conhecido aparece como veio', () => {
    expect(rotuloDoModeloEscolhido('codex:gpt-6.2-astra')).toBe('Codex · GPT-6.2 Astra')
    expect(rotuloDoModeloEscolhido('agy:gemini-4-neon-high')).toBe('Antigravity · Gemini 4 Neon')
    expect(rotuloDoModeloEscolhido('claude:opus')).toBe('Claude · Opus')
    expect(rotuloDoModeloEscolhido('codex:gpt-9')).toBe('Codex · gpt-9')
    expect(rotuloDoModeloEscolhido('lixo')).toBeNull()
  })
})

describe('situacaoDoModeloEscolhido', () => {
  const AGORA = new Date('2026-12-01T15:00:00Z')
  const VOLTA = new Date('2026-12-01T19:00:00Z')
  const TODAS = new Set(CONTAS.map((c) => c.chave))
  const ver = (valor: string | null, sem = new Map<string, Date>(), declaradas = TODAS) =>
    situacaoDoModeloEscolhido(valor, CONTAS, declaradas, sem, AGORA)

  test('sem escolha → null', () => {
    expect(ver(null)).toBeNull()
  })

  test('sem fila, a chave de API não conta: o modelo só dela fica fora; com a chave na fila, conta', () => {
    const api: ContaLigada = {
      chave: 'fabrica-api',
      executor: 'claude',
      tipo: 'api',
      ordem: 0,
      modeloPadrao: 'sonnet',
      modelos: ['opus', 'sonnet', 'haiku', 'claude-futuro'],
    }
    const contas = [...CONTAS, api]
    const declaradas = new Set(contas.map((c) => c.chave))
    const situacao = (fila: string[]) =>
      situacaoDoModeloEscolhido('claude:claude-futuro', contas, declaradas, new Map(), AGORA, fila)
    expect(situacao([])).toMatchObject({ estado: 'modelo_fora' })
    expect(situacao(['fabrica-api'])).toMatchObject({ estado: 'livre' })
    // sem fila, todas as assinaturas sem cota: sem cota, mesmo com a chave livre
    const sem = new Map([
      ['fabrica', VOLTA],
      ['fabrica-reserva', VOLTA],
    ])
    expect(
      situacaoDoModeloEscolhido('claude:opus', contas, declaradas, sem, AGORA, []),
    ).toMatchObject({ estado: 'sem_cota', voltaEm: VOLTA })
  })

  test('com cota → livre', () => {
    expect(ver('codex:gpt-6.2-astra')).toEqual({
      rotulo: 'Codex · GPT-6.2 Astra',
      estado: 'livre',
      voltaEm: null,
    })
  })

  test('todas as contas do modelo sem cota → espera até a que volta primeiro', () => {
    expect(ver('codex:gpt-6.2-astra', new Map([['fabrica-codex', VOLTA]]))).toMatchObject({
      estado: 'sem_cota',
      voltaEm: VOLTA,
    })
  })

  test('uma das contas Claude com cota → livre', () => {
    expect(ver('claude:opus', new Map([['fabrica', VOLTA]]))?.estado).toBe('livre')
  })

  test('nenhuma conta do executor ligada → desligado', () => {
    expect(ver('agy:gemini-4-neon-high')?.estado).toBe('desligado')
  })

  test('executor ligado sem o modelo na lista → modelo_fora', () => {
    expect(ver('codex:gpt-6-luna')?.estado).toBe('modelo_fora')
  })

  test('ligado, mas nenhum worker o declara → fora_do_ar', () => {
    expect(ver('codex:gpt-6.2-astra', new Map(), new Set(['fabrica']))?.estado).toBe('fora_do_ar')
  })
})

describe('opcoesDaFila', () => {
  const COM_CHAVE = [
    ...CONTAS.map((c) => ({
      ...c,
      rotulo: c.chave === 'fabrica-reserva' ? 'Claude reserva' : 'Claude',
    })),
    {
      chave: 'fabrica-api',
      executor: 'claude' as const,
      tipo: 'api' as const,
      ordem: 9,
      modeloPadrao: 'sonnet',
      modelos: [],
      rotulo: 'Chave de API',
    },
  ]

  test('só as contas do executor, na ordem, com rótulo e tipo', () => {
    expect(opcoesDaFila(COM_CHAVE, 'claude')).toEqual([
      { chave: 'fabrica', rotulo: 'Claude', tipo: 'assinatura' },
      { chave: 'fabrica-reserva', rotulo: 'Claude reserva', tipo: 'assinatura' },
      { chave: 'fabrica-api', rotulo: 'Chave de API', tipo: 'api' },
    ])
    expect(opcoesDaFila(COM_CHAVE, 'codex').map((o) => o.chave)).toEqual(['fabrica-codex'])
  })

  test('com o modelo, tira a assinatura que não o tem; a chave fica', () => {
    expect(opcoesDaFila(COM_CHAVE, 'claude', 'haiku').map((o) => o.chave)).toEqual([
      'fabrica',
      'fabrica-api',
    ])
  })

  test('sem rótulo, a chave aparece pelo nome', () => {
    expect(opcoesDaFila(CONTAS, 'codex')).toEqual([
      { chave: 'fabrica-codex', rotulo: 'fabrica-codex', tipo: 'assinatura' },
    ])
  })
})

describe('modeloMaisForte (D7)', () => {
  test.each([
    ['claude:sonnet', { valor: 'claude:opus', rotulo: 'Opus' }],
    ['claude:haiku', { valor: 'claude:opus', rotulo: 'Opus' }],
    ['codex:gpt-6.2-sol', { valor: 'codex:gpt-6.2-astra', rotulo: 'GPT-6.2 Astra' }],
    ['agy:gemini-4-neon-high', { valor: 'agy:gemini-4-carbon-high', rotulo: 'Gemini 4 Carbon' }],
    // sem modelo registrado: o padrão da implementação (Sonnet)
    [null, { valor: 'claude:opus', rotulo: 'Opus' }],
  ])('%s → %j', (atual, esperado) => {
    expect(modeloMaisForte(atual)).toEqual(esperado)
  })

  test.each(['claude:opus', 'codex:gpt-6.2-astra', 'lixo', 'claude:', 'conteiner:x'])(
    '%s → nenhum mais forte',
    (atual) => {
      expect(modeloMaisForte(atual)).toBeNull()
    },
  )
})

describe('contasDeCadaWorker', () => {
  const w = (id: string, contas: string[], extra: Partial<ContasDeUmWorker> = {}) => ({
    id,
    contas,
    explicita: true,
    compartilha: false,
    ...extra,
  })
  const de = (mapa: Map<string, Set<string>>, id: string) => [...(mapa.get(id) ?? [])]

  test('dois workers de caixa com a mesma conta: os dois têm', () => {
    const r = contasDeCadaWorker([
      w('mac-1', ['fabrica', 'fabrica-codex'], { compartilha: true }),
      w('mac-2', ['fabrica', 'fabrica-codex'], { compartilha: true }),
    ])
    expect(de(r, 'mac-1')).toEqual(['fabrica', 'fabrica-codex'])
    expect(de(r, 'mac-2')).toEqual(['fabrica', 'fabrica-codex'])
  })

  test('dois workers de usuário Unix: a conta repetida fica com o mais antigo', () => {
    const r = contasDeCadaWorker([
      w('of-1', ['fabrica']),
      w('of-2', ['fabrica', 'fabrica-reserva']),
    ])
    expect(de(r, 'of-1')).toEqual(['fabrica'])
    expect(de(r, 'of-2')).toEqual(['fabrica-reserva'])
  })

  test('um de cada: o de caixa tem a conta e não a tira do de usuário', () => {
    const r = contasDeCadaWorker([
      w('mac-1', ['fabrica'], { compartilha: true }),
      w('of-1', ['fabrica']),
      w('of-2', ['fabrica']),
    ])
    expect(de(r, 'mac-1')).toEqual(['fabrica'])
    expect(de(r, 'of-1')).toEqual(['fabrica'])
    expect(de(r, 'of-2')).toEqual([])
  })

  test('worker antigo sem cabeçalho não disputa: perde a conta para quem a declarou', () => {
    const r = contasDeCadaWorker([
      w('antigo', ['fabrica'], { explicita: false }),
      w('of-2', ['fabrica-reserva']),
    ])
    expect(de(r, 'antigo')).toEqual(['fabrica'])
    const disputada = contasDeCadaWorker([
      w('antigo', ['fabrica'], { explicita: false }),
      w('of-2', ['fabrica']),
    ])
    expect(de(disputada, 'antigo')).toEqual([])
    expect(de(disputada, 'of-2')).toEqual(['fabrica'])
  })
})

describe('login vencido: um aviso por conta e dia, resolvido depois de 2 h limpa (I1)', () => {
  // 15:00 UTC = 12:00 em São Paulo
  const AGORA = new Date('2026-12-01T15:00:00.000Z')
  const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)

  test('a chave é a conta e o dia em São Paulo, sem worker e sem minuto', () => {
    expect(chaveDoLoginVencido('fabrica', AGORA)).toBe('login-vencido:fabrica:2026-12-01')
    // 02:59 UTC do dia 2 ainda é dia 1 em São Paulo; 03:00 já é dia 2
    expect(chaveDoLoginVencido('fabrica', new Date('2026-12-02T02:59:00Z'))).toBe(
      'login-vencido:fabrica:2026-12-01',
    )
    expect(chaveDoLoginVencido('fabrica', new Date('2026-12-02T03:00:00Z'))).toBe(
      'login-vencido:fabrica:2026-12-02',
    )
  })

  test('conta vista vencida pela primeira vez: avisa e marca', () => {
    const p = passosDoLoginVencido([{ chave: 'a', vistoVencidoEm: null }], ['a'], AGORA)
    expect(p).toEqual({ avisar: ['a'], marcar: ['a'], talvezResolver: [] })
  })

  test('já vista hoje: não avisa de novo; só remarca passado 1 min', () => {
    const contas = [{ chave: 'a', vistoVencidoEm: min(-0.5) }]
    expect(passosDoLoginVencido(contas, ['a'], AGORA)).toEqual({
      avisar: [],
      marcar: [],
      talvezResolver: [],
    })
    const antiga = [{ chave: 'a', vistoVencidoEm: min(-30) }]
    expect(passosDoLoginVencido(antiga, ['a'], AGORA)).toEqual({
      avisar: [],
      marcar: ['a'],
      talvezResolver: [],
    })
  })

  test('vista ontem e ainda vencida hoje: avisa de novo', () => {
    const contas = [{ chave: 'a', vistoVencidoEm: new Date('2026-12-02T02:59:00Z') }]
    const p = passosDoLoginVencido(contas, ['a'], new Date('2026-12-02T03:00:30Z'))
    expect(p.avisar).toEqual(['a'])
    expect(p.marcar).toEqual(['a'])
  })

  test('fora do cabeçalho: só depois de 2 h sem ninguém ver vira candidata a resolver', () => {
    const contas = [
      { chave: 'quase', vistoVencidoEm: new Date(AGORA.getTime() - LOGIN_LIMPO_MS + 1) },
      { chave: 'limpa', vistoVencidoEm: new Date(AGORA.getTime() - LOGIN_LIMPO_MS) },
      { chave: 'nunca', vistoVencidoEm: null },
      { chave: 'declarada', vistoVencidoEm: min(-500) },
    ]
    const p = passosDoLoginVencido(contas, ['declarada'], AGORA)
    expect(p.talvezResolver).toEqual([contas[1]])
    expect(p.avisar).toEqual([])
    expect(p.marcar).toEqual(['declarada'])
  })

  test('título: rótulo da conta, nome do executor quando o rótulo não diz, e "chave" na conta de API', () => {
    expect(
      tituloDoLoginVencido({ rotulo: 'Claude reserva', executor: 'claude', tipo: 'assinatura' }),
    ).toBe('Login vencido na conta Claude reserva')
    expect(
      tituloDoLoginVencido({ rotulo: 'Principal', executor: 'codex', tipo: 'assinatura' }),
    ).toBe('Login do Codex vencido na conta Principal')
    expect(tituloDoLoginVencido({ rotulo: 'Oficina', executor: 'agy', tipo: 'assinatura' })).toBe(
      'Login do Antigravity vencido na conta Oficina',
    )
    expect(tituloDoLoginVencido({ rotulo: 'Claude API', executor: 'claude', tipo: 'api' })).toBe(
      'Chave de API recusada na conta Claude API',
    )
  })
})
