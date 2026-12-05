import { describe, expect, test } from 'vitest'
import {
  esperaDoDono,
  montarTela,
  type EntradaDaTela,
  type MensagemLida,
  type RevisaoLida,
} from './tela-do-planejamento'
import {
  AVISO_DAS_FALHAS,
  AVISO_DO_CRITICO,
  AVISO_DO_PLANO_INVALIDO,
} from './avisos-do-planejamento'

const pergunta = (texto: string): MensagemLida => ({
  autor: 'fabrica',
  tipo: 'pergunta',
  texto,
  opcao: null,
  pergunta: {
    contexto: 'Porque sim.',
    opcoes: [
      { rotulo: 'Os dois', consequencia: '', recomendada: true },
      { rotulo: 'Só o real', consequencia: '', recomendada: false },
    ],
  },
})
const resposta = (opcao: string): MensagemLida => ({
  autor: 'dono',
  tipo: 'resposta',
  texto: opcao,
  opcao,
  pergunta: null,
})
const revisao = (mais: Partial<RevisaoLida> = {}): RevisaoLida => ({
  id: 'r1',
  numero: 1,
  estado: 'validada',
  hash: 'h1',
  conteudo: {
    objetivo: 'Ver o custo.',
    entregas: ['Página Custos'],
    foraDoEscopo: ['Enviar ao cliente'],
    riscos: [],
    estimativa: { etapas: 2, horas: 2, cota: 'media' },
  },
  etapas: [
    { chave: 'dados', tipo: 'implementacao' },
    { chave: 'pagina', tipo: 'implementacao' },
  ],
  problemas: [],
  critica: null,
  aprovadaPelaPolitica: false,
  ...mais,
})
const entrada = (mais: Partial<EntradaDaTela> = {}): EntradaDaTela => ({
  temTela: false,
  mensagens: [],
  turnoEmCurso: null,
  ultima: null,
  aprovada: null,
  ...mais,
})

describe('montarTela', () => {
  test('começo: entender, com a Fábrica pensando', () => {
    expect(montarTela(entrada({ turnoEmCurso: 'planejar' }))).toMatchObject({
      passo: 'entender',
      pensando: true,
      pergunta: null,
      plano: null,
    })
  })

  test('pergunta aberta: decidir; respostas viram selos', () => {
    const t = montarTela(
      entrada({ mensagens: [pergunta('Para quem?'), resposta('Só você'), pergunta('Real?')] }),
    )
    expect(t.passo).toBe('decidir')
    expect(t.respondidas).toEqual([{ pergunta: 'Para quem?', resposta: 'Só você' }])
    expect(t.pergunta?.pergunta.opcoes[0]!.rotulo).toBe('Os dois')
  })

  test('o rascunho que vem com a pergunta forma o plano ao lado', () => {
    const p = pergunta('Real?')
    p.pergunta!.rascunho = { objetivo: 'Ver o custo.', entregas: ['Página Custos'] }
    const t = montarTela(entrada({ mensagens: [p] }))
    expect(t.plano).toMatchObject({
      numero: 0,
      rascunho: true,
      dependeDaResposta: true,
      objetivo: 'Ver o custo.',
      entregas: ['Página Custos'],
    })
    expect(t.pensando).toBe(false)
  })

  test('sem pergunta nem versão para aprovar, a vez é da Fábrica (pensando)', () => {
    expect(
      montarTela(entrada({ mensagens: [pergunta('Real?'), resposta('Os dois')] })).pensando,
    ).toBe(true)
  })

  test('plano validado: crítica, rascunho, sem botão de aprovar', () => {
    const t = montarTela(entrada({ ultima: revisao() }))
    expect(t).toMatchObject({ passo: 'critica', aprovar: null })
    expect(t.plano).toMatchObject({
      rascunho: true,
      objetivo: 'Ver o custo.',
      numeros: { etapas: 2, horas: 2, cota: 'media' },
      critica: 'espera',
    })
  })

  test('criticada: aprovar a versão exata; nunca com turno em curso', () => {
    const r = revisao({
      estado: 'criticada',
      critica: { veredito: 'aprovado', achados: [] },
    })
    expect(montarTela(entrada({ ultima: r })).aprovar).toEqual({
      revisaoId: 'r1',
      hash: 'h1',
      numero: 1,
    })
    expect(montarTela(entrada({ ultima: r, turnoEmCurso: 'planejar' })).aprovar).toBeNull()
  })

  test('pedido de ajuste depois da versão: some o aprovar e a Fábrica pensa', () => {
    const r = revisao({ estado: 'criticada', critica: { veredito: 'aprovado', achados: [] } })
    const t = montarTela(
      entrada({
        ultima: r,
        mensagens: [
          { autor: 'dono', tipo: 'resposta', texto: 'Mude X', opcao: null, pergunta: null },
        ],
      }),
    )
    expect(t).toMatchObject({ aprovar: null, pensando: true })
  })

  test('pedido do dono que a versão não leu (mesmo com a mensagem do crítico por último)', () => {
    const r = revisao({ estado: 'criticada', critica: { veredito: 'aprovado', achados: [] } })
    const t = montarTela(
      entrada({
        ultima: r,
        pedidoNaoLido: true,
        mensagens: [{ autor: 'fabrica', tipo: 'plano', texto: 'ok', opcao: null, pergunta: null }],
      }),
    )
    expect(t).toMatchObject({ aprovar: null, pensando: true })
  })

  test('demanda encerrada: nada para aprovar nem esperar', () => {
    const r = revisao({ estado: 'criticada', critica: { veredito: 'aprovado', achados: [] } })
    expect(montarTela(entrada({ ultima: r, encerrada: true }))).toMatchObject({
      aprovar: null,
      pensando: false,
    })
  })

  test('plano aprovado que mudou mostra o que saiu e o que entrou', () => {
    const aprovada = revisao({ estado: 'substituida' })
    const nova = revisao({
      id: 'r2',
      numero: 2,
      estado: 'criticada',
      conteudo: { objetivo: 'Ver o custo.', entregas: ['Página Custos por projeto'] },
    })
    expect(montarTela(entrada({ ultima: nova, aprovada })).mudou).toEqual({
      aprovada: 1,
      nova: 2,
      saiu: ['Página Custos'],
      entrou: ['Página Custos por projeto'],
    })
  })

  test('aprovado: passo final; aviso da Fábrica aparece', () => {
    const t = montarTela(
      entrada({
        ultima: revisao({ estado: 'aprovada' }),
        mensagens: [
          {
            autor: 'fabrica',
            tipo: 'aviso',
            texto: 'Falhou 3 vezes.',
            opcao: null,
            pergunta: null,
          },
        ],
      }),
    )
    expect(t).toMatchObject({ passo: 'aprovado', ultimoAviso: 'Falhou 3 vezes.' })
  })
})

describe('esperaDoDono', () => {
  const datas = {
    pergunta: new Date('2026-11-29T10:00:00.000Z'),
    revisao: new Date('2026-11-29T11:00:00.000Z'),
  }
  const criticada = revisao({
    numero: 3,
    estado: 'criticada',
    critica: { veredito: 'aprovado', achados: [] },
  })

  test('pergunta pendente: texto, contexto, opções e desde quando', () => {
    const p = pergunta('Real?')
    expect(esperaDoDono(montarTela(entrada({ mensagens: [p] })), datas)).toEqual({
      momento: 'pergunta',
      texto: 'Real?',
      contexto: 'Porque sim.',
      opcoes: p.pergunta!.opcoes,
      desde: datas.pergunta,
    })
  })

  test('versão para aprovar: número, objetivo e desde quando', () => {
    expect(esperaDoDono(montarTela(entrada({ ultima: criticada })), datas)).toEqual({
      momento: 'aprovar',
      numero: 3,
      objetivo: 'Ver o custo.',
      mudanca: null,
      porQue: [],
      desde: datas.revisao,
    })
  })

  test('versão para aprovar leva os motivos que a consulta calculou', () => {
    const porQue = ['O crítico apontou um risco médio: Falta paginação.', 'A demanda tem tela.']
    expect(esperaDoDono(montarTela(entrada({ ultima: criticada })), datas, porQue)).toMatchObject({
      momento: 'aprovar',
      porQue,
    })
  })

  test('na vez da Fábrica não há espera', () => {
    expect(esperaDoDono(montarTela(entrada()), datas)).toBeNull()
    expect(
      esperaDoDono(
        montarTela(entrada({ mensagens: [pergunta('Real?')], turnoEmCurso: 'planejar' })),
        datas,
      ),
    ).toBeNull()
    expect(
      esperaDoDono(montarTela(entrada({ ultima: criticada, pedidoNaoLido: true })), datas),
    ).toBeNull()
  })

  test('demanda encerrada não espera o dono, nem com pergunta aberta', () => {
    for (const mais of [{ mensagens: [pergunta('Real?')] }, { ultima: criticada }]) {
      expect(esperaDoDono(montarTela(entrada({ ...mais, encerrada: true })), datas)).toBeNull()
    }
  })

  const aviso = (texto: string): MensagemLida => ({
    autor: 'fabrica',
    tipo: 'aviso',
    texto,
    opcao: null,
    pergunta: null,
  })
  const datasComAviso = { ...datas, aviso: new Date('2026-11-30T18:21:07.000Z') }
  const invalida = revisao({ numero: 3, estado: 'invalida', problemas: ['verificacao: longa'] })

  test('três versões inválidas: o aviso espera o dono, com os problemas da conferência', () => {
    const t = montarTela(entrada({ ultima: invalida, mensagens: [aviso(AVISO_DO_PLANO_INVALIDO)] }))
    expect(esperaDoDono(t, datasComAviso)).toEqual({
      momento: 'aviso',
      texto: AVISO_DO_PLANO_INVALIDO,
      contexto: 'verificacao: longa',
      desde: datasComAviso.aviso,
    })
  })

  test('crítico insatisfeito: o contexto são os apontamentos do crítico', () => {
    const ajustar = revisao({
      numero: 3,
      critica: { veredito: 'ajustar', achados: [{ gravidade: 'alta', texto: 'Falta o teste.' }] },
    })
    const t = montarTela(entrada({ ultima: ajustar, mensagens: [aviso(AVISO_DO_CRITICO)] }))
    expect(esperaDoDono(t, datasComAviso)).toMatchObject({
      momento: 'aviso',
      contexto: 'Falta o teste.',
    })
  })

  test('falhas seguidas, mesmo com o plano aprovado: espera o dono, sem contexto', () => {
    const aprovada = revisao({ estado: 'aprovada', problemas: ['velho'] })
    const t = montarTela(
      entrada({ ultima: aprovada, mensagens: [resposta('Mude X'), aviso(AVISO_DAS_FALHAS)] }),
    )
    expect(esperaDoDono(t, datasComAviso)).toMatchObject({ momento: 'aviso', contexto: '' })
  })

  test('aviso que só informa (tela sem rota) não espera o dono: a Fábrica segue', () => {
    const t = montarTela(
      entrada({ ultima: revisao(), mensagens: [aviso('A tela /x não tem rota no teste.')] }),
    )
    expect(t.pensando).toBe(true)
    expect(t.avisoQuePara).toBeNull()
    expect(esperaDoDono(t, datasComAviso)).toBeNull()
  })

  test('aviso não vale com a Fábrica trabalhando, com versão para aprovar nem sem a data', () => {
    const msgs = [aviso(AVISO_DAS_FALHAS)]
    expect(
      esperaDoDono(
        montarTela(entrada({ mensagens: msgs, turnoEmCurso: 'planejar' })),
        datasComAviso,
      ),
    ).toBeNull()
    expect(
      esperaDoDono(montarTela(entrada({ mensagens: msgs, ultima: criticada })), datasComAviso),
    ).toMatchObject({ momento: 'aprovar' })
    expect(esperaDoDono(montarTela(entrada({ mensagens: msgs })), datas)).toBeNull()
  })

  test('sem a data do momento não há espera', () => {
    const comPergunta = montarTela(entrada({ mensagens: [pergunta('Real?')] }))
    expect(esperaDoDono(comPergunta, { ...datas, pergunta: null })).toBeNull()
    const paraAprovar = montarTela(entrada({ ultima: criticada }))
    expect(esperaDoDono(paraAprovar, { ...datas, revisao: null })).toBeNull()
  })
})

describe('fontes usadas (K2)', () => {
  const fonte = { fonteId: 'f1', inicioSeg: 1630, ponto: 'Aviso pelo WhatsApp' }
  test('a versão do plano mostra as fontes citadas', () => {
    const t = montarTela(
      entrada({
        ultima: revisao({ conteudo: { ...(revisao().conteudo as object), fontes: [fonte] } }),
      }),
    )
    expect(t.plano?.fontes).toEqual([fonte])
  })
  test('o rascunho que veio com a pergunta também', () => {
    const p = pergunta('Sigo com o WhatsApp?')
    p.pergunta!.rascunho = { objetivo: 'Aviso de pedido pronto', fontes: [fonte] }
    expect(montarTela(entrada({ mensagens: [p] })).plano?.fontes).toEqual([fonte])
  })
  test('fonte mal formada fica de fora', () => {
    const t = montarTela(
      entrada({
        ultima: revisao({
          conteudo: { ...(revisao().conteudo as object), fontes: [{ fonteId: 3 }, fonte] },
        }),
      }),
    )
    expect(t.plano?.fontes).toEqual([fonte])
  })
})
