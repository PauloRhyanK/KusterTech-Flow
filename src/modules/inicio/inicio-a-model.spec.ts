import { describe, expect, it } from 'vitest'
import type { ItemDaPilha } from '@/modules/decidir/model'
import type { FeatureDaVisao } from '@/modules/estudio/visao'
import type { IdeiaNaCentral } from '@/modules/estudio/queries'
import type { Sujeito } from '@/lib/auth/autorizar'
import { montarInicioA, usaInicioA } from './inicio-a-model'

function item(extra: Partial<ItemDaPilha>): ItemDaPilha {
  return {
    chave: 'k1',
    tipo: 'pedido',
    titulo: 'Título',
    pergunta: 'Pergunta?',
    projeto: 'Projeto Alfa',
    repositorio: 'x/y',
    linha: 'linha',
    desde: null,
    fatos: [],
    relato: null,
    ref: {
      tipo: 'demanda',
      demandaId: 'd1',
      espera: 'decisao_do_dono',
      nivel: 'APROVAR_DESENHO',
      tipoDeDemanda: null,
      versaoDoDesenho: 0,
      etapaAtual: 'a',
      rotuloDaEtapa: 'A',
      prDaTrava: null,
      desfecho: null,
    },
    ...extra,
  } as ItemDaPilha
}

const tecnico = item({
  chave: 'tec',
  tipo: 'publicacao',
  titulo: 'Loja Beta parou',
  ref: { tipo: 'publicacao', repositorioId: 'r', avisoId: 'a', tom: 'erro' },
})

function feature(extra: Partial<FeatureDaVisao> = {}): FeatureDaVisao {
  return {
    planoId: 'p1',
    ideiaId: 'i1',
    etapa: null,
    titulo: 'Aquisição',
    projeto: 'Projeto Alfa',
    aprovadaEm: new Date('2026-12-01T12:00:00Z'),
    filhas: [
      {
        id: 'a',
        ordem: 1,
        titulo: 'Um',
        href: '/d/a',
        situacao: 'no_ar',
        detalhe: null,
        desde: null,
      },
      {
        id: 'b',
        ordem: 2,
        titulo: 'Dois',
        href: '/d/b',
        situacao: 'em_execucao',
        detalhe: null,
        desde: null,
      },
      {
        id: 'c',
        ordem: 3,
        titulo: 'Três',
        href: '/d/c',
        situacao: 'nao_liberada',
        detalhe: null,
        desde: null,
      },
    ],
    situacao: 'em_execucao',
    noAr: 1,
    total: 3,
    motivo: null,
    foiAoArEm: null,
    ...extra,
  }
}

function ideia(extra: Partial<IdeiaNaCentral> = {}): IdeiaNaCentral {
  return {
    id: 'id1',
    titulo: 'Fundação do app',
    origem: 'manual',
    estado: 'explorando',
    projeto: 'App Gama',
    demandaTitulo: null,
    parceiro: '',
    resumo: {} as IdeiaNaCentral['resumo'],
    atualizadaEm: new Date(),
    ...extra,
  }
}

const base = {
  pilha: [],
  features: [],
  ideias: [],
  noArHoje: 0,
  plantaoResolveuHoje: 0,
  cotas: [],
}

describe('montarInicioA', () => {
  it('item técnico nunca entra em esperaVoce', () => {
    const r = montarInicioA({ ...base, pilha: [item({}), tecnico] })
    expect(r.esperaVoce.map((i) => i.id)).toEqual(['k1'])
    expect(r.esperaVoce[0]).toMatchObject({ classe: 'negocio', projeto: 'Projeto Alfa' })
  })

  it('plantaoNaoConseguiu traz o título e o href do item técnico', () => {
    const r = montarInicioA({ ...base, pilha: [item({}), tecnico] })
    expect(r.placar.plantaoNaoConseguiu).toEqual([
      { id: 'tec', titulo: 'Loja Beta parou', href: '/publicacao' },
    ])
  })

  it('conta com login vencido entra no "plantão não conseguiu", com o link das cotas', () => {
    const r = montarInicioA({
      ...base,
      pilha: [tecnico],
      loginVencido: [
        {
          chave: 'fabrica-reserva',
          rotulo: 'Claude reserva',
          executor: 'claude',
          tipo: 'assinatura',
        },
        { chave: 'fabrica-api', rotulo: 'Chave', executor: 'claude', tipo: 'api' },
      ],
    })
    expect(r.placar.plantaoNaoConseguiu).toEqual([
      { id: 'tec', titulo: 'Loja Beta parou', href: '/publicacao' },
      {
        id: 'login-vencido:fabrica-reserva',
        titulo: 'Login vencido na conta Claude reserva',
        href: '/fabrica/cotas',
      },
      {
        id: 'login-vencido:fabrica-api',
        titulo: 'Chave de API recusada na conta Chave',
        href: '/fabrica/cotas',
      },
    ])
  })

  it('falha ao ler o login vencido marca o plantão como não confiável', () => {
    expect(montarInicioA({ ...base, loginVencidoFalhou: true }).placar.plantaoFalhou).toBe(true)
  })

  it('o conserto da publicação em andamento não é do dono nem do plantão', () => {
    const andando = item({
      chave: 'and',
      tipo: 'publicacao',
      titulo: 'Loja Beta: a publicação falhou',
      ref: { tipo: 'publicacao', repositorioId: 'r', avisoId: 'falhou-r', tom: 'atencao' },
    })
    const r = montarInicioA({ ...base, pilha: [andando] })
    expect(r.esperaVoce).toEqual([])
    expect(r.placar.plantaoNaoConseguiu).toEqual([])
  })

  it('feature com situacao encerrada não entra em planos', () => {
    const r = montarInicioA({
      ...base,
      features: [feature(), feature({ planoId: 'p2', situacao: 'encerrada' })],
    })
    expect(r.planos.map((p) => p.id)).toEqual(['p1'])
  })

  it('plano mostra N de M, segmentos e a fase da demanda em curso', () => {
    const [p] = montarInicioA({ ...base, features: [feature()] }).planos
    expect(p).toMatchObject({
      noAr: 1,
      total: 3,
      fase: 'construindo',
      emCurso: 'Dois',
      segmentos: ['feito', 'andando', 'pendente'],
    })
  })

  it('ideia explorando entra em conversando; arquivada e a que já tem plano não', () => {
    const r = montarInicioA({
      ...base,
      features: [feature({ ideiaId: 'tem-plano' })],
      ideias: [
        ideia(),
        ideia({ id: 'tem-plano', titulo: 'Já tem plano' }),
        ideia({ id: 'arq', estado: 'consolidada' }),
      ],
    })
    expect(r.conversando).toEqual([{ id: 'id1', titulo: 'Fundação do app', projeto: 'App Gama' }])
  })

  it('o placar leva os números e as cotas', () => {
    const r = montarInicioA({
      ...base,
      noArHoje: 4,
      plantaoResolveuHoje: 2,
      cotas: [{ rotulo: 'Claude', tokens7d: 10, estado: 'livre' } as never],
    })
    expect(r.placar).toMatchObject({
      noArHoje: 4,
      plantaoResolveuHoje: 2,
      cotas: [{ conta: 'Claude', tokens7d: 10, estado: 'livre' }],
    })
  })
})

describe('usaInicioA', () => {
  const com = (papel: Sujeito['papeis'][number]['papel'], clienteId: string | null): Sujeito => ({
    usuarioId: 'u',
    papeis: [{ papel, clienteId }],
  })
  it('admin global usa o Início A', () => {
    expect(usaInicioA(com('ADMIN', null), true)).toBe(true)
  })
  it('sem o módulo do Decidir, fica com o Início antigo ("nada espera você" não seria verdade)', () => {
    expect(usaInicioA(com('ADMIN', null), false)).toBe(false)
  })
  it('aprovador global sem desenvolvimento.ler fica com o Início antigo', () => {
    expect(usaInicioA(com('APROVADOR', null), true)).toBe(false)
  })
  it('quem vê só um cliente fica com o Início antigo', () => {
    expect(usaInicioA(com('LEITOR', 'c1'), true)).toBe(false)
  })
  it('as flags de falha vêm da entrada e começam em falso', () => {
    expect(montarInicioA(base)).toMatchObject({ esperaVoceFalhou: false, planosFalhou: false })
    expect(montarInicioA({ ...base, esperaVoceFalhou: true })).toMatchObject({
      esperaVoceFalhou: true,
    })
  })

  it('cotasFalhou vem da entrada e começa em falso', () => {
    expect(montarInicioA(base).placar.cotasFalhou).toBe(false)
    expect(montarInicioA({ ...base, cotasFalhou: true }).placar.cotasFalhou).toBe(true)
  })

  it('as flags do placar vêm da entrada', () => {
    const r = montarInicioA({
      ...base,
      esperaVoceFalhou: true,
      noArHojeFalhou: true,
      resolveuFalhou: true,
    })
    expect(r.placar).toMatchObject({
      plantaoFalhou: true,
      noArHojeFalhou: true,
      resolveuFalhou: true,
    })
    expect(montarInicioA(base).placar).toMatchObject({
      plantaoFalhou: false,
      noArHojeFalhou: false,
      resolveuFalhou: false,
    })
  })
})
