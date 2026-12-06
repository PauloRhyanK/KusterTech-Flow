import { describe, expect, test } from 'vitest'
import { motivoParaGravar, proximoPasso, type FotoDaDemandaV2 } from './demandas-v2'

const SHA1 = 'a'.repeat(40)
const SHA2 = 'b'.repeat(40)
const PR1 = 'https://github.com/PauloRhyanK/KusterTech-Flow/pull/11'
const PR2 = 'https://github.com/PauloRhyanK/KusterTech-Flow/pull/12'

function foto(extra: Partial<FotoDaDemandaV2> = {}): FotoDaDemandaV2 {
  return {
    marco: 'recebida',
    espera: null,
    encerrada: false,
    tipo: null,
    revisao: { id: 'rev1', numero: 1, triagem: null },
    etapas: [{ chave: 'a', estado: 'pendente', prUrl: null, motivo: null, tentativas: 0 }],
    merges: {},
    parte: {
      chave: 'kustertech-flow',
      repositorio: 'PauloRhyanK/KusterTech-Flow',
      estado: 'PLANEJANDO',
      chegaAoAr: 'PUBLICACAO',
      pedidoId: null,
      commitAlvo: null,
    },
    ultimaTrava: null,
    travasEmitidas: 0,
    ...extra,
  }
}

const feitas = {
  etapas: [
    { chave: 'a', estado: 'mergeada' as const, prUrl: PR1, motivo: null, tentativas: 1 },
    { chave: 'b', estado: 'concluida' as const, prUrl: null, motivo: null, tentativas: 1 },
    { chave: 'c', estado: 'mergeada' as const, prUrl: PR2, motivo: null, tentativas: 1 },
  ],
  merges: {
    [PR1]: { numero: 11, sha: SHA1, em: '2026-11-28T10:00:00Z' },
    [PR2]: { numero: 12, sha: SHA2, em: '2026-11-28T11:00:00Z' },
  },
}

describe('proximoPasso', () => {
  test('planejar comigo: a etapa planejada espera o dono; o plano aprovado por ele a conclui em nome dele', () => {
    const f = foto({
      marco: 'planejada',
      espera: 'planejar_comigo',
      revisao: { id: 'rev1', numero: 2, triagem: null, aprovadaPorId: 'u1' },
    })
    expect(proximoPasso(f)).toMatchObject({
      tipo: 'evento',
      peloDono: 'u1',
      evento: { tipo: 'plano_entregue', dados: { artefato: null } },
    })
    // aprovação pela política nunca conclui o que espera o dono
    expect(
      proximoPasso({
        ...f,
        revisao: { ...f.revisao!, aprovadaPorId: null, aprovadaPelaPolitica: true },
      }),
    ).toBeNull()
  })

  test('entregue sem ninguém para assinar a publicação (PR de sessão, plano pela política): pede a publicação, não trava', () => {
    const p = proximoPasso(
      foto({
        marco: 'entregue',
        parte: { ...foto().parte, estado: 'FEITA', commitAlvo: SHA1 },
      }),
    )
    expect(p).toEqual({ tipo: 'publicar', commit: SHA1, parte: 'kustertech-flow' })
  })

  test('parte que ficou "não chegou" só porque ninguém pediu a publicação: o pedido sai agora, sem travar', () => {
    const p = proximoPasso(
      foto({
        marco: 'entregue',
        parte: { ...foto().parte, estado: 'NAO_CHEGOU', pedidoId: null, commitAlvo: SHA1 },
      }),
    )
    expect(p).toEqual({ tipo: 'publicar', commit: SHA1, parte: 'kustertech-flow' })
  })

  test('parte que não chegou depois de publicada (com pedido) continua pedindo o dono', () => {
    const p = proximoPasso(
      foto({
        marco: 'entregue',
        parte: { ...foto().parte, estado: 'NAO_CHEGOU', pedidoId: 'p1', commitAlvo: SHA1 },
      }),
    )
    expect(p).toMatchObject({ tipo: 'evento', evento: { tipo: 'travada' } })
  })

  test('quem já estava travada por "ninguém responde pela publicação" é destravada e segue', () => {
    const p = proximoPasso(
      foto({
        marco: 'entregue',
        espera: 'travada',
        esperaMotivo:
          'Ninguém responde pela publicação (plano aprovado pela política, demanda sem autor); publique pela fila.',
        ultimaTrava: 'travada:rev1:1',
        travasEmitidas: 1,
        parte: { ...foto().parte, estado: 'FEITA', commitAlvo: SHA1 },
      }),
    )
    expect(p).toMatchObject({ tipo: 'evento', evento: { tipo: 'destravada' } })
  })

  test('replanejando (revisão nova esperando o dono): nada, nem com tudo pronto', () => {
    expect(proximoPasso(foto({ replanejando: true }))).toBeNull()
    expect(proximoPasso(foto({ ...feitas, marco: 'desenvolvida', replanejando: true }))).toBeNull()
  })

  test('encerrada ou sem plano aprovado: nada', () => {
    expect(proximoPasso(foto({ encerrada: true }))).toBeNull()
    expect(proximoPasso(foto({ revisao: null }))).toBeNull()
  })

  test('recebida: triagem para a fila de agentes, com o que o plano trouxer', () => {
    const p = proximoPasso(
      foto({
        tipo: 'defeito',
        revisao: { id: 'rev1', numero: 1, triagem: { risco: 'medio', mexeEm: 'tela de demandas' } },
      }),
    )
    expect(p).toMatchObject({
      tipo: 'evento',
      chave: 'triagem:rev1',
      evento: {
        tipo: 'triagem',
        dados: {
          tipo: 'defeito',
          destino: 'fila_de_agentes',
          risco: 'medio',
          mexeEm: 'tela de demandas',
        },
      },
    })
  })

  test('triagem do plano com valor inválido cai no conservador', () => {
    const p = proximoPasso(
      foto({ revisao: { id: 'rev1', numero: 1, triagem: { risco: 'altíssimo' } } }),
    )
    expect(p).toMatchObject({ evento: { dados: { risco: 'baixo', destino: 'fila_de_agentes' } } })
  })

  test('planejada: plano criado apontando a revisão aprovada', () => {
    expect(proximoPasso(foto({ marco: 'planejada' }))).toMatchObject({
      chave: 'plano:rev1',
      evento: {
        tipo: 'plano_criado',
        dados: { plano: '.fabrica/planos/fabrica-2-rev1-r1.json', prUrl: null },
      },
    })
  })

  test('desenvolvida: espera todas as etapas terminarem bem', () => {
    expect(proximoPasso(foto({ marco: 'desenvolvida' }))).toBeNull()
    expect(
      proximoPasso(
        foto({
          marco: 'desenvolvida',
          ...feitas,
          etapas: [{ ...feitas.etapas[0]!, estado: 'aguardando_gates' }],
        }),
      ),
    ).toBeNull()
  })

  test('desenvolvida: espera o merge aparecer sincronizado', () => {
    expect(
      proximoPasso(
        foto({
          marco: 'desenvolvida',
          ...feitas,
          merges: { ...feitas.merges, [PR2]: { numero: 12, sha: null, em: null } },
        }),
      ),
    ).toBeNull()
  })

  test('desenvolvida: parte feita com o commit do último merge, depois conclui a etapa', () => {
    expect(proximoPasso(foto({ marco: 'desenvolvida', ...feitas }))).toEqual({
      tipo: 'evento',
      chave: 'parte_feita:rev1:kustertech-flow',
      evento: {
        tipo: 'parte_feita',
        dados: {
          parte: 'kustertech-flow',
          prs: [
            { url: PR1, numero: 11, mergeCommit: SHA1 },
            { url: PR2, numero: 12, mergeCommit: SHA2 },
          ],
          commit: SHA2,
          pendencias: [],
        },
      },
    })
    expect(
      proximoPasso(
        foto({ marco: 'desenvolvida', ...feitas, parte: { ...foto().parte, estado: 'FEITA' } }),
      ),
    ).toMatchObject({
      chave: 'desenvolvida:rev1',
      evento: { tipo: 'etapa_concluida', dados: { marco: 'desenvolvida' } },
    })
  })

  test('desenvolvida sem nenhum PR mergeado (só leitura): trava avisando que não há o que publicar', () => {
    expect(
      proximoPasso(
        foto({
          marco: 'desenvolvida',
          etapas: [{ chave: 'b', estado: 'concluida', prUrl: null, motivo: null, tentativas: 1 }],
        }),
      ),
    ).toMatchObject({
      evento: { tipo: 'travada', dados: { motivo: expect.stringMatching(/sem nenhuma mudança/) } },
    })
  })

  test('plano só de desenho, com o desenho aprovado: a demanda fecha como entregue, sem travar', () => {
    const soDesenho = foto({
      marco: 'desenvolvida',
      desenhoAprovado: 1,
      etapas: [
        {
          chave: 'd',
          estado: 'concluida',
          prUrl: null,
          motivo: null,
          tentativas: 1,
          tipo: 'desenho',
        },
        {
          chave: 'l',
          estado: 'concluida',
          prUrl: null,
          motivo: null,
          tentativas: 1,
          tipo: 'leitura',
        },
      ],
    })
    expect(proximoPasso(soDesenho)).toEqual({
      tipo: 'evento',
      chave: 'so_desenho:rev1',
      evento: { tipo: 'concluida_so_com_desenho', dados: {} },
    })
    // a trava que este motor emitiu antes desta regra sai primeiro; depois a demanda fecha
    expect(
      proximoPasso({ ...soDesenho, espera: 'travada', ultimaTrava: 'travada:rev1:1' }),
    ).toMatchObject({ evento: { tipo: 'destravada' } })
    // desenho ainda sem aprovação, ou plano com implementação sem PR: continua travando
    expect(proximoPasso({ ...soDesenho, desenhoAprovado: null })).toMatchObject({
      evento: { tipo: 'travada' },
    })
    expect(
      proximoPasso({
        ...soDesenho,
        etapas: [
          ...soDesenho.etapas,
          { chave: 'i', estado: 'concluida', prUrl: null, motivo: null, tentativas: 1 },
        ],
      }),
    ).toMatchObject({ evento: { tipo: 'travada' } })
    // uma versão anterior do plano já mergeou código, ou a parte já foi feita: trava para o dono
    expect(
      proximoPasso({ ...soDesenho, reposComMerge: ['PauloRhyanK/KusterTech-Flow'] }),
    ).toMatchObject({
      evento: { tipo: 'travada' },
    })
    expect(
      proximoPasso({
        ...soDesenho,
        parte: { ...soDesenho.parte, estado: 'FEITA', commitAlvo: SHA1 },
      }),
    ).toMatchObject({ evento: { tipo: 'travada' } })
  })

  test('entregue: pede publicação na fila só quando a parte chega por publicação', () => {
    const parte = { ...foto().parte, estado: 'FEITA' as const, commitAlvo: SHA2 }
    expect(proximoPasso(foto({ marco: 'entregue', parte }))).toEqual({
      tipo: 'publicar',
      commit: SHA2,
      parte: 'kustertech-flow',
    })
    expect(
      proximoPasso(foto({ marco: 'entregue', parte: { ...parte, pedidoId: 'p1' } })),
    ).toMatchObject({
      chave: 'entregue:rev1',
      evento: { tipo: 'etapa_concluida', dados: { marco: 'entregue' } },
    })
    expect(
      proximoPasso(
        foto({ marco: 'entregue', parte: { ...parte, chegaAoAr: 'VERSAO', estado: 'PUBLICANDO' } }),
      ),
    ).toMatchObject({ evento: { tipo: 'etapa_concluida' } })
  })

  test('no ar: a fila fecha sozinha', () => {
    expect(proximoPasso(foto({ marco: 'no_ar' }))).toBeNull()
  })

  test('a trava da etapa leva o detalhe estruturado (D3); sem a foto da etapa, só o motivo', () => {
    const etapas = [
      {
        chave: 'a',
        estado: 'bloqueada' as const,
        prUrl: PR1,
        motivo: 'escalar: verificação falhou (código 1)',
        tentativas: 3,
      },
    ]
    const travaDaEtapa = {
      chave: 'a',
      tipo: 'implementacao',
      instrucoes: 'Exportar a lista.',
      motivo: 'escalar: verificação falhou (código 1)',
      prUrl: PR1,
      falhasTecnicas: 0,
      correcoes: 2,
      execucoes: [
        {
          finalidade: 'verificar',
          encerradaEm: new Date('2026-12-04T10:00:00Z'),
          resultado: { tipo: 'verificacao', sha: 'a', codigo: 1 },
        },
      ],
    }
    const passo = proximoPasso(foto({ marco: 'desenvolvida', etapas, travaDaEtapa }))
    expect(passo).toMatchObject({
      evento: {
        tipo: 'travada',
        dados: {
          detalhe: {
            etapa: 'a',
            categoria: 'codigo',
            objetivo: 'Exportar a lista.',
            prUrl: PR1,
            correcoes: 2,
            tentativas: [{ acao: 'verificar', resultado: 'A verificação falhou (código 1)' }],
          },
        },
      },
    })
    const sem = proximoPasso(foto({ marco: 'desenvolvida', etapas }))
    expect(sem).toMatchObject({ evento: { tipo: 'travada' } })
    expect((sem as { evento: { dados: object } }).evento.dados).not.toHaveProperty('detalhe')
  })

  test('o teste no navegador esgotado leva os motivos dos turnos no detalhe', () => {
    const passo = proximoPasso(
      foto({
        marco: 'testada',
        teste: {
          possivel: true,
          esgotado: true,
          falhas: [
            {
              em: new Date('2026-12-04T10:00:00Z'),
              resultado: { tipo: 'falha_tecnica', motivo: 'o navegador falhou: X' },
            },
          ],
        },
      }),
    )
    expect(passo).toMatchObject({
      evento: {
        tipo: 'travada',
        dados: { detalhe: { etapa: 'teste no navegador', motivo: 'o navegador falhou: X' } },
      },
    })
  })

  test('etapa bloqueada trava a demanda para o dono; ao destravar, volta', () => {
    const bloqueada = {
      etapas: [
        {
          chave: 'a',
          estado: 'bloqueada' as const,
          prUrl: null,
          motivo: 'verificação falhou 3 vezes',
          tentativas: 4,
        },
      ],
    }
    const trava = proximoPasso(foto({ marco: 'desenvolvida', ...bloqueada }))
    expect(trava).toMatchObject({
      tipo: 'evento',
      chave: 'travada:rev1:1',
      evento: {
        tipo: 'travada',
        dados: { motivo: 'A etapa "a" travou: verificação falhou 3 vezes', url: null },
      },
    })
    expect(
      proximoPasso(foto({ marco: 'desenvolvida', ...bloqueada, espera: 'travada' })),
    ).toBeNull()
    expect(
      proximoPasso(
        foto({
          marco: 'desenvolvida',
          espera: 'travada',
          ultimaTrava: 'travada:rev1:1',
          travasEmitidas: 1,
        }),
      ),
    ).toMatchObject({ chave: 'travada:rev1:1:fim', evento: { tipo: 'destravada', dados: {} } })
  })

  test('trava de novo depois de destravar tem chave nova', () => {
    const b = {
      etapas: [
        { chave: 'a', estado: 'bloqueada' as const, prUrl: null, motivo: 'x', tentativas: 4 },
      ],
    }
    expect(proximoPasso(foto({ marco: 'desenvolvida', ...b, travasEmitidas: 1 }))).toMatchObject({
      chave: 'travada:rev1:2',
    })
  })

  test.each(['desenho', 'testada'])('marco %s (tela) trava avisando o dono', (marco) => {
    expect(proximoPasso(foto({ marco }))).toMatchObject({ evento: { tipo: 'travada' } })
  })

  test.each(['DESCARTADA', 'NAO_CHEGOU'] as const)(
    'parte %s trava em vez de parar em silêncio',
    (estado) => {
      expect(
        proximoPasso(
          foto({ marco: 'desenvolvida', ...feitas, parte: { ...foto().parte, estado } }),
        ),
      ).toMatchObject({
        evento: { tipo: 'travada' },
      })
    },
  )

  test('outra espera (do dono) segura tudo', () => {
    expect(proximoPasso(foto({ espera: 'decidir_destino' }))).toBeNull()
  })
})

describe('desenho (M4f)', () => {
  const desenho = (mais: Partial<NonNullable<FotoDaDemandaV2['desenho']>> = {}) => ({
    estado: 'aguardando_dono' as const,
    arquivoId: 'arq1',
    enviado: false,
    ...mais,
  })

  test('com etapa de desenho, a demanda no desenho não trava; sem ela, trava', () => {
    expect(
      proximoPasso(foto({ marco: 'desenho', desenho: desenho({ estado: 'executando' }) })),
    ).toBeNull()
    expect(proximoPasso(foto({ marco: 'desenho', desenho: null }))).toMatchObject({
      evento: { tipo: 'travada' },
    })
  })

  test('arquivo entregue vai à demanda como desenho_pronto (só quando ela chegou no desenho)', () => {
    expect(proximoPasso(foto({ marco: 'desenho', desenho: desenho() }))).toEqual({
      tipo: 'evento',
      chave: 'desenho:arq1',
      evento: { tipo: 'desenho_pronto', dados: { arquivoId: 'arq1' } },
    })
    // ainda planejada: espera a demanda chegar
    expect(proximoPasso(foto({ marco: 'planejada', desenho: desenho() }))).toMatchObject({
      evento: { tipo: 'plano_criado' },
    })
  })

  test('aprovado pelo dono libera a etapa; ajuste desta versão volta com o texto', () => {
    const enviado = desenho({ enviado: true })
    expect(
      proximoPasso(
        foto({ marco: 'desenvolvida', desenho: enviado, versaoDoDesenho: 1, desenhoAprovado: 1 }),
      ),
    ).toEqual({ tipo: 'desenho', decisao: { tipo: 'aprovado' } })
    expect(
      proximoPasso(
        foto({
          marco: 'desenho',
          desenho: enviado,
          versaoDoDesenho: 1,
          desenhoAprovado: null,
          ultimoAjuste: { versao: 1, texto: 'Botão maior' },
        }),
      ),
    ).toEqual({ tipo: 'desenho', decisao: { tipo: 'ajuste', texto: 'Botão maior' } })
    // esperando o dono decidir: nada
    expect(
      proximoPasso(
        foto({ marco: 'desenho', espera: 'aprovar_desenho', desenho: enviado, versaoDoDesenho: 1 }),
      ),
    ).toBeNull()
  })

  test('demanda que passou do desenho por outro caminho libera a etapa (pendente ou entregue)', () => {
    for (const estado of ['pendente', 'aguardando_dono'] as const) {
      expect(
        proximoPasso(
          foto({ marco: 'desenvolvida', desenho: desenho({ estado }), desenhoAprovado: 0 }),
        ),
      ).toEqual({ tipo: 'desenho', decisao: { tipo: 'aprovado' } })
    }
  })

  test('no planejamento (3 recusas) o ajuste não volta ao agente', () => {
    expect(
      proximoPasso(
        foto({
          marco: 'desenho',
          espera: 'planejar_comigo',
          desenho: desenho({ enviado: true }),
          versaoDoDesenho: 3,
          ultimoAjuste: { versao: 3, texto: 'x' },
        }),
      ),
    ).toBeNull()
  })

  test('etapa travada aparece mesmo com o desenho pendente', () => {
    expect(
      proximoPasso(
        foto({
          marco: 'desenho',
          desenho: desenho(),
          etapas: [{ chave: 'a', estado: 'bloqueada', prUrl: null, motivo: 'x', tentativas: 1 }],
        }),
      ),
    ).toMatchObject({ evento: { tipo: 'travada' } })
  })

  test('teste no navegador: espera o QA quando dá; trava sem como testar ou depois de 3 falhas', () => {
    expect(proximoPasso(foto({ marco: 'testada' }))).toMatchObject({ evento: { tipo: 'travada' } })
    expect(
      proximoPasso(foto({ marco: 'testada', teste: { possivel: true, esgotado: false } })),
    ).toBeNull()
    expect(
      proximoPasso(foto({ marco: 'testada', teste: { possivel: true, esgotado: true } })),
    ).toMatchObject({ evento: { tipo: 'travada' } })
  })
})

describe('mais de um repositório (M5c)', () => {
  const API = 'PauloRhyanK/flow-api'
  const entrada = foto().parte
  const outra = {
    chave: 'flow-api',
    repositorio: API,
    estado: 'PLANEJANDO' as const,
    chegaAoAr: 'PUBLICACAO' as const,
    pedidoId: null,
    commitAlvo: null,
  }
  const etapasEmDois = [
    { chave: 'a', estado: 'pendente' as const, prUrl: null, motivo: null, tentativas: 0 },
    {
      chave: 'b',
      estado: 'pendente' as const,
      prUrl: null,
      motivo: null,
      tentativas: 0,
      repositorio: API,
    },
  ]

  test('plano com etapa em outro repositório declara as partes antes de fechar o plano', () => {
    const p = proximoPasso(
      foto({
        marco: 'planejada',
        etapas: etapasEmDois,
        chegadaPorRepositorio: { [API]: 'versao' },
      }),
    )
    expect(p).toMatchObject({
      tipo: 'evento',
      chave: 'partes:rev1:flow-api,kustertech-flow',
      evento: { tipo: 'partes_planejadas' },
    })
    const partes = (
      p as unknown as { evento: { dados: { partes: { chave: string; chegaAoAr: string }[] } } }
    ).evento.dados.partes
    expect(partes.map((x) => x.chave)).toEqual(['kustertech-flow', 'flow-api'])
    expect(partes[1]!.chegaAoAr).toBe('versao')
    // com as duas partes, segue para o plano
    expect(
      proximoPasso(foto({ marco: 'planejada', etapas: etapasEmDois, partes: [entrada, outra] })),
    ).toMatchObject({ evento: { tipo: 'plano_criado' } })
  })

  test('replanejar sem o outro repositório tira a parte que ainda não começou', () => {
    const p = proximoPasso(
      foto({ marco: 'desenvolvida', etapas: [etapasEmDois[0]!], partes: [entrada, outra] }),
    )
    expect(p).toMatchObject({
      chave: 'partes:rev1:kustertech-flow',
      evento: { tipo: 'partes_planejadas' },
    })
    const partes = (p as unknown as { evento: { dados: { partes: { chave: string }[] } } }).evento
      .dados.partes
    expect(partes.map((x) => x.chave)).toEqual(['kustertech-flow'])
  })

  test('replanejar sem o repositório não tira a parte que já tem código mergeado', () => {
    expect(
      proximoPasso(
        foto({
          marco: 'desenvolvida',
          etapas: [etapasEmDois[0]!],
          partes: [entrada, { ...outra, estado: 'EM_CURSO' }],
          reposComMerge: [API],
        }),
      ),
    ).not.toMatchObject({ evento: { tipo: 'partes_planejadas' } })
  })

  test('etapa de leitura em outro repositório não vira parte', () => {
    const leitura = [etapasEmDois[0]!, { ...etapasEmDois[1]!, tipo: 'leitura' }]
    expect(proximoPasso(foto({ marco: 'planejada', etapas: leitura }))).toMatchObject({
      evento: { tipo: 'plano_criado' },
    })
  })

  test('depois do plano, a outra parte entra em curso', () => {
    expect(
      proximoPasso(foto({ marco: 'desenvolvida', etapas: etapasEmDois, partes: [entrada, outra] })),
    ).toMatchObject({ evento: { tipo: 'parte_planejada', dados: { parte: 'flow-api' } } })
  })

  test('cada parte é feita com os PRs do seu repositório; depois, desenvolvida', () => {
    const PR_API = 'https://github.com/PauloRhyanK/flow-api/pull/3'
    const etapas = [
      { chave: 'a', estado: 'mergeada' as const, prUrl: PR1, motivo: null, tentativas: 1 },
      {
        chave: 'b',
        estado: 'mergeada' as const,
        prUrl: PR_API,
        motivo: null,
        tentativas: 1,
        repositorio: API,
      },
    ]
    const merges = {
      [PR1]: { numero: 11, sha: SHA1, em: '2026-11-30T10:00:00Z' },
      [PR_API]: { numero: 3, sha: SHA2, em: '2026-11-30T11:00:00Z' },
    }
    const emCurso = { ...outra, estado: 'EM_CURSO' as const }
    const p1 = proximoPasso(
      foto({ marco: 'desenvolvida', etapas, merges, partes: [entrada, emCurso] }),
    )
    expect(p1).toMatchObject({
      evento: { tipo: 'parte_feita', dados: { parte: 'kustertech-flow', commit: SHA1 } },
    })
    const p2 = proximoPasso(
      foto({
        marco: 'desenvolvida',
        etapas,
        merges,
        partes: [{ ...entrada, estado: 'FEITA' }, emCurso],
      }),
    )
    expect(p2).toMatchObject({
      evento: { tipo: 'parte_feita', dados: { parte: 'flow-api', commit: SHA2 } },
    })
    const p3 = proximoPasso(
      foto({
        marco: 'desenvolvida',
        etapas,
        merges,
        partes: [
          { ...entrada, estado: 'FEITA' },
          { ...emCurso, estado: 'FEITA' },
        ],
      }),
    )
    expect(p3).toMatchObject({
      evento: { tipo: 'etapa_concluida', dados: { marco: 'desenvolvida' } },
    })
  })

  test('na entrega, cada parte por publicação pede a sua', () => {
    const p = proximoPasso(
      foto({
        marco: 'entregue',
        partes: [
          { ...entrada, estado: 'FEITA', chegaAoAr: 'VERSAO', commitAlvo: SHA1 },
          { ...outra, estado: 'FEITA', commitAlvo: SHA2 },
        ],
      }),
    )
    expect(p).toEqual({ tipo: 'publicar', commit: SHA2, parte: 'flow-api' })
  })
})

describe('telas aprovadas no Estúdio (E10)', () => {
  test('marco desenho sem etapa de desenho e com telas → aprovado pelo Estúdio (versão 0)', () => {
    expect(proximoPasso(foto({ marco: 'desenho', desenho: null, telasAprovadas: 2 }))).toEqual({
      tipo: 'evento',
      chave: 'desenho_estudio:rev1',
      evento: { tipo: 'desenho_aprovado', dados: { versao: 0, peloEstudio: true } },
    })
  })

  test('sem telas → a mensagem de hoje', () => {
    expect(
      proximoPasso(foto({ marco: 'desenho', desenho: null, telasAprovadas: 0 })),
    ).toMatchObject({
      evento: {
        tipo: 'travada',
        dados: { motivo: 'O plano não tem etapa de desenho; esta demanda precisa do dono.' },
      },
    })
  })

  test('com espera, nada: a Fábrica não move a demanda parada', () => {
    expect(
      proximoPasso(
        foto({ marco: 'desenho', desenho: null, telasAprovadas: 1, espera: 'aprovar_desenho' }),
      ),
    ).toBeNull()
  })

  test('com etapa de desenho no plano (tela que faltou), vale o desenho de hoje', () => {
    expect(
      proximoPasso(
        foto({
          marco: 'desenho',
          telasAprovadas: 2,
          desenho: { estado: 'aguardando_dono', arquivoId: 'arq1', enviado: false },
        }),
      ),
    ).toEqual({
      tipo: 'evento',
      chave: 'desenho:arq1',
      evento: { tipo: 'desenho_pronto', dados: { arquivoId: 'arq1' } },
    })
  })
})

describe('trava da máquina que vai ao dono', () => {
  const DA_MAQUINA =
    'a máquina falhou 10 vezes seguidas na verificação: a verificação estourou o tempo'
  const AO_DONO =
    'precisa do dono: a máquina continua falhando depois de 3 voltas automáticas (a verificação estourou o tempo)'
  const travada = (motivoDaEtapa: string, esperaMotivo: string) =>
    foto({
      marco: 'planejada',
      espera: 'travada',
      esperaMotivo,
      ultimaTrava: 'travada:rev1:1',
      travasEmitidas: 1,
      etapas: [
        { chave: 'a', estado: 'bloqueada', prUrl: null, motivo: motivoDaEtapa, tentativas: 3 },
      ],
    })

  test('a mesma etapa com o mesmo motivo não trava de novo', () => {
    expect(proximoPasso(travada(DA_MAQUINA, `A etapa "a" travou: ${DA_MAQUINA}`))).toBeNull()
  })

  test('quando a trava da máquina vai ao dono, a trava é emitida de novo com o motivo novo', () => {
    const passo = proximoPasso(travada(AO_DONO, `A etapa "a" travou: ${DA_MAQUINA}`))
    expect(passo).toMatchObject({
      tipo: 'evento',
      chave: 'travada:rev1:2',
      evento: { tipo: 'travada' },
    })
  })

  test('já emitida com o motivo do dono: não repete', () => {
    expect(proximoPasso(travada(AO_DONO, `A etapa "a" travou: ${AO_DONO}`))).toBeNull()
  })
})

describe('etapa travada sem motivo', () => {
  test.each([null, '', '  '])('o texto diz o estado da etapa (motivo %j)', (motivo) => {
    const passo = proximoPasso(
      foto({
        etapas: [{ chave: 'a', estado: 'bloqueada', prUrl: null, motivo, tentativas: 1 }],
      }),
    )
    expect(JSON.stringify(passo)).toContain(
      'A etapa \\"a\\" travou: ela está no estado \\"bloqueada\\" e não informou o motivo',
    )
  })
})

describe('motivo longo da trava', () => {
  test('até o máximo, devolve igual', () => {
    expect(motivoParaGravar('a'.repeat(4000))).toBe('a'.repeat(4000))
  })

  test('acima, guarda a primeira linha e o final do resto', () => {
    const gravado = motivoParaGravar(`começo\n${'a'.repeat(100)}FIM`, 20)
    expect(gravado).toBe('começo…aaaaaaaaaFIM')
  })

  test('não parte emoji em nenhuma das pontas', () => {
    for (const texto of ['😀'.repeat(400), `x${'😀'.repeat(400)}`])
      for (const max of [500, 501])
        expect(motivoParaGravar(texto, max)).not.toMatch(/\p{Surrogate}/u)
  })

  test('a trava gravada tem o começo e o fim, e a etapa é reconhecida', () => {
    const etapas = [
      {
        chave: 'x',
        estado: 'bloqueada' as const,
        prUrl: null,
        motivo: `escalar: ${'a'.repeat(5000)}FIM`,
        tentativas: 1,
      },
    ]
    const passo = proximoPasso(foto({ etapas }))
    if (passo?.tipo !== 'evento' || passo.evento.tipo !== 'travada') throw new Error('sem trava')
    const motivo = String(passo.evento.dados.motivo)
    expect(motivo.startsWith('A etapa "x" travou: escalar:')).toBe(true)
    expect(motivo.endsWith('FIM')).toBe(true)
    expect(motivo.length).toBeLessThanOrEqual(4000)
    // já travada na mesma etapa: reconhecida no texto gravado, não emite outra trava
    expect(proximoPasso(foto({ etapas, espera: 'travada', esperaMotivo: motivo }))).toBeNull()
    // e a troca de etapa é percebida a partir do texto gravado
    const outra = [{ ...etapas[0]!, chave: 'y' }]
    expect(
      proximoPasso(foto({ etapas: outra, espera: 'travada', esperaMotivo: motivo })),
    ).not.toBeNull()
  })
})
