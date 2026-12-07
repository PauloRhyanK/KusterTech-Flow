import { describe, expect, test } from 'vitest'
import type { AndamentoDaFilha } from './plano-mestre'
import {
  contadores,
  grupoDaFeature,
  montarFilha,
  organizarFeatures,
  resumirFeature,
  situacaoDaFilha,
  type DemandaDaVisao,
  type FeatureDaVisao,
  type FilhaDaVisao,
  type SituacaoDaFilha,
} from './visao'

const AGORA = new Date('2026-12-10T15:00:00.000Z')
const dias = (n: number) => new Date(AGORA.getTime() - n * 86_400_000)

const NA_FABRICA: AndamentoDaFilha = { tipo: 'na_fabrica', rotulo: 'Na Fábrica' }
const ESPERANDO: AndamentoDaFilha = { tipo: 'esperando', rotulo: 'Depois da 3 no ar' }

function demanda(p: Partial<DemandaDaVisao> = {}): DemandaDaVisao {
  return {
    id: 'd-1',
    titulo: 'Filtros combinados',
    ordem: 1,
    liberadaEm: dias(3),
    encerrada: null,
    noArEm: null,
    espera: null,
    esperaMotivo: null,
    esperaDesde: null,
    atualizadaEm: dias(1),
    falhasDoTeste: 0,
    etapaRotulo: 'Desenvolvimento',
    ...p,
  }
}

function filha(situacao: SituacaoDaFilha, p: Partial<FilhaDaVisao> = {}): FilhaDaVisao {
  return {
    id: `f-${p.ordem ?? 1}`,
    ordem: 1,
    titulo: 'Uma demanda',
    href: '/demandas/x',
    situacao,
    detalhe: null,
    desde: null,
    ...p,
  }
}

function feature(filhas: FilhaDaVisao[]): FeatureDaVisao {
  return {
    planoId: 'p-1',
    ideiaId: 'i-1',
    etapa: null,
    titulo: 'Busca com IA',
    projeto: 'KusterTech Flow',
    aprovadaEm: dias(5),
    filhas,
    ...resumirFeature(filhas),
  }
}

describe('situacaoDaFilha', () => {
  test('noArEm vence uma espera que ficou gravada', () => {
    expect(situacaoDaFilha(demanda({ noArEm: dias(1), espera: 'travada' }), NA_FABRICA)).toBe(
      'no_ar',
    )
  })
  test('encerrada sem ir ao ar', () => {
    expect(situacaoDaFilha(demanda({ encerrada: 'cancelada' }), NA_FABRICA)).toBe('encerrada')
  })
  test.each(['travada', 'teste_falhou'])('espera %s é travada', (espera) => {
    expect(situacaoDaFilha(demanda({ espera }), NA_FABRICA)).toBe('travada')
  })
  test('outra espera do dono é "esperando você"', () => {
    expect(situacaoDaFilha(demanda({ espera: 'aprovar_desenho' }), NA_FABRICA)).toBe('espera_voce')
  })
  test('dependência encerrada ou pendência aberta também esperam você', () => {
    const nao = demanda({ liberadaEm: null })
    expect(situacaoDaFilha(nao, { tipo: 'espera_voce', rotulo: 'Espera você: a demanda 1' })).toBe(
      'espera_voce',
    )
    expect(situacaoDaFilha(nao, { tipo: 'espera_pendencia', rotulo: 'Espera: WhatsApp?' })).toBe(
      'espera_voce',
    )
  })
  test('liberada sem espera está em execução', () => {
    expect(situacaoDaFilha(demanda(), NA_FABRICA)).toBe('em_execucao')
  })
  test('não liberada e esperando dependência', () => {
    expect(situacaoDaFilha(demanda({ liberadaEm: null }), ESPERANDO)).toBe('nao_liberada')
  })
})

describe('montarFilha', () => {
  test('travada traz o motivo gravado, as falhas e desde quando espera', () => {
    const f = montarFilha(
      demanda({
        ordem: 4,
        id: 'abc',
        espera: 'teste_falhou',
        esperaMotivo: 'Teste "filtro por cliente" falha',
        falhasDoTeste: 3,
        esperaDesde: dias(2),
      }),
      NA_FABRICA,
    )
    expect(f.situacao).toBe('travada')
    expect(f.detalhe).toBe('Teste "filtro por cliente" falha · 3 falhas no teste')
    expect(f.desde).toEqual(dias(2))
    expect(f.href).toBe('/demandas/abc')
  })
  test('travada sem motivo usa o texto da espera; uma falha fica no singular', () => {
    expect(montarFilha(demanda({ espera: 'travada', falhasDoTeste: 1 }), NA_FABRICA).detalhe).toBe(
      'Travada · 1 falha no teste',
    )
  })
  test('espera do dono sem esperaDesde cai em atualizadaEm', () => {
    const f = montarFilha(demanda({ espera: 'aprovar_desenho', atualizadaEm: dias(4) }), NA_FABRICA)
    expect(f.detalhe).toBe('Aprovar desenho')
    expect(f.desde).toEqual(dias(4))
  })
  test('concluir etapa nomeia a etapa', () => {
    expect(
      montarFilha(demanda({ espera: 'concluir_etapa', etapaRotulo: 'Testes' }), NA_FABRICA).detalhe,
    ).toBe('Concluir Testes')
  })
  test('em execução diz a etapa e desde quando foi liberada', () => {
    const f = montarFilha(demanda(), NA_FABRICA)
    expect(f.detalhe).toBe('Em Desenvolvimento')
    expect(f.desde).toEqual(dias(3))
  })
  test('não liberada diz o que a libera', () => {
    expect(montarFilha(demanda({ liberadaEm: null }), ESPERANDO).detalhe).toBe('Depois da 3 no ar')
  })
  test('no ar guarda a data em que foi ao ar', () => {
    const f = montarFilha(demanda({ noArEm: dias(2) }), NA_FABRICA)
    expect([f.situacao, f.desde]).toEqual(['no_ar', dias(2)])
  })
})

describe('resumirFeature', () => {
  test('travada vence tudo e o motivo é o da travada', () => {
    const r = resumirFeature([
      filha('no_ar', { ordem: 1 }),
      filha('no_ar', { ordem: 2 }),
      filha('em_execucao', { ordem: 3, detalhe: 'Em Desenvolvimento' }),
      filha('travada', { ordem: 4, detalhe: 'Teste falhou', desde: dias(2) }),
      filha('nao_liberada', { ordem: 5 }),
    ])
    expect(r.situacao).toBe('travada')
    expect([r.noAr, r.total]).toEqual([2, 5])
    expect(r.motivo).toEqual({ situacao: 'travada', texto: 'd4: Teste falhou', desde: dias(2) })
    expect(r.foiAoArEm).toBeNull()
  })
  test('esperando você vence em execução', () => {
    const r = resumirFeature([filha('em_execucao'), filha('espera_voce', { ordem: 2 })])
    expect(r.situacao).toBe('espera_voce')
  })
  test('tudo no ar não tem motivo e guarda a última data', () => {
    const r = resumirFeature([
      filha('no_ar', { desde: dias(9) }),
      filha('no_ar', { ordem: 2, desde: dias(3) }),
    ])
    expect(r.situacao).toBe('no_ar')
    expect(r.motivo).toBeNull()
    expect(r.foiAoArEm).toEqual(dias(3))
  })
  test('sem filhas não quebra', () => {
    const r = resumirFeature([])
    expect([r.total, r.noAr, r.motivo]).toEqual([0, 0, null])
  })
})

describe('grupoDaFeature', () => {
  test('travada e esperando você pedem atenção', () => {
    expect(grupoDaFeature(feature([filha('travada')]), AGORA)).toBe('atencao')
    expect(grupoDaFeature(feature([filha('espera_voce')]), AGORA)).toBe('atencao')
  })
  test('em execução e não liberada estão em andamento', () => {
    expect(grupoDaFeature(feature([filha('no_ar'), filha('em_execucao')]), AGORA)).toBe('andamento')
    expect(grupoDaFeature(feature([filha('no_ar'), filha('nao_liberada')]), AGORA)).toBe(
      'andamento',
    )
  })
  test('tudo no ar entra por 7 dias', () => {
    expect(grupoDaFeature(feature([filha('no_ar', { desde: dias(6) })]), AGORA)).toBe('no_ar')
    expect(grupoDaFeature(feature([filha('no_ar', { desde: dias(8) })]), AGORA)).toBeNull()
  })
  test('sem filhas, ou só no ar e encerradas, fica fora', () => {
    expect(grupoDaFeature(feature([]), AGORA)).toBeNull()
    expect(
      grupoDaFeature(feature([filha('no_ar', { desde: dias(1) }), filha('encerrada')]), AGORA),
    ).toBeNull()
  })
})

describe('contadores', () => {
  test('soma demandas, não features', () => {
    const c = contadores(
      [
        feature([filha('travada'), filha('travada', { ordem: 2 }), filha('em_execucao')]),
        feature([filha('espera_voce'), filha('em_execucao')]),
      ],
      AGORA,
    )
    expect(c).toMatchObject({ travadas: 2, esperandoVoce: 1, emAndamento: 2 })
  })
  test('no ar recente conta só o que foi ao ar nos últimos 7 dias', () => {
    const c = contadores(
      [
        feature([
          filha('no_ar', { desde: dias(2) }),
          filha('no_ar', { ordem: 2, desde: dias(6) }),
          filha('no_ar', { ordem: 3, desde: dias(9) }),
        ]),
      ],
      AGORA,
    )
    expect(c.noArRecente).toBe(2)
  })
})

describe('esperaMotivo vazio', () => {
  test('motivo em branco cai no texto da espera', () => {
    const f = montarFilha(demanda({ espera: 'travada', esperaMotivo: '  ' }), NA_FABRICA)
    expect(f.detalhe).toBe('Travada')
  })
})

describe('organizarFeatures', () => {
  const com = (titulo: string, ...f: FilhaDaVisao[]) => ({ ...feature(f), titulo })
  test('atenção, andamento, no ar; dentro do grupo a espera mais antiga primeiro', () => {
    const lista = [
      com('Pronta', filha('no_ar', { desde: dias(1) })),
      com('Rodando', filha('em_execucao', { desde: dias(1) })),
      com('Parada nova', filha('travada', { detalhe: 'x', desde: dias(1) })),
      com('Parada velha', filha('travada', { detalhe: 'x', desde: dias(5) })),
      com('Fora', filha('no_ar', { desde: dias(20) })),
    ]
    expect(organizarFeatures(lista, AGORA).map((x) => x.feature.titulo)).toEqual([
      'Parada velha',
      'Parada nova',
      'Rodando',
      'Pronta',
    ])
  })
  test('corta no máximo pedido', () => {
    const lista = Array.from({ length: 60 }, (_, i) => com(`F${i}`, filha('em_execucao')))
    expect(organizarFeatures(lista, AGORA)).toHaveLength(50)
    expect(organizarFeatures(lista, AGORA, 3)).toHaveLength(3)
  })
})
