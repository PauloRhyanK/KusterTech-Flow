import { describe, expect, it, test } from 'vitest'
import { criticaDoPrototipo, planoDoPrototipo } from './__fixtures__/plano-mestre'
import type { PlanoMestreProposto } from './contrato'
import { MAX_DESCRICAO } from './model'
import {
  achadosDaRevisao,
  chaveDoAchado,
  decisoesHerdadas,
  demandasCitadas,
  AVISO_DAS_FALHAS_DO_CRITICO,
  AVISO_DAS_FALHAS_DO_PLANO,
  AVISO_DAS_INVALIDAS,
  AVISO_DO_BLOQUEADOR_NA_TERCEIRA,
  baseDoPainel,
  estadoDepoisDaCritica,
  filhasDaAprovacao,
  liberacoes,
  seguradaPor,
  andamentoDaFilha,
  rotuloDaPendenciaNoPlano,
  type FilhaNaFoto,
  mensagemDaCritica,
  placar,
  podeAprovarPlanoMestre,
  rodadasDoPlano,
  type AchadoNaTela,
  type BaseDoPainel,
  hashDoPlanoMestre,
  mesmaBase,
  ordemTopologica,
  problemaDaUma,
  resumoDoPlanoMestre,
  rotuloDaLiberacao,
  telasSemDesenho,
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

  it('telasSemDesenho: as telas das demandas sem desenho aprovado (a regra da validação)', () => {
    expect(telasSemDesenho(prototipo(), ctx())).toEqual([])
    const aprovadas = new Map([[T[0], 'v0']])
    expect(telasSemDesenho(prototipo(), ctx({ telasAprovadas: aprovadas }))).toEqual(
      [...prototipo().demandas.flatMap((d) => d.telas)].filter((t) => t !== T[0]).sort(),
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

  it('validada sem crítica → criticar_plano', () => {
    const r = { id: 'r1', estado: 'validada', critica: null }
    expect(vezDoPlanoMestre(foto({ estado: 'em_critica', revisao: r }), AGORA)).toEqual({
      tipo: 'criticar_plano',
      revisaoId: 'r1',
    })
  })

  it('alta na rodada 1 → consolidar ajuste_do_critico', () => {
    const r = { id: 'r1', estado: 'validada', critica: 'ajustar' as const }
    expect(
      vezDoPlanoMestre(foto({ estado: 'em_critica', revisao: r, rodadasSemODono: 1 }), AGORA),
    ).toEqual({ tipo: 'consolidar', motivo: 'ajuste_do_critico' })
  })

  it('alta na rodada 3 → aviso uma vez', () => {
    const r = { id: 'r3', estado: 'validada', critica: 'ajustar' as const }
    const f = foto({
      estado: 'em_critica',
      revisao: r,
      rodadasSemODono: 3,
      ultimoTurno: { falhou: false, em: antes(5), tentarDepoisDe: null },
    })
    expect(vezDoPlanoMestre(f, AGORA)).toEqual({
      tipo: 'avisar_dono',
      texto: AVISO_DO_BLOQUEADOR_NA_TERCEIRA,
    })
    expect(vezDoPlanoMestre({ ...f, ultimoAvisoEm: antes(1) }, AGORA)).toBeNull()
  })

  it('pedido do dono depois da rodada 3 → consolidar pedido_do_dono', () => {
    const r = { id: 'r3', estado: 'validada', critica: 'ajustar' as const }
    expect(
      vezDoPlanoMestre(
        foto({ estado: 'em_critica', revisao: r, rodadasSemODono: 0, pedidoDoDono: true }),
        AGORA,
      ),
    ).toEqual({ tipo: 'consolidar', motivo: 'pedido_do_dono' })
  })

  it('crítica aprovada (criticada) → null', () => {
    const r = { id: 'r1', estado: 'criticada', critica: 'aprovado' as const }
    expect(vezDoPlanoMestre(foto({ estado: 'em_critica', revisao: r }), AGORA)).toBeNull()
  })

  it('três falhas seguidas do crítico → aviso do crítico', () => {
    const r = { id: 'r1', estado: 'validada', critica: null }
    const f = foto({
      estado: 'em_critica',
      revisao: r,
      ultimoTurno: { falhou: true, em: antes(5), tentarDepoisDe: null },
      falhasSeguidas: 3,
      falhouOCritico: true,
    })
    expect(vezDoPlanoMestre(f, AGORA)).toEqual({
      tipo: 'avisar_dono',
      texto: AVISO_DAS_FALHAS_DO_CRITICO,
    })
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

describe('achados do crítico', () => {
  const EM = new Date('2026-12-01T15:00:00.000Z')

  it('alta vira bloqueador com corrigir e discordar', () => {
    const [a] = achadosDaRevisao(criticaDoPrototipo(), [])
    expect(a).toEqual({
      indice: 0,
      classe: 'bloqueador',
      gravidade: 'alta',
      titulo: 'Qualquer usuário do Flow vê os pacientes.',
      detalhe: 'A demanda 3 não diz quem pode abrir o painel. É dado de saúde.',
      texto:
        'Novo: Qualquer usuário do Flow vê os pacientes. A demanda 3 não diz quem pode abrir o painel. É dado de saúde.',
      decisao: null,
      acoes: ['corrigir', 'discordar'],
    })
  })

  it('media vira importante com corrigir e aceitar como risco', () => {
    const a = achadosDaRevisao(criticaDoPrototipo(), [])[1]!
    expect(a).toMatchObject({
      classe: 'importante',
      titulo: 'Sem limite de pedidos por celular.',
      detalhe: 'Alguém pode encher a agenda de pedidos falsos.',
      acoes: ['corrigir', 'aceitar_risco'],
    })
  })

  it('baixa vira sugestão sem ações', () => {
    const a = achadosDaRevisao(criticaDoPrototipo(), [])[3]!
    expect(a).toMatchObject({
      classe: 'sugestao',
      titulo: 'Mostrar o endereço da clínica na tela 3.',
      detalhe: '',
      acoes: [],
    })
  })

  it('decisão gravada aparece no achado', () => {
    const d = {
      indice: 1,
      acao: 'aceitar_risco' as const,
      nota: 'Vale o risco.',
      por: 'u1',
      em: EM,
    }
    const a = achadosDaRevisao(criticaDoPrototipo(), [d])
    expect(a[1]!.decisao).toEqual({
      acao: 'aceitar_risco',
      nota: 'Vale o risco.',
      por: 'u1',
      em: EM,
    })
    expect(a[0]!.decisao).toBeNull()
  })

  it('crítica fora do contrato não tem achados', () => {
    expect(achadosDaRevisao(null, [])).toEqual([])
    expect(achadosDaRevisao({ achados: 'x' }, [])).toEqual([])
  })

  it('placar do protótipo → 1/2/3', () => {
    expect(placar(achadosDaRevisao(criticaDoPrototipo(), []))).toEqual({
      bloqueadores: 1,
      importantes: 2,
      sugestoes: 3,
    })
  })

  it('mensagem da crítica no singular e no plural', () => {
    expect(mensagemDaCritica({ bloqueadores: 1, importantes: 2, sugestoes: 3 })).toBe(
      'O crítico revisou o plano: 1 bloqueador, 2 importantes, 3 sugestões.',
    )
    expect(mensagemDaCritica({ bloqueadores: 0, importantes: 1, sugestoes: 1 })).toBe(
      'O crítico revisou o plano: nenhum bloqueador, 1 importante, 1 sugestão.',
    )
    expect(mensagemDaCritica({ bloqueadores: 0, importantes: 0, sugestoes: 0 })).toBe(
      'O crítico revisou o plano: nenhum bloqueador, nada para você decidir.',
    )
  })
})

describe('rodadasDoPlano', () => {
  const critica = (altas: number) => ({
    veredito: 'ajustar',
    achados: Array.from({ length: altas }, (_, i) => ({ gravidade: 'alta', texto: `B${i}.` })),
    resumo: '',
  })

  it('os três textos do protótipo', () => {
    expect(
      rodadasDoPlano([
        { numero: 1, rodada: 1, motivo: 'inicio', critica: critica(2), estado: 'substituida' },
        {
          numero: 2,
          rodada: 2,
          motivo: 'ajuste_do_critico',
          critica: critica(1),
          estado: 'validada',
        },
      ]),
    ).toEqual([
      { rodada: 1, texto: '2 bloqueadores · resolvidos', atual: false },
      { rodada: 2, texto: '1 bloqueador novo', atual: true },
      { rodada: 3, texto: 'última antes de você', atual: false },
    ])
  })

  it('conta só desde o último pedido do dono e mostra a crítica que falta', () => {
    expect(
      rodadasDoPlano([
        { numero: 1, rodada: 1, motivo: 'inicio', critica: critica(1), estado: 'substituida' },
        {
          numero: 2,
          rodada: 2,
          motivo: 'ajuste_do_critico',
          critica: critica(1),
          estado: 'substituida',
        },
        { numero: 3, rodada: 1, motivo: 'pedido_do_dono', critica: null, estado: 'validada' },
      ]),
    ).toEqual([
      { rodada: 1, texto: 'o crítico está revisando', atual: true },
      { rodada: 2, texto: 'se precisar', atual: false },
      { rodada: 3, texto: 'última antes de você', atual: false },
    ])
  })

  it('inválida no meio fica na mesma rodada; sem bloqueador diz isso', () => {
    expect(
      rodadasDoPlano([
        { numero: 1, rodada: 1, motivo: 'inicio', critica: null, estado: 'substituida' },
        {
          numero: 2,
          rodada: 1,
          motivo: 'plano_invalido',
          critica: critica(0),
          estado: 'criticada',
        },
      ])[0],
    ).toEqual({ rodada: 1, texto: 'nenhum bloqueador', atual: true })
  })
})

describe('estadoDepoisDaCritica', () => {
  const achados = (d: Partial<Record<number, AchadoNaTela['decisao']>> = {}) =>
    achadosDaRevisao(
      criticaDoPrototipo(),
      Object.entries(d).map(([i, x]) => ({ indice: Number(i), ...x! })),
    )
  const dec = (acao: 'aceitar_risco' | 'corrigir' | 'discordar') => ({
    acao,
    nota: null,
    por: 'u1',
    em: new Date(0),
  })

  it('bloqueador antes da 3ª rodada: o consolidar refaz sozinho', () => {
    expect(estadoDepoisDaCritica({ achados: achados(), rodadasSemODono: 2 })).toEqual({
      estado: 'em_critica',
      aviso: null,
    })
  })

  it('bloqueador na 3ª rodada: espera o dono com o aviso', () => {
    expect(estadoDepoisDaCritica({ achados: achados(), rodadasSemODono: 3 })).toEqual({
      estado: 'espera_o_dono',
      aviso: AVISO_DO_BLOQUEADOR_NA_TERCEIRA,
    })
  })

  it('bloqueador discordado e importante sem decisão: espera o dono sem aviso', () => {
    expect(
      estadoDepoisDaCritica({ achados: achados({ 0: dec('discordar') }), rodadasSemODono: 1 }),
    ).toEqual({ estado: 'espera_o_dono', aviso: null })
  })

  it('tudo decidido: pronto; sugestões não travam', () => {
    const a = achados({ 0: dec('discordar'), 1: dec('aceitar_risco'), 2: dec('aceitar_risco') })
    expect(estadoDepoisDaCritica({ achados: a, rodadasSemODono: 1 })).toEqual({
      estado: 'pronto',
      aviso: null,
    })
  })
})

describe('podeAprovarPlanoMestre', () => {
  const BASE: BaseDoPainel = { decisoes: ['d1'], telas: ['v1'], pendencias: [] }
  const dec = (acao: 'aceitar_risco' | 'corrigir' | 'discordar') => ({
    acao,
    nota: null,
    por: 'u1',
    em: new Date(0),
  })
  const tudoDecidido = () =>
    achadosDaRevisao(criticaDoPrototipo(), [
      { indice: 0, ...dec('discordar') },
      { indice: 1, ...dec('aceitar_risco') },
      { indice: 2, ...dec('aceitar_risco') },
    ])
  const e = (o: Partial<Parameters<typeof podeAprovarPlanoMestre>[0]> = {}) => ({
    plano: { estado: 'pronto' as const },
    revisao: { estado: 'criticada', hash: 'h', base: BASE },
    ultima: true,
    baseAgora: { decisoes: ['d1'], telas: ['v1'], pendencias: [] },
    achados: tudoDecidido(),
    turnoEmCurso: false,
    moduloFabrica: true,
    motorV2: true,
    ...o,
  })
  const motivo = (o: Partial<Parameters<typeof podeAprovarPlanoMestre>[0]>) => {
    const r = podeAprovarPlanoMestre(e(o))
    return r.ok ? null : r.motivo
  }

  it('tudo decidido → ok', () => {
    expect(podeAprovarPlanoMestre(e())).toEqual({ ok: true })
  })

  it('o crítico ainda não revisou', () => {
    expect(motivo({ revisao: { estado: 'validada', hash: 'h', base: BASE }, achados: [] })).toBe(
      'O crítico ainda não revisou esta versão.',
    )
    expect(motivo({ revisao: null })).toBe('O crítico ainda não revisou esta versão.')
    expect(motivo({ ultima: false })).toBe('O crítico ainda não revisou esta versão.')
  })

  it('bloqueador aberto', () => {
    const achados = achadosDaRevisao(criticaDoPrototipo(), [
      { indice: 1, ...dec('aceitar_risco') },
      { indice: 2, ...dec('aceitar_risco') },
    ])
    expect(motivo({ revisao: { estado: 'validada', hash: 'h', base: BASE }, achados })).toBe(
      'Há um bloqueador aberto.',
    )
  })

  it('corrigir não vale como decisão enquanto não há revisão nova', () => {
    const achados = achadosDaRevisao(criticaDoPrototipo(), [
      { indice: 0, ...dec('discordar') },
      { indice: 1, ...dec('corrigir') },
      { indice: 2, ...dec('aceitar_risco') },
    ])
    expect(motivo({ achados })).toBe('Decida os importantes: corrigir ou aceitar como risco.')
  })

  it('importante sem decisão', () => {
    const achados = achadosDaRevisao(criticaDoPrototipo(), [{ indice: 0, ...dec('discordar') }])
    expect(motivo({ achados })).toBe('Decida os importantes: corrigir ou aceitar como risco.')
  })

  it('o painel mudou', () => {
    expect(motivo({ baseAgora: { decisoes: ['d1', 'd2'], telas: ['v1'], pendencias: [] } })).toBe(
      'O painel mudou depois desta versão; consolide de novo.',
    )
  })

  it('turno em curso', () => {
    expect(motivo({ turnoEmCurso: true })).toBe('Espere o parceiro terminar.')
  })

  it('já aprovado', () => {
    expect(motivo({ plano: { estado: 'aprovado' } })).toBe('Este plano já foi aprovado.')
  })

  it('só aprova o plano pronto: cada outro estado recusa', () => {
    for (const estado of ['em_critica', 'consolidando'] as const) {
      expect(motivo({ plano: { estado } })).toBe('O parceiro ainda vai refazer o plano.')
    }
    for (const estado of ['cancelado', 'uma_demanda', 'espera_o_dono'] as const) {
      expect(motivo({ plano: { estado } })).toBe('Este plano não está pronto para aprovar.')
    }
  })

  it('sem a Fábrica 2.0', () => {
    expect(motivo({ moduloFabrica: false })).toBe('Ligue a Fábrica 2.0 neste projeto para aprovar.')
    expect(motivo({ motorV2: false })).toBe('Ligue a Fábrica 2.0 neste projeto para aprovar.')
  })
})

describe('decisões herdadas entre versões', () => {
  const v1 = prototipo()
  const achados = (texto: string, gravidade: 'alta' | 'media' | 'baixa' = 'alta') =>
    achadosDaRevisao({ veredito: 'ajustar', resumo: '', achados: [{ gravidade, texto }] }, [])
  const anterior = (
    o: Partial<Parameters<typeof decisoesHerdadas>[0]['anteriores'][number]> = {},
  ) => ({
    revisao: 1,
    texto:
      'Novo: Qualquer usuário do Flow vê os pacientes. A demanda 3 não diz quem abre o painel.',
    gravidade: 'alta' as const,
    acao: 'discordar' as const,
    conteudo: v1,
    ...o,
  })

  it('chave do achado: título sem Novo/Persiste, caixa, acento e pontuação', () => {
    expect(chaveDoAchado('Persiste: Qualquer usuário do Flow vê os pacientes! Detalhe.')).toBe(
      chaveDoAchado('Novo: qualquer usuario do flow ve os pacientes.'),
    )
    expect(chaveDoAchado('Ordenar o painel.')).not.toBe(chaveDoAchado('Ordenar a agenda.'))
  })

  it('demandas citadas: d3 e "demanda 3"', () => {
    expect(demandasCitadas('A demanda 3 não diz. Ver d1 e D2.')).toEqual(['d1', 'd2', 'd3'])
    expect(demandasCitadas('Sem demanda.')).toEqual([])
  })

  it('discordado e repetido com a mesma gravidade: herda com a nota da versão', () => {
    const a = achados(
      'Persiste: Qualquer usuário do Flow vê os pacientes. A demanda 3 ainda não diz.',
    )
    expect(
      decisoesHerdadas({ achados: a, anteriores: [anterior()], conteudoNovo: prototipo() }),
    ).toEqual([{ indice: 0, acao: 'discordar', nota: 'Decisão mantida da versão 1.' }])
  })

  it('aceito como risco e repetido mais leve herda; mais grave não', () => {
    const aceito = anterior({ gravidade: 'media', acao: 'aceitar_risco' })
    const texto = 'Qualquer usuário do Flow vê os pacientes. Ainda.'
    expect(
      decisoesHerdadas({
        achados: achados(texto, 'baixa'),
        anteriores: [aceito],
        conteudoNovo: v1,
      }),
    ).toHaveLength(0) // sugestão não tem ação: nada a herdar
    expect(
      decisoesHerdadas({
        achados: achados(texto, 'media'),
        anteriores: [aceito],
        conteudoNovo: v1,
      }),
    ).toEqual([{ indice: 0, acao: 'aceitar_risco', nota: 'Decisão mantida da versão 1.' }])
    expect(
      decisoesHerdadas({ achados: achados(texto, 'alta'), anteriores: [aceito], conteudoNovo: v1 }),
    ).toEqual([])
  })

  it('corrigir não é herdado', () => {
    const a = achados('Qualquer usuário do Flow vê os pacientes.')
    expect(
      decisoesHerdadas({
        achados: a,
        anteriores: [anterior({ acao: 'corrigir' })],
        conteudoNovo: v1,
      }),
    ).toEqual([])
  })

  it('a demanda citada mudou entre as versões: não herda', () => {
    const mudado = mudar((p) => (p.demandas[2]!.criterios = ['Só a recepção vê o painel.']))
    const a = achados('Qualquer usuário do Flow vê os pacientes. A demanda 3 ainda não diz.')
    expect(
      decisoesHerdadas({ achados: a, anteriores: [anterior()], conteudoNovo: mudado }),
    ).toEqual([])
    // outra demanda mudou: a citada (d3) é a mesma, herda
    const outra = mudar((p) => (p.demandas[0]!.objetivo = 'Outro objetivo.'))
    expect(
      decisoesHerdadas({ achados: a, anteriores: [anterior()], conteudoNovo: outra }),
    ).toHaveLength(1)
  })

  it('vale a decisão mais nova do mesmo achado', () => {
    const a = achados('Qualquer usuário do Flow vê os pacientes.')
    const r = decisoesHerdadas({
      achados: a,
      anteriores: [
        anterior(),
        anterior({ revisao: 2, texto: 'Qualquer usuário do Flow vê os pacientes.' }),
      ],
      conteudoNovo: v1,
    })
    expect(r).toEqual([{ indice: 0, acao: 'discordar', nota: 'Decisão mantida da versão 2.' }])
  })
})

// ---------------------------------------------------------------- aprovação e liberação (E14a)

describe('filhasDaAprovacao', () => {
  const entrada = (o: Partial<Parameters<typeof filhasDaAprovacao>[0]> = {}) => ({
    plano: prototipo(),
    tituloDaIdeia: 'Agenda online',
    pedidoDoCliente: false,
    nivelDaIdeia: 'aprovar_desenho' as const,
    decisoesAprovadas: ['Paciente marca pelo celular.'],
    materiais: ['Caderno da recepção'],
    riscosAceitos: [],
    pendenciasAbertas: [{ id: PENDENCIA, texto: 'WhatsApp ou e-mail?' }],
    ...o,
  })

  it('protótipo: d1 liberada, d2 e d3 dependem de d1, d4 de d2 e d3 e aguarda a pendência', () => {
    const f = filhasDaAprovacao(entrada())
    expect(f.map((x) => [x.chave, x.ordem, x.dependeDe, x.liberadaNaAprovacao])).toEqual([
      ['d1', 1, [], true],
      ['d2', 2, ['d1'], false],
      ['d3', 3, ['d1'], false],
      ['d4', 4, ['d2', 'd3'], false],
    ])
    expect(f[3]!.aguarda).toEqual([PENDENCIA])
    expect(f[0]!.escopo).toEqual({ repositorios: [REPO], toca: prototipo().demandas[0]!.toca })
    expect(f[0]!.criterios).toHaveLength(3)
  })

  it('d1 que espera uma pendência aberta não nasce liberada', () => {
    const plano = mudar((p) => (p.demandas[0]!.aguarda = [PENDENCIA]))
    expect(filhasDaAprovacao(entrada({ plano }))[0]!.liberadaNaAprovacao).toBe(false)
  })

  it('ideia sem cliente → vai_sozinho em todas', () => {
    expect(new Set(filhasDaAprovacao(entrada()).map((f) => f.nivel))).toEqual(
      new Set(['vai_sozinho']),
    )
  })

  it('pedido de cliente → nível da ideia em todas', () => {
    const f = filhasDaAprovacao(entrada({ pedidoDoCliente: true }))
    expect(new Set(f.map((x) => x.nivel))).toEqual(new Set(['aprovar_desenho']))
  })

  it('descrição leva critérios, fora do escopo e riscos aceitos e respeita MAX_DESCRICAO', () => {
    const f = filhasDaAprovacao(entrada({ riscosAceitos: ['Sem limite de pedidos por celular.'] }))
    const d1 = f[0]!.descricao
    expect(d1).toMatch(/^Parte 1 de 4 do plano mestre "Agenda online"\./)
    expect(d1).toContain('Objetivo: A agenda guarda os horários e mostra os livres.')
    expect(d1).toContain('Critérios de aceite:\n- Horário marcado some da lista na hora.')
    expect(d1).toContain('Fora do escopo:\n- Pagamento da consulta.')
    expect(d1).toContain('Decisões aprovadas no Estúdio:\n- Paciente marca pelo celular.')
    expect(d1).toMatch(/Riscos aceitos pelo dono:\n- Sem limite de pedidos por celular\.$/)
    expect(f[1]!.descricao).not.toContain('Fora do escopo')
    // a pendência da d4 vai na descrição dela, não na das outras
    expect(f[3]!.descricao).toContain('Ficou em aberto:\n- WhatsApp ou e-mail?')
    expect(d1).not.toContain('WhatsApp')

    const longas = filhasDaAprovacao(
      entrada({
        decisoesAprovadas: Array.from({ length: 200 }, (_, i) => `Decisão longa número ${i}.`),
        riscosAceitos: ['Risco que precisa ficar.'],
      }),
    )
    for (const x of longas) {
      expect(x.descricao.length).toBeLessThanOrEqual(MAX_DESCRICAO)
      expect(x.descricao).toContain('Critérios de aceite:')
      expect(x.descricao).toMatch(/Risco que precisa ficar\.$/)
    }
  })

  it('temTela quando há telas', () => {
    const f = filhasDaAprovacao(entrada())
    expect(f.map((x) => x.temTela)).toEqual([false, true, true, false])
    expect(f[1]!.telas).toEqual([T[0], T[1], T[2]])
  })
})

describe('liberacoes', () => {
  const t = (n: number) => new Date(Date.UTC(2026, 11, 1, 12, n))
  const filha = (o: Partial<FilhaNaFoto> & { id: string; ordem: number }): FilhaNaFoto => ({
    liberadaEm: null,
    encerrada: null,
    noArEm: null,
    dependeDe: [],
    aguardaDecisao: [],
    ...o,
  })
  const prototipoNaFoto = (o: Record<string, Partial<FilhaNaFoto>> = {}): FilhaNaFoto[] => [
    filha({ id: 'f1', ordem: 1, liberadaEm: t(0), ...o.f1 }),
    filha({ id: 'f2', ordem: 2, dependeDe: ['f1'], ...o.f2 }),
    filha({ id: 'f3', ordem: 3, dependeDe: ['f1'], ...o.f3 }),
    filha({
      id: 'f4',
      ordem: 4,
      dependeDe: ['f2', 'f3'],
      aguardaDecisao: [PENDENCIA],
      ...o.f4,
    }),
  ]
  const nenhuma = new Set<string>()

  it('dependência que o dono deixou para trás (descontada) conta como cumprida (Ruling 24)', () => {
    const filhas = [
      filha({ id: 'f1', ordem: 1, liberadaEm: t(0), encerrada: 'descartada' }),
      filha({ id: 'f2', ordem: 2, dependeDe: ['f1'] }),
      filha({ id: 'f3', ordem: 3, dependeDe: ['f1', 'f2'] }),
    ]
    // sem o desconto, nada libera (a anterior morreu)
    expect(liberacoes(filhas, nenhuma)).toEqual([])
    expect(liberacoes(filhas, nenhuma, new Set(['f1']))).toEqual([
      { id: 'f2', dependencias: [], pendencias: [], seguiuSem: ['f1'] },
    ])
    // a f3 ainda espera a f2 ir ao ar; com ela no ar, libera citando as duas coisas
    const f2NoAr = filhas.map((f) => (f.id === 'f2' ? { ...f, liberadaEm: t(1), noArEm: t(5) } : f))
    expect(liberacoes(f2NoAr, nenhuma, new Set(['f1']))).toEqual([
      {
        id: 'f3',
        dependencias: [{ demandaId: 'f2', noArEm: t(5) }],
        pendencias: [],
        seguiuSem: ['f1'],
      },
    ])
  })

  it('d1 no ar libera d2 e d3', () => {
    const r = liberacoes(prototipoNaFoto({ f1: { noArEm: t(5) } }), new Set([PENDENCIA]))
    expect(r).toEqual([
      { id: 'f2', dependencias: [{ demandaId: 'f1', noArEm: t(5) }], pendencias: [] },
      { id: 'f3', dependencias: [{ demandaId: 'f1', noArEm: t(5) }], pendencias: [] },
    ])
  })

  it('d2 no ar e d3 não → d4 não', () => {
    const r = liberacoes(
      prototipoNaFoto({
        f1: { noArEm: t(5) },
        f2: { liberadaEm: t(6), noArEm: t(9) },
        f3: { liberadaEm: t(6) },
      }),
      nenhuma,
    )
    expect(r).toEqual([])
  })

  it('d2 e d3 no ar mas pendência aberta → d4 não; resolvida → d4 sim', () => {
    const foto = prototipoNaFoto({
      f1: { noArEm: t(5) },
      f2: { liberadaEm: t(6), noArEm: t(9) },
      f3: { liberadaEm: t(6), noArEm: t(8) },
    })
    expect(liberacoes(foto, new Set([PENDENCIA]))).toEqual([])
    expect(liberacoes(foto, nenhuma)).toEqual([
      {
        id: 'f4',
        dependencias: [
          { demandaId: 'f2', noArEm: t(9) },
          { demandaId: 'f3', noArEm: t(8) },
        ],
        pendencias: [PENDENCIA],
      },
    ])
  })

  it('já liberada não volta', () => {
    const r = liberacoes(
      prototipoNaFoto({ f1: { noArEm: t(5) }, f2: { liberadaEm: t(6) }, f3: { liberadaEm: t(6) } }),
      nenhuma,
    )
    expect(r).toEqual([])
  })

  it('encerrada não é liberada', () => {
    const r = liberacoes(
      prototipoNaFoto({ f1: { noArEm: t(5) }, f2: { encerrada: 'cancelada' } }),
      nenhuma,
    )
    expect(r.map((x) => x.id)).toEqual(['f3'])
  })

  it('dependência que não está na foto segura', () => {
    expect(liberacoes([filha({ id: 'f2', ordem: 2, dependeDe: ['sumiu'] })], nenhuma)).toEqual([])
  })
})

describe('seguradaPor', () => {
  const t = new Date(Date.UTC(2026, 11, 1, 12))
  const base = (o: Partial<FilhaNaFoto>[] = []): FilhaNaFoto[] =>
    [
      {
        id: 'f1',
        ordem: 1,
        liberadaEm: t,
        encerrada: null,
        noArEm: null,
        dependeDe: [],
        aguardaDecisao: [],
      },
      {
        id: 'f2',
        ordem: 2,
        liberadaEm: null,
        encerrada: null,
        noArEm: null,
        dependeDe: ['f1'],
        aguardaDecisao: [],
      },
      {
        id: 'f3',
        ordem: 3,
        liberadaEm: null,
        encerrada: null,
        noArEm: null,
        dependeDe: ['f1', 'f2'],
        aguardaDecisao: [PENDENCIA],
      },
    ].map((f, i) => ({ ...f, ...o[i] }))

  it('dependência encerrada sem ir ao ar → encerrada_sem_ar', () => {
    const fs = base([{ encerrada: 'cancelada' }])
    expect(seguradaPor(fs[1]!, fs, new Set())).toEqual({ tipo: 'encerrada_sem_ar', ordem: 1 })
  })

  it('esperando as anteriores → dependencia com as ordens que faltam', () => {
    const fs = base()
    expect(seguradaPor(fs[2]!, fs, new Set())).toEqual({ tipo: 'dependencia', ordem: [1, 2] })
  })

  it('anteriores no ar e pendência aberta → pendencia', () => {
    const fs = base([{ noArEm: t }, { noArEm: t, liberadaEm: t }])
    expect(seguradaPor(fs[2]!, fs, new Set([PENDENCIA]))).toEqual({
      tipo: 'pendencia',
      ids: [PENDENCIA],
    })
    expect(seguradaPor(fs[2]!, fs, new Set())).toBeNull()
  })

  it('liberada ou encerrada não está segura', () => {
    const fs = base([{}, { liberadaEm: t }, { encerrada: 'cancelada' }])
    expect(seguradaPor(fs[1]!, fs, new Set())).toBeNull()
    expect(seguradaPor(fs[2]!, fs, new Set([PENDENCIA]))).toBeNull()
  })
})

describe('andamentoDaFilha e rotuloDaPendenciaNoPlano (E14b)', () => {
  const t = new Date(Date.UTC(2026, 11, 1, 12))
  const f = (o: Partial<FilhaNaFoto> & { id: string; ordem: number }): FilhaNaFoto => ({
    liberadaEm: null,
    encerrada: null,
    noArEm: null,
    dependeDe: [],
    aguardaDecisao: [],
    ...o,
  })
  const textos = new Map([[PENDENCIA, 'WhatsApp ou e-mail?']])

  test('no ar, na Fábrica, depois das anteriores, espera pendência e espera você', () => {
    const fs = [
      f({ id: 'f1', ordem: 1, liberadaEm: t, noArEm: t }),
      f({ id: 'f2', ordem: 2, liberadaEm: t, dependeDe: ['f1'] }),
      f({ id: 'f3', ordem: 3, dependeDe: ['f2'] }),
      f({ id: 'f4', ordem: 4, dependeDe: ['f1'], aguardaDecisao: [PENDENCIA] }),
    ]
    const abertas = new Set([PENDENCIA])
    expect(fs.map((x) => andamentoDaFilha(x, fs, abertas, textos))).toEqual([
      { tipo: 'no_ar', rotulo: 'No ar' },
      { tipo: 'na_fabrica', rotulo: 'Na Fábrica' },
      { tipo: 'esperando', rotulo: 'Depois da 2 no ar' },
      { tipo: 'espera_pendencia', rotulo: 'Espera: WhatsApp ou e-mail?' },
    ])
  })

  test('anterior encerrada sem ir ao ar → espera você; a própria encerrada → encerrada', () => {
    const fs = [
      f({ id: 'f1', ordem: 1, liberadaEm: t, encerrada: 'cancelada' }),
      f({ id: 'f2', ordem: 2, dependeDe: ['f1'] }),
    ]
    expect(andamentoDaFilha(fs[1]!, fs, new Set(), textos)).toEqual({
      tipo: 'espera_voce',
      rotulo: 'Espera você: a demanda 1 foi encerrada sem ir ao ar',
    })
    expect(andamentoDaFilha(fs[0]!, fs, new Set(), textos)).toEqual({
      tipo: 'encerrada',
      rotulo: 'Encerrada sem ir ao ar',
    })
  })

  test('pendência que segura filhas: "bloqueia a demanda 4 do plano"', () => {
    expect(rotuloDaPendenciaNoPlano([4])).toBe('bloqueia a demanda 4 do plano')
    expect(rotuloDaPendenciaNoPlano([4, 2])).toBe('bloqueia as demandas 2 e 4 do plano')
    expect(rotuloDaPendenciaNoPlano([])).toBeNull()
  })
})
