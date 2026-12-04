import { describe, expect, test } from 'vitest'
import {
  decidir,
  decidirNoEstudio,
  decidirPelaFila,
  escolher,
  lerRisco,
  paraOWorker,
  rotear,
  rotearNaFila,
  voltaDaCotaClaude,
  type ContaLigada,
} from './roteamento'

const AGORA = new Date('2026-11-29T15:00:00Z')
const DEPOIS = new Date('2026-11-29T19:00:00Z')

const PRINCIPAL: ContaLigada = {
  chave: 'fabrica',
  executor: 'claude',
  tipo: 'assinatura',
  ordem: 1,
  modeloPadrao: 'sonnet',
  modelos: ['opus', 'sonnet', 'haiku'],
}
const RESERVA: ContaLigada = { ...PRINCIPAL, chave: 'fabrica-reserva', ordem: 2 }
const CODEX: ContaLigada = {
  chave: 'fabrica-codex',
  executor: 'codex',
  tipo: 'assinatura',
  ordem: 3,
  modeloPadrao: 'gpt-6.2-sol',
  modelos: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6-luna'],
}
const AGY: ContaLigada = {
  chave: 'fabrica-agy',
  executor: 'agy',
  tipo: 'assinatura',
  ordem: 4,
  modeloPadrao: 'gemini-4-neon-high',
  modelos: ['gemini-4-neon-high', 'gemini-4-carbon-high', 'gemini-3.8-flash-medium'],
}
const TODAS = [AGY, CODEX, RESERVA, PRINCIPAL] // fora de ordem de propósito
const SEM_NADA = new Map<string, Date>()
const semCota = (...chaves: string[]) => new Map(chaves.map((c) => [c, DEPOIS]))

describe('escolher', () => {
  test('planejador Opus, crítico Sonnet, revisão Opus, verificação no contêiner', () => {
    expect(escolher('planejar', 'baixo')).toMatchObject({ modelo: 'opus', conta: 'fabrica' })
    expect(escolher('criticar', 'alto')).toMatchObject({ modelo: 'sonnet' })
    expect(escolher('revisar', 'baixo')).toMatchObject({ modelo: 'opus' })
    expect(escolher('verificar', 'alto')).toEqual({
      executor: 'conteiner',
      conta: null,
      modelo: null,
    })
  })

  test('implementação de risco alto vai para o Opus; o resto, Sonnet', () => {
    expect(escolher('implementacao', 'alto').modelo).toBe('opus')
    expect(escolher('implementacao', 'medio').modelo).toBe('sonnet')
    expect(escolher('desenho', 'alto').modelo).toBe('sonnet')
  })
})

describe('lerRisco', () => {
  test('risco da triagem; sem ele, médio', () => {
    expect(lerRisco({ risco: 'alto' })).toBe('alto')
    expect(lerRisco({ risco: 'x' })).toBe('medio')
    expect(lerRisco(null)).toBe('medio')
  })
})

describe('decidir', () => {
  test('principal com cota → fabrica, trocou null', () => {
    expect(decidir('implementacao', 'medio', TODAS, SEM_NADA, AGORA, null)).toEqual({
      escolha: { executor: 'claude', conta: 'fabrica', modelo: 'sonnet' },
      trocou: null,
    })
  })

  test('principal sem cota, reserva ligada → fabrica-reserva, mesmo modelo, troca registrada', () => {
    expect(decidir('revisar', 'baixo', TODAS, semCota('fabrica'), AGORA, null)).toEqual({
      escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'opus' },
      trocou: { de: 'fabrica', motivo: 'sem_cota' },
    })
  })

  test('cota de volta depois do horário: principal de novo', () => {
    const d = decidir('revisar', 'baixo', TODAS, semCota('fabrica'), DEPOIS, null)
    expect(d).toMatchObject({ escolha: { conta: 'fabrica' }, trocou: null })
  })

  test('principal desligada (fora da lista) → reserva com motivo desligada', () => {
    expect(decidir('leitura', 'baixo', [RESERVA], SEM_NADA, AGORA, null)).toEqual({
      escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'sonnet' },
      trocou: { de: 'fabrica', motivo: 'desligada' },
    })
  })

  test('implementação com as duas Claude sem cota → Codex com o modelo padrão dele (D1)', () => {
    expect(
      decidir('implementacao', 'alto', TODAS, semCota('fabrica', 'fabrica-reserva'), AGORA, null),
    ).toEqual({
      escolha: { executor: 'codex', conta: 'fabrica-codex', modelo: 'gpt-6.2-sol' },
      trocou: { de: 'fabrica', motivo: 'sem_cota' },
    })
  })

  test('Codex também sem cota → Antigravity', () => {
    const sem = semCota('fabrica', 'fabrica-reserva', 'fabrica-codex')
    expect(decidir('desenho', 'baixo', TODAS, sem, AGORA, null)?.escolha).toEqual({
      executor: 'agy',
      conta: 'fabrica-agy',
      modelo: 'gemini-4-neon-high',
    })
  })

  test('revisão com as duas Claude sem cota → null (espera, D1)', () => {
    const sem = semCota('fabrica', 'fabrica-reserva')
    expect(decidir('revisar', 'baixo', TODAS, sem, AGORA, null)).toBeNull()
    expect(decidir('planejar', 'baixo', TODAS, sem, AGORA, null)).toBeNull()
    expect(decidir('criticar', 'baixo', TODAS, sem, AGORA, null)).toBeNull()
  })

  test('nenhuma conta ligada → null', () => {
    expect(decidir('implementacao', 'medio', [], SEM_NADA, AGORA, null)).toBeNull()
  })

  test('verificar → contêiner sempre, sem conta', () => {
    expect(decidir('verificar', 'alto', [], semCota('fabrica'), AGORA, null)).toEqual({
      escolha: { executor: 'conteiner', conta: null, modelo: null },
      trocou: null,
    })
  })

  const DONO_CODEX = { executor: 'codex', conta: 'fabrica-codex', modelo: 'gpt-6.2-astra' } as const

  test('escolhaDoDono com cota → ela mesma, trocou null', () => {
    expect(decidir('implementacao', 'medio', TODAS, SEM_NADA, AGORA, DONO_CODEX)).toEqual({
      escolha: DONO_CODEX,
      trocou: null,
    })
  })

  test('escolhaDoDono sem cota → null, nunca troca de executor (D3)', () => {
    expect(
      decidir('implementacao', 'medio', TODAS, semCota('fabrica-codex'), AGORA, DONO_CODEX),
    ).toBeNull()
  })

  test('escolhaDoDono num executor sem conta ligada → null', () => {
    expect(decidir('implementacao', 'medio', [PRINCIPAL], SEM_NADA, AGORA, DONO_CODEX)).toBeNull()
  })

  test('escolhaDoDono Claude: outra conta Claude com o mesmo modelo serve (o modelo não muda)', () => {
    const dono = { executor: 'claude', conta: 'fabrica', modelo: 'opus' } as const
    expect(decidir('leitura', 'baixo', TODAS, semCota('fabrica'), AGORA, dono)).toEqual({
      escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'opus' },
      trocou: { de: 'fabrica', motivo: 'sem_cota' },
    })
  })

  test('escolhaDoDono vale só para implementação, leitura e desenho; revisar ignora (D2)', () => {
    for (const tarefa of ['revisar', 'planejar', 'criticar'] as const) {
      expect(decidir(tarefa, 'baixo', TODAS, SEM_NADA, AGORA, DONO_CODEX)?.escolha).toMatchObject({
        executor: 'claude',
        conta: 'fabrica',
      })
    }
  })

  test('conta sem o modelo pedido não serve como alternativa do mesmo executor', () => {
    const reservaSoHaiku = { ...RESERVA, modelos: ['haiku'] }
    expect(
      decidir('revisar', 'baixo', [PRINCIPAL, reservaSoHaiku], semCota('fabrica'), AGORA, null),
    ).toBeNull()
  })
})

describe('paraOWorker (D6)', () => {
  const ligadas = new Set(['fabrica', 'fabrica-reserva', 'fabrica-codex', 'fabrica-agy'])
  const ver = (
    tarefa: Parameters<typeof decidir>[0],
    contas: readonly ContaLigada[],
    doWorker: string[],
    sem: Map<string, Date>,
    lig: ReadonlySet<string> = ligadas,
  ) =>
    paraOWorker(
      decidir(tarefa, 'medio', contas, sem, AGORA, null),
      contas,
      new Set(doWorker),
      lig,
      sem,
      AGORA,
    )

  test('conta da regra é deste worker → ela, sem troca', () => {
    expect(ver('implementacao', TODAS, ['fabrica'], SEM_NADA)).toEqual({
      escolha: { executor: 'claude', conta: 'fabrica', modelo: 'sonnet' },
      contaPrevista: 'fabrica',
    })
  })

  test('conta da regra é de outro worker → a reserva deste, sem troca (trabalham juntas)', () => {
    expect(ver('implementacao', TODAS, ['fabrica-reserva'], SEM_NADA)).toEqual({
      escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'sonnet' },
      contaPrevista: 'fabrica-reserva',
    })
  })

  test('principal sem cota → a reserva com troca registrada', () => {
    expect(ver('revisar', TODAS, ['fabrica-reserva'], semCota('fabrica'))).toMatchObject({
      escolha: { conta: 'fabrica-reserva' },
      contaPrevista: 'fabrica',
    })
  })

  test('principal ligada mas fora do ar (sem worker) não conta como troca', () => {
    expect(ver('leitura', [RESERVA, CODEX], ['fabrica-reserva'], SEM_NADA)).toMatchObject({
      escolha: { conta: 'fabrica-reserva' },
      contaPrevista: 'fabrica-reserva',
    })
  })

  test('principal desligada no Flow conta como troca', () => {
    const lig = new Set(['fabrica-reserva'])
    expect(ver('leitura', [RESERVA], ['fabrica-reserva'], SEM_NADA, lig)).toMatchObject({
      contaPrevista: 'fabrica',
    })
  })

  test('a regra quer a reserva e a conta deste worker está sem cota → espera', () => {
    expect(ver('revisar', TODAS, ['fabrica'], semCota('fabrica'))).toBeNull()
  })

  test('conta deste worker sem o modelo pedido → espera', () => {
    const soHaiku = { ...RESERVA, modelos: ['haiku'] }
    expect(ver('revisar', [PRINCIPAL, soHaiku], ['fabrica-reserva'], SEM_NADA)).toBeNull()
  })

  test('a regra foi para o Codex de outro worker → este (só Claude) espera', () => {
    const sem = semCota('fabrica', 'fabrica-reserva')
    expect(ver('implementacao', TODAS, ['fabrica'], sem)).toBeNull()
    expect(ver('implementacao', TODAS, ['fabrica-codex'], sem)).toMatchObject({
      escolha: { executor: 'codex', conta: 'fabrica-codex' },
      contaPrevista: 'fabrica',
    })
  })

  test('verificar → contêiner, sem conta, em qualquer worker', () => {
    expect(ver('verificar', TODAS, [], SEM_NADA)).toEqual({
      escolha: { executor: 'conteiner', conta: null, modelo: null },
      contaPrevista: null,
    })
  })
})

describe('voltaDaCotaClaude', () => {
  test('com uma conta Claude livre, a fila anda: null', () => {
    expect(voltaDaCotaClaude(TODAS, semCota('fabrica'), AGORA)).toBeNull()
  })
  test('todas as Claude sem cota: a que volta primeiro', () => {
    const sem = new Map([
      ['fabrica', DEPOIS],
      ['fabrica-reserva', new Date('2026-11-29T17:00:00Z')],
    ])
    expect(voltaDaCotaClaude(TODAS, sem, AGORA)).toEqual(new Date('2026-11-29T17:00:00Z'))
  })
  test('sem conta Claude: null', () => {
    expect(voltaDaCotaClaude([CODEX], SEM_NADA, AGORA)).toBeNull()
  })
  test('a chave de API livre não faz a fila de assinaturas andar', () => {
    const api: ContaLigada = { ...PRINCIPAL, chave: 'fabrica-api', tipo: 'api', ordem: 0 }
    const sem = new Map([
      ['fabrica', DEPOIS],
      ['fabrica-reserva', new Date('2026-11-29T17:00:00Z')],
    ])
    expect(voltaDaCotaClaude([...TODAS, api], sem, AGORA)).toEqual(new Date('2026-11-29T17:00:00Z'))
  })
})

describe('rotear (P3e)', () => {
  const contas = {
    todas: TODAS,
    doWorker: new Set(['fabrica', 'fabrica-codex']),
    ligadas: new Set(TODAS.map((c) => c.chave)),
  }

  test('a etapa vai para o modelo escolhido', () => {
    expect(
      rotear('implementacao', 'medio', contas, SEM_NADA, AGORA, 'codex:gpt-6.2-astra'),
    ).toEqual({
      escolha: { executor: 'codex', conta: 'fabrica-codex', modelo: 'gpt-6.2-astra' },
      contaPrevista: 'fabrica-codex',
    })
  })

  test('revisão e plano ignoram a escolha do dono (D2)', () => {
    for (const tarefa of ['revisar', 'planejar', 'criticar'] as const) {
      expect(
        rotear(tarefa, 'medio', contas, SEM_NADA, AGORA, 'codex:gpt-6.2-astra')?.escolha,
      ).toMatchObject({ executor: 'claude', conta: 'fabrica' })
    }
  })

  test('modelo escolhido sem conta ligada e declarada: espera, não cai na regra (D3)', () => {
    expect(rotear('implementacao', 'medio', contas, SEM_NADA, AGORA, 'codex:gpt-9')).toBeNull()
    const semCodex = { ...contas, todas: TODAS.filter((c) => c.executor !== 'codex') }
    expect(
      rotear('implementacao', 'medio', semCodex, SEM_NADA, AGORA, 'codex:gpt-6.2-astra'),
    ).toBeNull()
  })

  test('modelo escolhido sem cota: espera', () => {
    expect(
      rotear('leitura', 'medio', contas, semCota('fabrica-codex'), AGORA, 'codex:gpt-6.2-astra'),
    ).toBeNull()
  })
})

describe('decidirNoEstudio', () => {
  const CODEX_2: ContaLigada = { ...CODEX, chave: 'fabrica-codex-2', ordem: 6 }
  const ligadas = [...TODAS, CODEX_2]
  const todas = new Set(ligadas.map((c) => c.chave))
  const codexSol = { executor: 'codex' as const, conta: 'fabrica-codex', modelo: 'gpt-6.2-sol' }

  test('conta da escolha livre: ela mesma, sem troca', () => {
    expect(decidirNoEstudio(codexSol, ligadas, todas, SEM_NADA, AGORA)).toEqual({
      conta: 'fabrica-codex',
      trocou: null,
      orcamentoUsd: null,
    })
  })

  test('decidirNoEstudio troca de conta só dentro do executor e registra', () => {
    expect(decidirNoEstudio(codexSol, ligadas, todas, semCota('fabrica-codex'), AGORA)).toEqual({
      conta: 'fabrica-codex-2',
      trocou: { de: 'fabrica-codex', motivo: 'sem_cota' },
      orcamentoUsd: null,
    })
    // a conta da escolha fora do ar (ligada, sem worker que a declare): a outra do mesmo executor
    const semAPrimeira = new Set([...todas].filter((c) => c !== 'fabrica-codex'))
    expect(decidirNoEstudio(codexSol, ligadas, semAPrimeira, SEM_NADA, AGORA)).toEqual({
      conta: 'fabrica-codex-2',
      trocou: { de: 'fabrica-codex', motivo: 'desligada' },
      orcamentoUsd: null,
    })
  })

  test('sem conta do Codex com cota: espera até a primeira que volta, nunca Claude', () => {
    const cedo = new Date('2026-11-29T17:00:00Z')
    const mapa = new Map([
      ['fabrica-codex', DEPOIS],
      ['fabrica-codex-2', cedo],
    ])
    expect(decidirNoEstudio(codexSol, ligadas, todas, mapa, AGORA)).toEqual({ espera: cedo })
  })

  test('nenhuma máquina declara uma conta do executor com o modelo: espera sem hora', () => {
    const soClaude = new Set(['fabrica', 'fabrica-reserva'])
    expect(decidirNoEstudio(codexSol, ligadas, soClaude, SEM_NADA, AGORA)).toEqual({ espera: null })
    const astra = { ...codexSol, modelo: 'gpt-7' }
    expect(decidirNoEstudio(astra, ligadas, todas, SEM_NADA, AGORA)).toEqual({ espera: null })
  })

  test('parceiro agy pega conta fabrica-agy', () => {
    const agy = { executor: 'agy' as const, conta: 'fabrica-agy', modelo: 'gemini-4-neon-high' }
    expect(decidirNoEstudio(agy, ligadas, todas, SEM_NADA, AGORA)).toEqual({
      conta: 'fabrica-agy',
      trocou: null,
      orcamentoUsd: null,
    })
  })

  test('Claude como antes: principal sem cota vai para a reserva, registrada', () => {
    const opus = { executor: 'claude' as const, conta: 'fabrica', modelo: 'opus' }
    expect(decidirNoEstudio(opus, ligadas, todas, semCota('fabrica'), AGORA)).toEqual({
      conta: 'fabrica-reserva',
      trocou: { de: 'fabrica', motivo: 'sem_cota' },
      orcamentoUsd: null,
    })
  })

  describe('com a fila da ideia', () => {
    // a chave com ordem menor que todas: sem fila ela nunca serve
    const API: ContaLigada = {
      chave: 'fabrica-api',
      executor: 'claude',
      tipo: 'api',
      temChave: true,
      ordem: 0,
      modeloPadrao: 'sonnet',
      modelos: ['opus', 'sonnet', 'haiku'],
    }
    const comApi = [...ligadas, API]
    const declaradas = new Set(comApi.map((c) => c.chave))
    const opus = { executor: 'claude' as const, conta: 'fabrica', modelo: 'opus' }
    const fila = (gasto = 10, contas = ['fabrica-reserva', 'fabrica-api']) => ({
      fila: { contas, tetos: { 'fabrica-api': 50 } },
      gastos: new Map([['fabrica-api', gasto]]),
      ocupadas: new Set<string>(),
    })

    test('reserva sem cota → fabrica-api com o orçamento, troca registrada', () => {
      expect(
        decidirNoEstudio(opus, comApi, declaradas, semCota('fabrica-reserva'), AGORA, fila()),
      ).toEqual({
        conta: 'fabrica-api',
        trocou: { de: 'fabrica-reserva', motivo: 'sem_cota' },
        orcamentoUsd: 40,
      })
    })

    test('reserva livre → reserva, sem troca e sem orçamento', () => {
      expect(decidirNoEstudio(opus, comApi, declaradas, SEM_NADA, AGORA, fila())).toEqual({
        conta: 'fabrica-reserva',
        trocou: null,
        orcamentoUsd: null,
      })
    })

    test('chave no teto e reserva sem cota → espera a volta da reserva, com o motivo dela', () => {
      expect(
        decidirNoEstudio(opus, comApi, declaradas, semCota('fabrica-reserva'), AGORA, fila(50)),
      ).toEqual({ espera: DEPOIS, motivo: 'sem_cota' })
    })

    test('a conta da fila só serve declarada por alguma máquina e com o modelo do turno', () => {
      const semReserva = new Set([...declaradas].filter((c) => c !== 'fabrica-reserva'))
      expect(decidirNoEstudio(opus, comApi, semReserva, SEM_NADA, AGORA, fila())).toEqual({
        conta: 'fabrica-api',
        trocou: { de: 'fabrica-reserva', motivo: 'desligada' },
        orcamentoUsd: 40,
      })
      const semOModelo = comApi.map((c) =>
        c.chave === 'fabrica-reserva' ? { ...c, modelos: ['sonnet'] } : c,
      )
      expect(decidirNoEstudio(opus, semOModelo, declaradas, SEM_NADA, AGORA, fila())).toEqual({
        conta: 'fabrica-api',
        trocou: { de: 'fabrica-reserva', motivo: 'desligada' },
        orcamentoUsd: 40,
      })
    })

    test('executor da escolha diferente do da fila → ignora a fila (o resultado de hoje)', () => {
      expect(
        decidirNoEstudio(codexSol, comApi, declaradas, semCota('fabrica-reserva'), AGORA, fila()),
      ).toEqual({ conta: 'fabrica-codex', trocou: null, orcamentoUsd: null })
    })

    test('sem fila nunca devolve a conta api, mesmo com ordem menor', () => {
      expect(decidirNoEstudio(opus, comApi, declaradas, SEM_NADA, AGORA)).toEqual({
        conta: 'fabrica',
        trocou: null,
        orcamentoUsd: null,
      })
      const claudeSemCota = semCota('fabrica', 'fabrica-reserva')
      expect(decidirNoEstudio(opus, comApi, declaradas, claudeSemCota, AGORA)).toEqual({
        espera: DEPOIS,
      })
      // fila vazia é o mesmo que sem fila
      expect(decidirNoEstudio(opus, comApi, declaradas, claudeSemCota, AGORA, fila(0, []))).toEqual(
        { espera: DEPOIS },
      )
    })
  })
})

describe('decidirPelaFila', () => {
  const API: ContaLigada = {
    chave: 'fabrica-api',
    executor: 'claude',
    tipo: 'api',
    temChave: true,
    ordem: 5,
    modeloPadrao: 'sonnet',
    modelos: ['opus', 'sonnet', 'haiku'],
  }
  const MEIO_DIA = new Date('2026-12-01T12:00:00Z')
  const QUINZE = new Date('2026-12-01T15:00:00Z')
  const QUINZE_E_UM = new Date('2026-12-01T15:01:00Z')
  const SONNET = { executor: 'claude', conta: 'fabrica-reserva', modelo: 'sonnet' } as const
  const FILA = { contas: ['fabrica-reserva', 'fabrica-api'], tetos: { 'fabrica-api': 50 } }
  const ctx = (
    gasto: number,
    fila: { contas: string[]; tetos: Record<string, number> } = FILA,
  ) => ({
    fila,
    gastos: new Map([['fabrica-api', gasto]]),
    ocupadas: new Set<string>(),
  })
  const reservaAte15 = new Map([['fabrica-reserva', QUINZE]])
  const contas = [PRINCIPAL, RESERVA, API]

  test('reserva livre → reserva, sem troca e sem orçamento', () => {
    expect(
      decidirPelaFila('implementacao', 'medio', SONNET, ctx(10), contas, SEM_NADA, MEIO_DIA),
    ).toEqual({
      decisao: {
        escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'sonnet' },
        trocou: null,
      },
      orcamentoUsd: null,
    })
  })

  test('reserva sem cota até 15h, chave livre com gasto 10 de 50 → chave com US$ 40', () => {
    expect(
      decidirPelaFila('implementacao', 'medio', SONNET, ctx(10), contas, reservaAte15, MEIO_DIA),
    ).toEqual({
      decisao: {
        escolha: { executor: 'claude', conta: 'fabrica-api', modelo: 'sonnet' },
        trocou: { de: 'fabrica-reserva', motivo: 'sem_cota' },
      },
      orcamentoUsd: 40,
    })
  })

  test('às 15h01 a reserva voltou: a próxima tarefa já sai nela', () => {
    expect(
      decidirPelaFila('implementacao', 'medio', SONNET, ctx(10), contas, reservaAte15, QUINZE_E_UM),
    ).toMatchObject({ decisao: { escolha: { conta: 'fabrica-reserva' }, trocou: null } })
  })

  test('gasto igual ao teto: a chave não serve, espera a reserva (Review Focus 4)', () => {
    expect(
      decidirPelaFila('implementacao', 'medio', SONNET, ctx(50), contas, reservaAte15, MEIO_DIA),
    ).toEqual({ espera: QUINZE, motivo: 'sem_cota' })
  })

  test('a chave avisou falta de crédito (semCotaAte futuro) → pulada', () => {
    const sem = new Map([
      ['fabrica-reserva', QUINZE],
      ['fabrica-api', new Date('2026-12-01T13:00:00Z')],
    ])
    expect(
      decidirPelaFila('implementacao', 'medio', SONNET, ctx(0), contas, sem, MEIO_DIA),
    ).toEqual({ espera: new Date('2026-12-01T13:00:00Z'), motivo: 'sem_cota' })
  })

  test('chave desligada (fora das contas) e reserva sem cota → espera (Review Focus 3)', () => {
    expect(
      decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        ctx(0),
        [PRINCIPAL, RESERVA],
        reservaAte15,
        MEIO_DIA,
      ),
    ).toEqual({ espera: QUINZE, motivo: 'sem_cota' })
  })

  test('fila só com a reserva, fora do ar → espera sem hora, nunca outra conta (Review Focus 1)', () => {
    const soReserva = { contas: ['fabrica-reserva'], tetos: {} }
    expect(
      decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        ctx(0, soReserva),
        [PRINCIPAL, API],
        SEM_NADA,
        MEIO_DIA,
      ),
    ).toEqual({ espera: null, motivo: 'desligada' })
  })

  test('o dono tirou a chave da fila: reserva sem cota → espera, nunca a chave (Review Focus 2)', () => {
    const semChave = { contas: ['fabrica-reserva'], tetos: { 'fabrica-api': 50 } }
    expect(
      decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        ctx(0, semChave),
        contas,
        reservaAte15,
        MEIO_DIA,
      ),
    ).toEqual({ espera: QUINZE, motivo: 'sem_cota' })
  })

  test('primeira da fila é a chave sem teto restante → reserva com troca por teto', () => {
    const chavePrimeiro = {
      contas: ['fabrica-api', 'fabrica-reserva'],
      tetos: { 'fabrica-api': 50 },
    }
    expect(
      decidirPelaFila(
        'leitura',
        'medio',
        SONNET,
        ctx(60, chavePrimeiro),
        contas,
        SEM_NADA,
        MEIO_DIA,
      ),
    ).toEqual({
      decisao: {
        escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'sonnet' },
        trocou: { de: 'fabrica-api', motivo: 'teto' },
      },
      orcamentoUsd: null,
    })
  })

  describe('tetos e gastos por conta', () => {
    const TRES = {
      contas: ['fabrica-reserva', 'fabrica-api', 'fabrica-api-2'],
      tetos: { 'fabrica-api': 10, 'fabrica-api-2': 5 },
    }
    const API2 = { ...API, chave: 'fabrica-api-2', ordem: 1 }
    const tres = [PRINCIPAL, RESERVA, API, API2]
    const decidir = (gastos: [string, number][], ocupadas: string[] = []) =>
      decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        { fila: TRES, gastos: new Map(gastos), ocupadas: new Set(ocupadas) },
        tres,
        reservaAte15,
        MEIO_DIA,
      )

    test('a primeira chave no teto → a segunda, com o restante dela e o motivo da primeira conta', () => {
      expect(decidir([['fabrica-api', 10]])).toEqual({
        decisao: {
          escolha: { executor: 'claude', conta: 'fabrica-api-2', modelo: 'sonnet' },
          trocou: { de: 'fabrica-reserva', motivo: 'sem_cota' },
        },
        orcamentoUsd: 5,
      })
    })

    test('o orçamento é o restante da conta escolhida', () => {
      expect(decidir([['fabrica-api', 2.5]])).toMatchObject({
        decisao: { escolha: { conta: 'fabrica-api' } },
        orcamentoUsd: 7.5,
      })
    })

    test('a primeira chave ocupada → a segunda', () => {
      expect(decidir([], ['fabrica-api'])).toMatchObject({
        decisao: { escolha: { conta: 'fabrica-api-2' } },
        orcamentoUsd: 5,
      })
    })

    test('as duas chaves no teto → espera a reserva', () => {
      expect(
        decidir([
          ['fabrica-api', 10],
          ['fabrica-api-2', 6],
        ]),
      ).toEqual({ espera: QUINZE, motivo: 'sem_cota' })
    })
  })

  test('chave ocupada é pulada como sem cota: [chave, reserva] → reserva, troca por ocupada', () => {
    const chavePrimeiro = {
      contas: ['fabrica-api', 'fabrica-reserva'],
      tetos: { 'fabrica-api': 50 },
    }
    expect(
      decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        { ...ctx(0, chavePrimeiro), ocupadas: new Set(['fabrica-api']) },
        contas,
        SEM_NADA,
        MEIO_DIA,
      ),
    ).toEqual({
      decisao: {
        escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'sonnet' },
        trocou: { de: 'fabrica-api', motivo: 'ocupada' },
      },
      orcamentoUsd: null,
    })
  })

  test('reserva sem cota e chave ocupada → espera a reserva, com o motivo da primeira', () => {
    expect(
      decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        { ...ctx(0), ocupadas: new Set(['fabrica-api']) },
        contas,
        reservaAte15,
        MEIO_DIA,
      ),
    ).toEqual({ espera: QUINZE, motivo: 'sem_cota' })
  })

  test('só a chave na fila: ocupada → espera por ocupada; no teto → espera por teto', () => {
    const soChave = { contas: ['fabrica-api'], tetos: { 'fabrica-api': 50 } }
    const args = ['implementacao', 'medio', SONNET] as const
    expect(
      decidirPelaFila(
        ...args,
        { ...ctx(0, soChave), ocupadas: new Set(['fabrica-api']) },
        contas,
        SEM_NADA,
        MEIO_DIA,
      ),
    ).toEqual({ espera: null, motivo: 'ocupada' })
    expect(decidirPelaFila(...args, ctx(50, soChave), contas, SEM_NADA, MEIO_DIA)).toEqual({
      espera: null,
      motivo: 'teto',
    })
  })

  test('orçamento arredondado a 4 casas: gasto 0,3 e teto 10 → 9.7; gasto 1,1 + 2,2 e teto 5 → 1.7', () => {
    const orcamento = (gasto: number, teto: number) => {
      const d = decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        ctx(gasto, { contas: ['fabrica-api'], tetos: { 'fabrica-api': teto } }),
        contas,
        SEM_NADA,
        MEIO_DIA,
      )
      return 'orcamentoUsd' in d ? d.orcamentoUsd : undefined
    }
    expect(orcamento(0.3, 10)).toBe(9.7)
    // sem arredondar, 5 − 3,3000000000000003 = 1,6999999999999997
    expect(orcamento(1.1 + 2.2, 5)).toBe(1.7)
  })

  test('revisar com fila → conta da fila com o modelo da MATRIZ (opus)', () => {
    expect(decidirPelaFila('revisar', 'medio', SONNET, ctx(0), contas, SEM_NADA, MEIO_DIA)).toEqual(
      {
        decisao: {
          escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'opus' },
          trocou: null,
        },
        orcamentoUsd: null,
      },
    )
  })

  test('conta da fila sem o modelo da MATRIZ → usa o modelo escolhido', () => {
    const soSonnet = { ...RESERVA, modelos: ['sonnet'] }
    expect(
      decidirPelaFila('planejar', 'medio', SONNET, ctx(0), [soSonnet, API], SEM_NADA, MEIO_DIA),
    ).toMatchObject({ decisao: { escolha: { conta: 'fabrica-reserva', modelo: 'sonnet' } } })
  })

  test('chave de API sem chave salva é pulada: reserva sem cota → espera, motivo da primeira', () => {
    const semChave = { ...API, temChave: false }
    expect(
      decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        ctx(0),
        [PRINCIPAL, RESERVA, semChave],
        reservaAte15,
        MEIO_DIA,
      ),
    ).toEqual({ espera: QUINZE, motivo: 'sem_cota' })
    expect(
      decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        ctx(0),
        [PRINCIPAL, RESERVA, { ...API, temChave: true }],
        reservaAte15,
        MEIO_DIA,
      ),
    ).toMatchObject({
      decisao: {
        escolha: { conta: 'fabrica-api' },
        trocou: { de: 'fabrica-reserva', motivo: 'sem_cota' },
      },
    })
  })

  test('chave sem chave como primeira da fila → motivo desligada', () => {
    const f = { contas: ['fabrica-api', 'fabrica-reserva'], tetos: { 'fabrica-api': 50 } }
    expect(
      decidirPelaFila(
        'implementacao',
        'medio',
        SONNET,
        ctx(0, f),
        [RESERVA, { ...API, temChave: false }],
        SEM_NADA,
        MEIO_DIA,
      ),
    ).toMatchObject({
      decisao: { escolha: { conta: 'fabrica-reserva' }, trocou: { motivo: 'desligada' } },
    })
  })

  test('assinatura sem o modelo escolhido é pulada (desligada) e a próxima serve', () => {
    const opus = { executor: 'claude', conta: 'fabrica-reserva', modelo: 'opus' } as const
    const f = { contas: ['fabrica-reserva', 'fabrica'], tetos: {} }
    const reservaSoSonnet = { ...RESERVA, modelos: ['sonnet'] }
    expect(
      decidirPelaFila(
        'implementacao',
        'medio',
        opus,
        ctx(0, f),
        [PRINCIPAL, reservaSoSonnet],
        SEM_NADA,
        MEIO_DIA,
      ),
    ).toMatchObject({
      decisao: {
        escolha: { conta: 'fabrica', modelo: 'opus' },
        trocou: { de: 'fabrica-reserva', motivo: 'desligada' },
      },
    })
  })

  test('verificar ignora conta sem chave e sem o modelo', () => {
    expect(
      decidirPelaFila(
        'verificar',
        'alto',
        SONNET,
        ctx(0),
        [
          { ...RESERVA, modelos: [] },
          { ...API, temChave: false },
        ],
        SEM_NADA,
        MEIO_DIA,
      ),
    ).toMatchObject({ decisao: { escolha: { executor: 'conteiner' }, trocou: null } })
  })

  test('verificar com fila → contêiner, como hoje (F4)', () => {
    expect(
      decidirPelaFila('verificar', 'alto', SONNET, ctx(0), contas, SEM_NADA, MEIO_DIA),
    ).toEqual({
      decisao: { escolha: { executor: 'conteiner', conta: null, modelo: null }, trocou: null },
      orcamentoUsd: null,
    })
  })

  describe('rotear com a fila', () => {
    const todas = [...TODAS, API]
    const doWorker = (...chaves: string[]) => ({
      todas,
      doWorker: new Set(chaves),
      ligadas: new Set(todas.map((c) => c.chave)),
    })

    test('reserva sem cota → a chave deste worker, com o orçamento restante', () => {
      expect(
        rotear(
          'implementacao',
          'medio',
          doWorker('fabrica', 'fabrica-api'),
          reservaAte15,
          MEIO_DIA,
          'claude:sonnet',
          ctx(10),
        ),
      ).toEqual({
        escolha: { executor: 'claude', conta: 'fabrica-api', modelo: 'sonnet' },
        contaPrevista: 'fabrica-reserva',
        orcamentoUsd: 40,
      })
    })

    test('paraOWorker com fila: worker sem a conta decidida → null (não troca pela dele)', () => {
      expect(
        rotear(
          'implementacao',
          'medio',
          doWorker('fabrica'),
          SEM_NADA,
          MEIO_DIA,
          'claude:sonnet',
          ctx(0),
        ),
      ).toBeNull()
      const decisao = {
        escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'sonnet' },
        trocou: null,
      } as const
      expect(
        paraOWorker(
          decisao,
          todas,
          new Set(['fabrica']),
          new Set(todas.map((c) => c.chave)),
          SEM_NADA,
          MEIO_DIA,
          { orcamentoUsd: null },
        ),
      ).toBeNull()
    })

    test('verificar com fila → contêiner, como hoje', () => {
      expect(
        rotear('verificar', 'alto', doWorker(), SEM_NADA, MEIO_DIA, 'claude:sonnet', ctx(0)),
      ).toEqual({
        escolha: { executor: 'conteiner', conta: null, modelo: null },
        contaPrevista: null,
      })
    })

    test('fila vazia → caminho de hoje', () => {
      const vazia = ctx(0, { contas: [], tetos: {} })
      expect(
        rotear('revisar', 'medio', doWorker('fabrica'), SEM_NADA, MEIO_DIA, null, vazia),
      ).toEqual(rotear('revisar', 'medio', doWorker('fabrica'), SEM_NADA, MEIO_DIA, null))
    })

    test('rotear sem fila nunca devolve fabrica-api, mesmo com todas as assinaturas sem cota', () => {
      const tudoSemCota = semCota('fabrica', 'fabrica-reserva', 'fabrica-codex', 'fabrica-agy')
      const tarefas = [
        'implementacao',
        'leitura',
        'desenho',
        'revisar',
        'planejar',
        'criticar',
      ] as const
      for (const tarefa of tarefas) {
        for (const escolhido of [null, 'claude:sonnet', 'claude:opus']) {
          for (const fila of [null, ctx(0, { contas: [], tetos: {} })]) {
            const r = rotear(
              tarefa,
              'alto',
              doWorker('fabrica', 'fabrica-reserva', 'fabrica-api'),
              tudoSemCota,
              AGORA,
              escolhido,
              fila,
            )
            expect(r?.escolha.conta).not.toBe('fabrica-api')
          }
        }
      }
      // só a chave declarada e livre: mesmo assim, sem fila, espera
      const soChave = {
        todas: [API],
        doWorker: new Set(['fabrica-api']),
        ligadas: new Set(['fabrica-api']),
      }
      expect(rotear('implementacao', 'medio', soChave, SEM_NADA, AGORA, null)).toBeNull()
      expect(rotear('revisar', 'medio', soChave, SEM_NADA, AGORA, 'claude:sonnet')).toBeNull()
    })

    test('decidir e paraOWorker sem fila ignoram a conta api', () => {
      const sem = semCota('fabrica', 'fabrica-reserva', 'fabrica-codex', 'fabrica-agy')
      expect(decidir('implementacao', 'medio', todas, sem, AGORA, null)).toBeNull()
      const dono = { executor: 'claude', conta: 'fabrica-api', modelo: 'sonnet' } as const
      expect(decidir('leitura', 'medio', todas, SEM_NADA, AGORA, dono)).toEqual({
        escolha: { executor: 'claude', conta: 'fabrica', modelo: 'sonnet' },
        trocou: { de: 'fabrica-api', motivo: 'desligada' },
      })
      const regraNaReserva = {
        escolha: { executor: 'claude', conta: 'fabrica-reserva', modelo: 'sonnet' },
        trocou: null,
      } as const
      const ligadas = new Set(todas.map((c) => c.chave))
      expect(
        paraOWorker(regraNaReserva, todas, new Set(['fabrica-api']), ligadas, SEM_NADA, AGORA),
      ).toBeNull()
      const naChave = {
        escolha: { executor: 'claude', conta: 'fabrica-api', modelo: 'sonnet' },
        trocou: null,
      } as const
      expect(
        paraOWorker(naChave, todas, new Set(['fabrica-api', 'fabrica']), ligadas, SEM_NADA, AGORA)
          ?.escolha.conta,
      ).toBe('fabrica')
    })

    test('rotearNaFila: a fila manda esperar → rotada null com a hora em que a reserva volta', () => {
      const soReserva = ctx(0, { contas: ['fabrica-reserva'], tetos: {} })
      const args = [
        'implementacao',
        'medio',
        doWorker('fabrica', 'fabrica-reserva'),
        reservaAte15,
        MEIO_DIA,
        'claude:sonnet',
        soReserva,
      ] as const
      expect(rotearNaFila(...args)).toEqual({
        rotada: null,
        esperaDaFila: { voltaEm: QUINZE, motivo: 'sem_cota' },
      })
      expect(rotear(...args)).toBeNull()
    })

    test('rotearNaFila: decidida pela fila → a mesma rotada de rotear, sem espera', () => {
      const args = [
        'implementacao',
        'medio',
        doWorker('fabrica', 'fabrica-api'),
        reservaAte15,
        MEIO_DIA,
        'claude:sonnet',
        ctx(10),
      ] as const
      expect(rotearNaFila(...args)).toEqual({ rotada: rotear(...args), esperaDaFila: null })
    })

    test('fila do Codex: revisar, planejar e criticar ignoram a fila e seguem no Claude (D1)', () => {
      const filaCodex = ctx(0, { contas: ['fabrica-codex'], tetos: {} })
      const contas = doWorker('fabrica', 'fabrica-codex')
      for (const tarefa of ['revisar', 'planejar', 'criticar'] as const) {
        const comFila = rotearNaFila(
          tarefa,
          'medio',
          contas,
          SEM_NADA,
          MEIO_DIA,
          'codex:gpt-6.2-sol',
          filaCodex,
        )
        expect(comFila).toEqual({
          rotada: rotear(tarefa, 'medio', contas, SEM_NADA, MEIO_DIA, null),
          esperaDaFila: null,
        })
        expect(comFila.rotada?.escolha).toMatchObject({ executor: 'claude', conta: 'fabrica' })
      }
      // a etapa segue a fila do Codex
      expect(
        rotearNaFila(
          'implementacao',
          'medio',
          contas,
          SEM_NADA,
          MEIO_DIA,
          'codex:gpt-6.2-sol',
          filaCodex,
        ).rotada?.escolha,
      ).toMatchObject({ executor: 'codex', conta: 'fabrica-codex' })
    })

    test('rotearNaFila sem fila → a rotada de hoje, sem espera da fila', () => {
      const args = ['revisar', 'medio', doWorker('fabrica'), SEM_NADA, MEIO_DIA, null] as const
      expect(rotearNaFila(...args)).toEqual({ rotada: rotear(...args), esperaDaFila: null })
    })

    test('chave ocupada e sem outra conta livre → espera com o motivo ocupada', () => {
      const ocupada = {
        ...ctx(10, { contas: ['fabrica-api', 'fabrica-reserva'], tetos: { 'fabrica-api': 50 } }),
        ocupadas: new Set(['fabrica-api']),
      }
      const args = [
        'implementacao',
        'medio',
        doWorker('fabrica', 'fabrica-api'),
        reservaAte15,
        MEIO_DIA,
        'claude:sonnet',
        ocupada,
      ] as const
      expect(rotearNaFila(...args)).toEqual({
        rotada: null,
        esperaDaFila: { voltaEm: QUINZE, motivo: 'ocupada' },
      })
      expect(rotear(...args)).toBeNull()
    })

    test('decidirNoEstudio ignora a conta api', () => {
      const opus = { executor: 'claude' as const, conta: 'fabrica', modelo: 'opus' }
      const sem = semCota('fabrica', 'fabrica-reserva')
      expect(decidirNoEstudio(opus, todas, new Set(todas.map((c) => c.chave)), sem, AGORA)).toEqual(
        { espera: DEPOIS },
      )
    })
  })
})
