import { describe, expect, test } from 'vitest'
import { planoDoPrototipo } from './__fixtures__/plano-mestre'
import {
  botaoDaAprovacao,
  chipDaDemanda,
  conferenciasDaAprovacao,
  demandasNaTela,
  fraseDoDepois,
  listaDeNumeros,
} from './plano-mestre-tela'

const REPO = '00000000-0000-4000-8000-000000000001'
const TELAS = [
  '00000000-0000-4000-8000-0000000000a1',
  '00000000-0000-4000-8000-0000000000a2',
  '00000000-0000-4000-8000-0000000000a3',
  '00000000-0000-4000-8000-0000000000a4',
] as [string, string, string, string]
const PENDENCIA = '00000000-0000-4000-8000-0000000000f1'
const plano = planoDoPrototipo({ repositorioId: REPO, telas: TELAS, pendenciaId: PENDENCIA })

describe('textos da tela do plano mestre', () => {
  test('lista de números em português', () => {
    expect(listaDeNumeros([1])).toBe('1')
    expect(listaDeNumeros([2, 1])).toBe('1 e 2')
    expect(listaDeNumeros([3, 1, 2])).toBe('1, 2 e 3')
  })

  test('chip: sem tela, uma tela e várias', () => {
    expect(chipDaDemanda('API Exemplo', [])).toBe('API Exemplo · sem tela')
    expect(chipDaDemanda('API Exemplo', [4])).toBe('Tela 4 · desenho aprovado')
    expect(chipDaDemanda('API Exemplo', [3, 1, 2])).toBe('Telas 1, 2 e 3 · desenhos aprovados')
  })

  test('as 4 demandas do protótipo com liberação, chip e espera', () => {
    const d = demandasNaTela(plano, {
      repositorios: new Map([[REPO, 'API Exemplo']]),
      numeroDaTela: new Map(TELAS.map((t, i) => [t, i + 1])),
      pendenciasAbertas: new Map([[PENDENCIA, 'WhatsApp ou e-mail?']]),
    })
    expect(d.map((x) => [x.numero, x.titulo, x.liberacao, x.chip, x.espera])).toEqual([
      [1, 'Agenda e horários livres', 'Começa quando você aprovar', 'API Exemplo · sem tela', null],
      [
        2,
        'Marcação pelo paciente',
        'Depois da 1 no ar',
        'Telas 1, 2 e 3 · desenhos aprovados',
        null,
      ],
      [3, 'Painel do dia da recepção', 'Depois da 1 no ar', 'Tela 4 · desenho aprovado', null],
      [
        4,
        'Confirmação para o paciente',
        'Depois da 2 e da 3 no ar',
        'API Exemplo · sem tela',
        'Espera: WhatsApp ou e-mail?',
      ],
    ])
    expect(d[0]?.comeca).toBe(true)
    expect(d[3]?.comeca).toBe(false)
    expect(d[1]?.criterios).toHaveLength(4)
  })

  test('pendência já resolvida não segura a demanda', () => {
    const d = demandasNaTela(plano, {
      repositorios: new Map(),
      numeroDaTela: new Map(),
      pendenciasAbertas: new Map(),
    })
    expect(d[3]?.espera).toBeNull()
    expect(d[0]?.chip).toBe('Repositório · sem tela')
  })

  test('botão e frase da aprovação', () => {
    expect(botaoDaAprovacao([1])).toBe('Aprovar e liberar a demanda 1')
    expect(botaoDaAprovacao([1, 2])).toBe('Aprovar e liberar as demandas 1 e 2')
    expect(botaoDaAprovacao([])).toBe('Aprovar o plano')
    expect(fraseDoDepois([1], [2, 3])).toBe(
      'As demandas 2 e 3 começam sozinhas quando a 1 estiver no ar.',
    )
    expect(fraseDoDepois([1], [2])).toBe('A demanda 2 começa sozinha quando a 1 estiver no ar.')
    expect(fraseDoDepois([1, 2], [3])).toBe(
      'A demanda 3 começa sozinha quando a 1 e a 2 estiverem no ar.',
    )
    expect(fraseDoDepois([1], [])).toBe(
      'As outras começam sozinhas quando as anteriores estiverem no ar.',
    )
  })

  test('as quatro conferências do protótipo', () => {
    const c = conferenciasDaAprovacao({
      ideiaId: 'i-1',
      decisoes: 6,
      pendencias: { abertas: 1, demandas: [4] },
      desenhos: { aprovados: 4, total: 4 },
      demandas: 4,
      criterios: 13,
      critica: { revisada: true, bloqueadores: 0, riscosAceitos: 2 },
    })
    expect(c.map((x) => [x.texto, x.detalhe, x.tom, x.href])).toEqual([
      ['6 decisões aprovadas', '1 pendência fecha antes da demanda 4', 'ok', '/estudio/i-1'],
      ['4 de 4 desenhos aprovados', 'É protótipo, não código pronto', 'ok', '/estudio/i-1/canvas'],
      ['Plano mestre com 4 demandas', '13 critérios de aceite', 'ok', '/estudio/i-1/plano'],
      ['Crítico: nenhum bloqueador', '2 riscos aceitos por você', 'warn', '/estudio/i-1/critica'],
    ])
  })

  test('conferências sem pendência, sem desenho e sem crítica', () => {
    const c = conferenciasDaAprovacao({
      ideiaId: 'i-1',
      decisoes: 1,
      pendencias: { abertas: 0, demandas: [] },
      desenhos: { aprovados: 0, total: 0 },
      demandas: 2,
      criterios: 1,
      critica: { revisada: false, bloqueadores: 0, riscosAceitos: 0 },
    })
    expect(c.map((x) => [x.texto, x.detalhe, x.tom])).toEqual([
      ['1 decisão aprovada', 'Nenhuma pendência aberta', 'ok'],
      ['Nenhum desenho', 'As demandas não têm tela', 'ok'],
      ['Plano mestre com 2 demandas', '1 critério de aceite', 'ok'],
      ['Crítico: ainda não revisou', 'Peça a revisão antes de aprovar', 'warn'],
    ])
  })

  test('bloqueador aberto e desenho faltando ficam em aviso', () => {
    const c = conferenciasDaAprovacao({
      ideiaId: 'i-1',
      decisoes: 2,
      pendencias: { abertas: 2, demandas: [2, 4] },
      desenhos: { aprovados: 3, total: 4 },
      demandas: 4,
      criterios: 13,
      critica: { revisada: true, bloqueadores: 1, riscosAceitos: 0 },
    })
    expect(c[0]?.detalhe).toBe('2 pendências fecham antes das demandas 2 e 4')
    expect(c[1]?.tom).toBe('warn')
    expect(c[3]).toMatchObject({
      texto: 'Crítico: 1 bloqueador',
      detalhe: 'Nenhum risco aceito',
      tom: 'warn',
    })
  })
})
