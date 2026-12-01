import { describe, expect, test } from 'vitest'
import {
  avisosDoPlano,
  lerEtapasDoPlano,
  conteudoDoPlanoSchema,
  etapasDaAprovacao,
  hashDoPlano,
  mudancaMaterial,
  validarPlano,
  type DefinicaoDaEtapa,
  type EtapaAnterior,
  type PlanoProposto,
} from './plano'

const etapa = (chave: string, mais: Partial<DefinicaoDaEtapa> = {}): DefinicaoDaEtapa => ({
  chave,
  tipo: 'implementacao',
  papel: 'engenheiro',
  instrucoes: 'Faça a coisa.',
  verificacao: 'pnpm test',
  repositorioId: 'repo-a',
  arquivos: ['src/x/**'],
  dependeDe: [],
  prioridade: 0,
  ...mais,
})

const conteudo = {
  objetivo: 'Ver o custo de cada cliente.',
  entregas: ['Página Custos'],
  foraDoEscopo: ['Enviar ao cliente'],
  riscos: ['Execuções antigas sem custo'],
  criterios: ['A página mostra um número por cliente'],
  suposicoes: ['Mês fechado'],
  estimativa: { etapas: 1, horas: 2, cota: 'media' as const },
  triagem: { risco: 'baixo' as const },
  reutilizacao: [],
  decisoes: [{ pergunta: 'Real ou estimado?', resposta: 'Os dois' }],
}

const plano = (mais: Partial<PlanoProposto> = {}): PlanoProposto => ({
  conteudo,
  etapas: [etapa('dados')],
  ...mais,
})

const ctx = { repositorioDaDemanda: 'repo-a', origem: 'planejador' as const }

describe('validarPlano', () => {
  test('plano completo e coerente não tem problemas', () => {
    expect(validarPlano(plano(), ctx)).toEqual([])
  })

  test('o planejador precisa entregar o conteúdo completo; o dono pelo script, não', () => {
    const solto = plano({ conteudo: { objetivo: 'x' } })
    expect(validarPlano(solto, ctx).join(' ')).toMatch(/entregas/)
    expect(validarPlano(solto, { ...ctx, origem: 'dono' })).toEqual([])
  })

  test('conteúdo que não é objeto é recusado até para o dono', () => {
    expect(validarPlano(plano({ conteudo: 'x' }), { ...ctx, origem: 'dono' })).not.toEqual([])
  })

  test('etapas: vazia, chave repetida, sem instruções, dependência ausente e ciclo', () => {
    expect(validarPlano(plano({ etapas: [] }), ctx)).toEqual([
      'O plano precisa de pelo menos uma etapa.',
    ])
    expect(validarPlano(plano({ etapas: [etapa('a'), etapa('a')] }), ctx).join()).toMatch(
      /repetida/,
    )
    expect(validarPlano(plano({ etapas: [etapa('a', { instrucoes: ' ' })] }), ctx).join()).toMatch(
      /sem instruções/,
    )
    expect(validarPlano(plano({ etapas: [etapa('a', { verificacao: '' })] }), ctx).join()).toMatch(
      /verificação/,
    )
    expect(validarPlano(plano({ etapas: [etapa('a', { dependeDe: ['b'] })] }), ctx).join()).toMatch(
      /depende de "b"/,
    )
    expect(
      validarPlano(
        plano({ etapas: [etapa('a', { dependeDe: ['b'] }), etapa('b', { dependeDe: ['a'] })] }),
        ctx,
      ).join(),
    ).toMatch(/ciclo/)
  })

  test('com código em outro repositório do projeto, o da demanda precisa ter código também', () => {
    const multi = { ...ctx, repositoriosDoProjeto: ['repo-a', 'repo-b'] }
    expect(
      validarPlano(plano({ etapas: [etapa('a', { repositorioId: 'repo-b' })] }), multi).join(),
    ).toMatch(/repositório da demanda/)
    expect(
      validarPlano(plano({ etapas: [etapa('a'), etapa('b', { repositorioId: 'repo-b' })] }), multi),
    ).toEqual([])
  })

  test('etapa em outro repositório ou em caminho protegido é recusada', () => {
    expect(
      validarPlano(plano({ etapas: [etapa('a', { repositorioId: 'repo-b' })] }), ctx).join(),
    ).toMatch(/projeto da demanda/)
    expect(
      validarPlano(
        plano({ etapas: [etapa('a', { arquivos: ['.claude/settings.json'] })] }),
        ctx,
      ).join(),
    ).toMatch(/protegid/)
    expect(validarPlano(plano({ etapas: [etapa('a', { arquivos: ['**'] })] }), ctx).join()).toMatch(
      /protegid/,
    )
  })

  test('caminhos com truques são recusados ou pegos como protegidos', () => {
    for (const a of ['./.claude/x', 'src/../.claude/x', '/.claude/**', 'src\\x']) {
      expect(validarPlano(plano({ etapas: [etapa('a', { arquivos: [a] })] }), ctx).join()).toMatch(
        /fora do padrão/,
      )
    }
    expect(
      validarPlano(plano({ etapas: [etapa('a', { arquivos: ['.Claude/x'] })] }), ctx).join(),
    ).toMatch(/protegid/)
    expect(
      validarPlano(plano({ etapas: [etapa('a', { arquivos: ['.env.local'] })] }), ctx).join(),
    ).toMatch(/protegid/)
  })

  test('com tela: precisa de desenho, e todo código depende dele (direto ou não)', () => {
    const comTela = { ...ctx, temTela: true }
    expect(validarPlano(plano(), comTela).join()).toMatch(/etapa de desenho/)
    const desenho = etapa('desenho', { tipo: 'desenho', arquivos: [], verificacao: '' })
    const ok = plano({
      conteudo: { ...conteudo, qa: [{ rota: '/custos', conferir: 'A página abre.' }] },
      etapas: [
        desenho,
        etapa('dados', { dependeDe: ['desenho'] }),
        etapa('tela', { dependeDe: ['dados'] }),
      ],
    })
    expect(validarPlano(ok, comTela)).toEqual([])
    const solto = plano({ etapas: [desenho, etapa('dados')] })
    expect(validarPlano(solto, comTela).join()).toMatch(/não depende do desenho/)
  })

  test('com tela, o planejador lista as telas do teste no navegador; rota só do próprio site', () => {
    const desenho = etapa('desenho', { tipo: 'desenho', arquivos: [], verificacao: '' })
    const etapas = [desenho, etapa('dados', { dependeDe: ['desenho'] })]
    const comTela = { ...ctx, temTela: true }
    expect(validarPlano(plano({ etapas }), comTela).join()).toMatch(/teste no navegador/)
    const comQa = {
      ...conteudo,
      qa: [{ rota: '/fabrica/operacao?aba=1', conferir: 'A tabela aparece.' }],
    }
    expect(validarPlano(plano({ etapas, conteudo: comQa }), comTela)).toEqual([])
    for (const rota of ['https://outro.site/x', '//outro.site', '/a/../b', 'sem-barra']) {
      const ruim = { ...conteudo, qa: [{ rota, conferir: 'x' }] }
      expect(validarPlano(plano({ etapas, conteudo: ruim }), comTela).join()).toMatch(/qa/)
    }
  })

  test('temTela com telasAprovadas aceita plano sem desenho (E10); qa continua exigido', () => {
    const comTelas = { ...ctx, temTela: true, telasAprovadas: true }
    const comQa = { ...conteudo, qa: [{ rota: '/agenda', conferir: 'Os horários aparecem.' }] }
    expect(validarPlano(plano({ conteudo: comQa }), comTelas)).toEqual([])
    expect(validarPlano(plano(), comTelas).join()).toMatch(/teste no navegador/)
  })

  test('temTela sem telas continua exigindo o desenho', () => {
    const semTelas = { ...ctx, temTela: true, telasAprovadas: false }
    expect(validarPlano(plano(), semTelas).join()).toMatch(/etapa de desenho/)
  })

  test('só uma etapa de desenho', () => {
    const d = (chave: string) => etapa(chave, { tipo: 'desenho', arquivos: [], verificacao: '' })
    expect(validarPlano(plano({ etapas: [d('d1'), d('d2')] }), ctx).join()).toMatch(/só uma etapa/)
  })

  test('desenho não mexe em arquivos e precisa de instruções', () => {
    const r = validarPlano(
      plano({ etapas: [etapa('d', { tipo: 'desenho', instrucoes: ' ', arquivos: ['src/x/**'] })] }),
      ctx,
    ).join()
    expect(r).toMatch(/instruções do desenho/)
    expect(r).toMatch(/não mexe em arquivos/)
  })

  test('etapa de implementação sem arquivos é recusada', () => {
    expect(validarPlano(plano({ etapas: [etapa('a', { arquivos: [] })] }), ctx).join()).toMatch(
      /arquivos/,
    )
  })
})

describe('rota do teste ligada à tela aprovada (E20)', () => {
  const TELA_A = '0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
  const TELA_B = '1c7a8b4f-2d3e-4f60-9bac-1d2e3f4a5b6c'
  const FORA = '2d8b9c50-3e4f-4071-8cbd-2e3f4a5b6c7d'
  const comTelas = {
    ...ctx,
    temTela: true,
    telasAprovadas: true,
    telasDaDemanda: [
      { telaId: TELA_A, nome: 'Escolher horário' },
      { telaId: TELA_B, nome: 'Confirmar horário' },
    ],
  }
  const comQa = (qa: unknown[]) => plano({ conteudo: { ...conteudo, qa } })

  test('qa com tela aprovada passa', () => {
    const p = comQa([
      { rota: '/agenda', conferir: 'Os horários aparecem.', tela: TELA_A },
      { rota: '/agenda/confirmar', conferir: 'O resumo aparece.', tela: TELA_B },
    ])
    expect(validarPlano(p, comTelas)).toEqual([])
    expect(avisosDoPlano(p, comTelas)).toEqual([])
  })

  test('qa com tela de fora reprova com a mensagem', () => {
    const p = comQa([{ rota: '/agenda', conferir: 'Os horários aparecem.', tela: FORA }])
    expect(validarPlano(p, comTelas)).toContain(
      'A rota /agenda aponta uma tela que não está entre as aprovadas da demanda.',
    )
  })

  test('tela aprovada sem rota só avisa', () => {
    const p = comQa([{ rota: '/agenda', conferir: 'Os horários aparecem.', tela: TELA_A }])
    expect(validarPlano(p, comTelas)).toEqual([])
    expect(avisosDoPlano(p, comTelas)).toEqual([
      'A tela "Confirmar horário" não tem rota no teste no navegador.',
    ])
  })

  test('plano sem telas aprovadas ignora tela', () => {
    const p = comQa([{ rota: '/agenda', conferir: 'Os horários aparecem.', tela: FORA }])
    const semTelas = { ...ctx, temTela: true, telasAprovadas: true }
    expect(validarPlano(p, semTelas)).toEqual([])
    expect(validarPlano(p, { ...semTelas, telasDaDemanda: [] })).toEqual([])
    expect(avisosDoPlano(p, semTelas)).toEqual([])
  })

  test('duas rotas para a mesma tela reprovam', () => {
    const p = comQa([
      { rota: '/agenda', conferir: 'Os horários aparecem.', tela: TELA_A },
      { rota: '/agenda/hoje', conferir: 'Os de hoje aparecem.', tela: TELA_A },
      { rota: '/agenda/confirmar', conferir: 'O resumo aparece.', tela: TELA_B },
    ])
    expect(validarPlano(p, comTelas)).toEqual([
      'As rotas /agenda e /agenda/hoje apontam a mesma tela; cada tela aprovada tem uma rota só.',
    ])
  })

  test('tela que não é uuid é recusada pelo schema', () => {
    const p = comQa([{ rota: '/agenda', conferir: 'Os horários aparecem.', tela: 'tela-1' }])
    expect(validarPlano(p, comTelas).join()).toMatch(/qa\.0\.tela/)
  })
})

describe('hashDoPlano', () => {
  test('cobre conteúdo e etapas, sem depender da ordem das chaves', () => {
    const a = hashDoPlano(plano())
    expect(hashDoPlano({ etapas: plano().etapas, conteudo: { ...conteudo } })).toBe(a)
    expect(hashDoPlano(plano({ etapas: [etapa('dados', { instrucoes: 'Outra.' })] }))).not.toBe(a)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('mudancaMaterial', () => {
  test('mesma coisa não é mudança', () => {
    expect(mudancaMaterial(plano(), plano())).toEqual([])
  })

  test('texto de instrução, prioridade e suposição acrescida não são materiais', () => {
    const depois = plano({
      conteudo: { ...conteudo, suposicoes: [...conteudo.suposicoes, 'Sem filtros'] },
      etapas: [etapa('dados', { instrucoes: 'Mais claro.', prioridade: 3 })],
    })
    expect(mudancaMaterial(plano(), depois)).toEqual([])
  })

  test('as fontes citadas (reunião e minuto) não são materiais', () => {
    const fontes = [{ fonteId: '6f1c2a3b-1111-4222-8333-944455556666', inicioSeg: 10, ponto: 'X' }]
    expect(mudancaMaterial(plano(), plano({ conteudo: { ...conteudo, fontes } }))).toEqual([])
  })

  test('afrouxar a verificação e campo novo no conteúdo são materiais', () => {
    expect(
      mudancaMaterial(plano(), plano({ etapas: [etapa('dados', { verificacao: 'true' })] })),
    ).toEqual(['etapa dados: verificação'])
    expect(mudancaMaterial(plano(), plano({ conteudo: { ...conteudo, extra: 1 } }))).toEqual([
      'extra',
    ])
  })

  test('estreitar os arquivos não é material; ampliar é', () => {
    expect(
      mudancaMaterial(plano(), plano({ etapas: [etapa('dados', { arquivos: ['src/x/a.ts'] })] })),
    ).toEqual([])
    expect(
      mudancaMaterial(
        plano(),
        plano({ etapas: [etapa('dados', { arquivos: ['src/x/**', 'src/y/**'] })] }),
      ).join(),
    ).toMatch(/arquivos/)
  })

  test('objetivo, entregas, riscos, triagem, etapa nova e suposição removida são materiais', () => {
    const casos: PlanoProposto[] = [
      plano({ conteudo: { ...conteudo, objetivo: 'Outro.' } }),
      plano({ conteudo: { ...conteudo, entregas: ['Página Custos', 'CSV'] } }),
      plano({ conteudo: { ...conteudo, riscos: [] } }),
      plano({ conteudo: { ...conteudo, triagem: { risco: 'medio' } } }),
      plano({ conteudo: { ...conteudo, suposicoes: [] } }),
      plano({ etapas: [etapa('dados'), etapa('tela', { dependeDe: ['dados'] })] }),
      plano({ etapas: [etapa('dados', { tipo: 'leitura' })] }),
    ]
    for (const depois of casos) expect(mudancaMaterial(plano(), depois)).not.toEqual([])
  })

  test('descreve o que mudou em português', () => {
    const r = mudancaMaterial(plano(), plano({ conteudo: { ...conteudo, objetivo: 'Outro.' } }))
    expect(r).toEqual(['objetivo'])
  })
})

describe('etapasDaAprovacao', () => {
  const anterior = (id: string, d: DefinicaoDaEtapa, estado: EtapaAnterior['estado']) => ({
    id,
    definicao: d,
    estado,
  })

  test('etapa idêntica da revisão anterior é reaproveitada (feita, em curso ou pendente)', () => {
    const r = etapasDaAprovacao(
      [etapa('dados'), etapa('tela'), etapa('fila')],
      [
        anterior('e1', etapa('dados'), 'mergeada'),
        anterior('e2', etapa('tela'), 'executando'),
        anterior('e3', etapa('fila'), 'pendente'),
        anterior('e4', etapa('velha'), 'pendente'),
      ],
    )
    expect(r).toEqual([
      { chave: 'dados', reaproveita: 'e1' },
      { chave: 'tela', reaproveita: 'e2' },
      { chave: 'fila', reaproveita: 'e3' },
    ])
  })

  test('mesma chave com ajuste não material (texto, prioridade) é reaproveitada', () => {
    const r = etapasDaAprovacao(
      [etapa('dados', { instrucoes: 'Mais claro.', prioridade: 2 })],
      [anterior('e1', etapa('dados'), 'aguardando_gates')],
    )
    expect(r).toEqual([{ chave: 'dados', reaproveita: 'e1' }])
  })

  test('definição diferente, bloqueada ou cancelada começa de novo', () => {
    const r = etapasDaAprovacao(
      [etapa('dados', { tipo: 'leitura' }), etapa('tela'), etapa('fila')],
      [
        anterior('e1', etapa('dados'), 'concluida'),
        anterior('e2', etapa('tela'), 'bloqueada'),
        anterior('e3', etapa('fila'), 'cancelada'),
      ],
    )
    expect(r.map((x) => x.reaproveita)).toEqual([null, null, null])
  })
})

describe('conteudoDoPlanoSchema', () => {
  test('aceita o conteúdo completo e recusa a estimativa com cota inventada', () => {
    expect(conteudoDoPlanoSchema.safeParse(conteudo).success).toBe(true)
    expect(
      conteudoDoPlanoSchema.safeParse({
        ...conteudo,
        estimativa: { ...conteudo.estimativa, cota: 'x' },
      }).success,
    ).toBe(false)
  })
})

describe('fontes usadas no plano (K2)', () => {
  const fonte = {
    fonteId: '6f1c2a3b-1111-4222-8333-944455556666',
    inicioSeg: 1630,
    ponto: 'Aviso pelo WhatsApp',
  }
  test('o plano cita a reunião e o minuto', () => {
    expect(conteudoDoPlanoSchema.safeParse({ ...conteudo, fontes: [fonte] }).success).toBe(true)
  })
  test('minuto negativo, id inventado ou mais de 10 fontes: recusa', () => {
    const com = (fontes: unknown) =>
      conteudoDoPlanoSchema.safeParse({ ...conteudo, fontes }).success
    expect(com([{ ...fonte, inicioSeg: -1 }])).toBe(false)
    expect(com([{ ...fonte, fonteId: 'F1' }])).toBe(false)
    expect(com(Array.from({ length: 11 }, () => fonte))).toBe(false)
  })
})

describe('lerEtapasDoPlano', () => {
  const boa = {
    chave: 'a',
    tipo: 'implementacao',
    papel: 'engenheiro',
    instrucoes: 'x',
    verificacao: 'pnpm test',
    repositorioId: 'r',
    arquivos: ['a.md'],
    dependeDe: [],
    prioridade: 0,
  }
  test('formato certo: as etapas', () => {
    expect(lerEtapasDoPlano([boa])).toMatchObject({ ok: true, etapas: [{ chave: 'a' }] })
  })
  test('formato errado: diz a etapa, o campo e o limite, para o planejador corrigir', () => {
    const r = lerEtapasDoPlano([boa, { ...boa, chave: 'b', verificacao: 'x'.repeat(1001) }])
    expect(r.ok).toBe(false)
    expect(!r.ok && r.problemas.join()).toMatch(/Etapa 2 \(b\).*verificacao.*1000/)
  })
  test('verificação de até 1000 caracteres passa', () => {
    expect(lerEtapasDoPlano([{ ...boa, verificacao: 'x'.repeat(1000) }]).ok).toBe(true)
  })
})
