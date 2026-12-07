import { describe, expect, test } from 'vitest'
import {
  ESPERA_DA_SESSAO_MS,
  MOTIVO_DA_SESSAO_FECHADA,
  RESPOSTA_DA_RECUSA_DA_SESSAO,
  retomadaDaExterna,
  sessaoQueSaiu,
  PREFIXO_SEM_PR,
  pedidoDaTentativaSemPr,
  levaPedido,
  pedidoDaRetomada,
  textoDaRetomadaDoMerge,
  aplicarConflitoComABase,
  devolverPorConflito,
  MAX_CORRECOES_DA_SESSAO,
  PREFIXO_DA_EXTERNA_REPROVADA,
  comentarioDaSaida,
  rodaNoAgente,
  PEDIDO_DO_CONFLITO,
  LIMITES_PADRAO,
  admitir,
  aplicarDecisaoDeGate,
  aplicarDecisaoDoDesenho,
  aplicarResultado,
  colidem,
  confirmarMerge,
  etapasElegiveis,
  iniciarExecucao,
  type Etapa,
} from './etapas'

/** O teto de antes da F3 (o padrão agora é o orçamento); os testes do mecanismo de teto usam este. */
const TETO_ANTIGO = { maxCorrecoes: 2, maxFalhasTecnicas: 3 }

test('o padrão deixa o orçamento ser o teto (F3)', () => {
  expect(LIMITES_PADRAO).toEqual({ maxCorrecoes: 50, maxFalhasTecnicas: 50 })
})

test('desenho e leitura ficam fora do orçamento: continuam travando na 3ª falha técnica', () => {
  for (const tipo of ['desenho', 'leitura'] as const) {
    const e = etapa('d', { estado: 'executando', tipo, falhasTecnicas: 2 })
    expect(aplicarResultado(e, { tipo: 'falha_tecnica', motivo: 'rede' }).estado).toBe('bloqueada')
  }
})

function etapa(id: string, extra: Partial<Etapa> = {}): Etapa {
  return {
    id,
    tipo: 'implementacao',
    repo: 'PauloRhyanK/KusterTech-Flow',
    arquivos: [`src/${id}/**`],
    dependeDe: [],
    prioridade: 0,
    criadaEm: '2026-11-27T10:00:00Z',
    estado: 'pendente',
    falhasTecnicas: 0,
    correcoes: 0,
    prUrl: null,
    motivo: null,
    ...extra,
  }
}

describe('etapasElegiveis', () => {
  test('pendente sem dependências é elegível', () => {
    expect(etapasElegiveis([etapa('a')])).toEqual(['a'])
  })

  test('dependências mergeadas ou concluídas liberam; outra em execução segura', () => {
    const etapas = [
      etapa('a', { estado: 'mergeada' }),
      etapa('b', { tipo: 'leitura', estado: 'concluida' }),
      etapa('c', { estado: 'executando' }),
      etapa('d', { dependeDe: ['a', 'b'] }),
      etapa('e', { dependeDe: ['a', 'c'] }),
    ]
    expect(etapasElegiveis(etapas)).toEqual(['d'])
  })

  test('dependência inexistente nunca libera', () => {
    expect(etapasElegiveis([etapa('a', { dependeDe: ['fantasma'] })])).toEqual([])
  })

  test('ciclo nunca libera e termina', () => {
    expect(
      etapasElegiveis([etapa('a', { dependeDe: ['b'] }), etapa('b', { dependeDe: ['a'] })]),
    ).toEqual([])
  })

  test.each(['bloqueada', 'cancelada', 'executando', 'aguardando_gates'] as const)(
    '%s nunca é elegível',
    (estado) => {
      expect(etapasElegiveis([etapa('a', { estado })])).toEqual([])
    },
  )
})

describe('iniciarExecucao', () => {
  test('pendente passa a executando e limpa o motivo', () => {
    expect(iniciarExecucao(etapa('a', { motivo: 'antes' }))).toMatchObject({
      estado: 'executando',
      motivo: null,
    })
  })

  test('outro estado não muda', () => {
    const e = etapa('a', { estado: 'mergeada' })
    expect(iniciarExecucao(e)).toBe(e)
  })
})

describe('aplicarResultado', () => {
  const executando = (extra: Partial<Etapa> = {}) => etapa('a', { estado: 'executando', ...extra })

  test('implementação com PR vai para os gates', () => {
    expect(
      aplicarResultado(executando(), { tipo: 'pr_aberto', prUrl: 'https://x/pull/1' }),
    ).toMatchObject({ estado: 'aguardando_gates', prUrl: 'https://x/pull/1' })
  })

  test('leitura sem PR é concluída', () => {
    expect(aplicarResultado(executando({ tipo: 'leitura' }), { tipo: 'sem_pr' }).estado).toBe(
      'concluida',
    )
  })

  test('leitura que abre PR não é aceita: bloqueia', () => {
    expect(
      aplicarResultado(executando({ tipo: 'leitura' }), { tipo: 'pr_aberto', prUrl: 'u' }),
    ).toMatchObject({ estado: 'bloqueada', motivo: 'etapa de leitura abriu PR' })
  })

  test('implementação que termina sem PR conta falha técnica', () => {
    expect(aplicarResultado(executando(), { tipo: 'sem_pr' })).toMatchObject({
      estado: 'pendente',
      falhasTecnicas: 1,
      motivo: 'execução terminou sem PR',
    })
  })

  test('correção que não muda o PR conta falha técnica e volta a conferir o PR (o head pode ter mudado)', () => {
    const e = executando({ prUrl: 'https://x/pull/1', correcoes: 1 })
    expect(aplicarResultado(e, { tipo: 'sem_pr' })).toMatchObject({
      estado: 'aguardando_gates',
      falhasTecnicas: 1,
      correcoes: 1,
      prUrl: 'https://x/pull/1',
      motivo: 'a correção não mudou nada no PR',
    })
  })

  test('falha técnica volta a pendente até o teto, depois bloqueia', () => {
    const r = { tipo: 'falha_tecnica', motivo: 'rede' } as const
    expect(aplicarResultado(executando({ falhasTecnicas: 1 }), r, TETO_ANTIGO)).toMatchObject({
      estado: 'pendente',
      falhasTecnicas: 2,
    })
    expect(aplicarResultado(executando({ falhasTecnicas: 2 }), r, TETO_ANTIGO)).toMatchObject({
      estado: 'bloqueada',
      falhasTecnicas: 3,
    })
  })

  test('limite de uso volta a pendente sem contar falha', () => {
    expect(
      aplicarResultado(executando({ falhasTecnicas: 2 }), {
        tipo: 'limite_de_uso',
        retornoEm: null,
      }),
    ).toMatchObject({ estado: 'pendente', falhasTecnicas: 2 })
  })

  test('erro de configuração bloqueia na hora', () => {
    expect(
      aplicarResultado(executando(), { tipo: 'erro_de_configuracao', motivo: 'modelo inválido' }),
    ).toMatchObject({ estado: 'bloqueada', motivo: 'modelo inválido' })
  })

  test('saída inválida conta como falha técnica', () => {
    expect(
      aplicarResultado(executando(), { tipo: 'saida_invalida', motivo: 'sem veredito' }),
    ).toMatchObject({ estado: 'pendente', falhasTecnicas: 1, motivo: 'sem veredito' })
  })

  test('cancelada volta a pendente sem contar falha', () => {
    expect(aplicarResultado(executando(), { tipo: 'cancelada' })).toMatchObject({
      estado: 'pendente',
      falhasTecnicas: 0,
    })
  })

  test('incerto fica executando e pede reconciliação', () => {
    expect(aplicarResultado(executando(), { tipo: 'incerto' })).toMatchObject({
      estado: 'executando',
      motivo: 'reconciliar antes de repetir',
    })
  })

  test('resultado fora de execução não muda nada', () => {
    const e = etapa('a', { estado: 'mergeada' })
    expect(aplicarResultado(e, { tipo: 'sem_pr' })).toBe(e)
  })

  test('não muda a etapa de entrada', () => {
    const e = executando()
    aplicarResultado(e, { tipo: 'falha_tecnica', motivo: 'x' })
    expect(e).toMatchObject({ estado: 'executando', falhasTecnicas: 0 })
  })
})

describe('aplicarDecisaoDeGate', () => {
  const emGates = (extra: Partial<Etapa> = {}) =>
    etapa('a', { estado: 'aguardando_gates', prUrl: 'https://x/pull/1', ...extra })

  test('mergear registra o pedido; o estado muda só com a confirmação', () => {
    expect(aplicarDecisaoDeGate(emGates(), 'mergear', [])).toMatchObject({
      estado: 'aguardando_gates',
      motivo: 'merge solicitado',
    })
  })

  test('corrigir volta a pendente mantendo o PR e soma correção', () => {
    expect(aplicarDecisaoDeGate(emGates(), 'corrigir', ['CI vermelho'])).toMatchObject({
      estado: 'pendente',
      correcoes: 1,
      prUrl: 'https://x/pull/1',
      motivo: 'CI vermelho',
    })
  })

  test('corrigir depois do teto bloqueia para escalar', () => {
    expect(
      aplicarDecisaoDeGate(emGates({ correcoes: LIMITES_PADRAO.maxCorrecoes }), 'corrigir', ['x']),
    ).toMatchObject({ estado: 'bloqueada', motivo: 'escalar: x' })
  })

  test('humano bloqueia com os motivos', () => {
    expect(
      aplicarDecisaoDeGate(emGates(), 'humano', ['toca arquivos protegidos: a']),
    ).toMatchObject({ estado: 'bloqueada', motivo: 'toca arquivos protegidos: a' })
  })

  test.each([[[]], [['']], [['  ', '']]])(
    'humano sem motivos (%j) grava a decisão do gate',
    (m) => {
      expect(aplicarDecisaoDeGate(emGates(), 'humano', m)).toMatchObject({
        estado: 'bloqueada',
        motivo: 'a revisão pediu o dono sem dizer o motivo',
      })
    },
  )

  test('escalar sem motivos grava a decisão do gate', () => {
    const e = emGates({ correcoes: LIMITES_PADRAO.maxCorrecoes })
    expect(aplicarDecisaoDeGate(e, 'corrigir', [])).toMatchObject({
      estado: 'bloqueada',
      motivo: 'escalar: a revisão pediu correção sem dizer o motivo',
    })
  })

  test('aguardar não muda nada', () => {
    const e = emGates()
    expect(aplicarDecisaoDeGate(e, 'aguardar', ['CI pendente'])).toBe(e)
  })

  test('fora dos gates não muda nada', () => {
    const e = etapa('a')
    expect(aplicarDecisaoDeGate(e, 'corrigir', ['x'])).toBe(e)
  })
})

describe('confirmarMerge', () => {
  test('nos gates vira mergeada', () => {
    expect(confirmarMerge(etapa('a', { estado: 'aguardando_gates' })).estado).toBe('mergeada')
  })

  test('em outro estado não muda', () => {
    const e = etapa('a')
    expect(confirmarMerge(e)).toBe(e)
  })
})

describe('colidem e admitir', () => {
  test('mesmo repositório com caixa diferente e globs sobrepostos colide', () => {
    expect(
      colidem(
        { repo: 'Dono/Repo', arquivos: ['src/**'] },
        { repo: 'dono/repo', arquivos: ['src/a.ts'] },
      ),
    ).toBe(true)
  })

  test('desenho e leitura não mexem no repositório: não ocupam nem esperam vaga', () => {
    const desenho = { repo: 'dono/a', arquivos: [], tipo: 'desenho' as const }
    const codigo = { repo: 'dono/a', arquivos: ['src/**'], tipo: 'implementacao' as const }
    expect(colidem(desenho, codigo)).toBe(false)
    expect(colidem(codigo, { ...desenho, tipo: 'leitura' })).toBe(false)
    // implementação sem arquivos declarados continua valendo pelo repositório inteiro
    expect(colidem({ ...codigo, arquivos: [] }, codigo)).toBe(true)
    expect(admitir([etapa('d', { tipo: 'desenho', arquivos: [] })], [etapa('ativa')], 1)).toEqual([
      'd',
    ])
  })

  test('repositórios diferentes não colidem', () => {
    expect(
      colidem({ repo: 'dono/a', arquivos: ['src/**'] }, { repo: 'dono/b', arquivos: ['src/**'] }),
    ).toBe(false)
  })

  test('ordena por prioridade e depois por idade, pula colisões e respeita vagas', () => {
    const candidatas = [
      etapa('velha', { criadaEm: '2026-11-27T09:00:00Z' }),
      etapa('nova', { criadaEm: '2026-11-27T11:00:00Z' }),
      etapa('urgente', { prioridade: 10, criadaEm: '2026-11-27T12:00:00Z' }),
      etapa('colide-ativa', { arquivos: ['src/ativa/x.ts'] }),
      etapa('colide-urgente', { prioridade: 5, arquivos: ['src/urgente/**'] }),
    ]
    const ativas = [etapa('ativa', { estado: 'executando' })]
    expect(admitir(candidatas, ativas, 3)).toEqual(['urgente', 'velha', 'nova'])
    expect(admitir(candidatas, ativas, 1)).toEqual(['urgente'])
  })

  test('sem vagas não admite ninguém', () => {
    expect(admitir([etapa('a')], [], 0)).toEqual([])
  })
})

describe('entradas malformadas (revisão independente)', () => {
  test('decisão ou resultado desconhecido devolve a mesma etapa', () => {
    const emGates = etapa('a', { estado: 'aguardando_gates' })
    expect(aplicarDecisaoDeGate(emGates, 'xyz' as never, [])).toBe(emGates)
    const executando = etapa('a', { estado: 'executando' })
    expect(aplicarResultado(executando, { tipo: 'xyz' } as never)).toBe(executando)
    expect(aplicarResultado(executando, null as never)).toBe(executando)
  })

  test('segundo PR diferente na mesma etapa bloqueia', () => {
    const e = etapa('a', { estado: 'executando', prUrl: 'https://x/pull/1', correcoes: 1 })
    expect(aplicarResultado(e, { tipo: 'pr_aberto', prUrl: 'https://x/pull/2' })).toMatchObject({
      estado: 'bloqueada',
      prUrl: 'https://x/pull/1',
      motivo: 'segundo PR na mesma etapa: https://x/pull/2',
    })
    expect(aplicarResultado(e, { tipo: 'pr_aberto', prUrl: 'https://x/pull/1' }).estado).toBe(
      'aguardando_gates',
    )
  })

  test('PR sem URL conta como saída inválida', () => {
    expect(
      aplicarResultado(etapa('a', { estado: 'executando' }), { tipo: 'pr_aberto', prUrl: '' }),
    ).toMatchObject({ estado: 'pendente', falhasTecnicas: 1, motivo: 'PR sem URL' })
  })

  test('vagas ou prioridade não numéricas não furam o limite', () => {
    const c = [etapa('a'), etapa('b')]
    expect(admitir(c, [], Number.NaN)).toEqual([])
    expect(
      admitir([etapa('a', { prioridade: Number.NaN }), etapa('b', { prioridade: 1 })], [], 1),
    ).toEqual(['b'])
  })

  test('implementação sem arquivos declarados vale pelo repositório inteiro', () => {
    expect(
      admitir(
        [etapa('a', { arquivos: [] })],
        [etapa('b', { estado: 'executando', arquivos: ['src/b.ts'] })],
        5,
      ),
    ).toEqual([])
    expect(
      admitir([etapa('a', { arquivos: [] }), etapa('b', { arquivos: ['src/b.ts'] })], [], 5),
    ).toEqual(['a'])
  })

  test('id duplicado nunca é elegível nem libera dependentes', () => {
    expect(
      etapasElegiveis([
        etapa('x'),
        etapa('x', { estado: 'mergeada' }),
        etapa('y', { dependeDe: ['x'] }),
      ]),
    ).toEqual([])
  })
})

describe('etapa de desenho', () => {
  const desenho = (mais: Partial<Etapa> = {}): Etapa => ({
    id: 'd1',
    tipo: 'desenho',
    repo: 'o/r',
    arquivos: [],
    dependeDe: [],
    prioridade: 0,
    criadaEm: '2026-11-29T10:00:00Z',
    estado: 'executando',
    falhasTecnicas: 0,
    correcoes: 0,
    prUrl: null,
    motivo: null,
    ...mais,
  })

  test('desenho entregue espera o dono; PR ou nada entregue não valem', () => {
    expect(aplicarResultado(desenho(), { tipo: 'desenho', arquivoId: 'a1' }).estado).toBe(
      'aguardando_dono',
    )
    expect(
      aplicarResultado(desenho(), { tipo: 'pr_aberto', prUrl: 'https://github.com/o/r/pull/1' }),
    ).toMatchObject({ estado: 'bloqueada' })
    expect(aplicarResultado(desenho(), { tipo: 'sem_pr' })).toMatchObject({
      estado: 'pendente',
      motivo: 'o desenho não foi escrito',
    })
  })

  test('desenho numa etapa de código é recusado', () => {
    expect(
      aplicarResultado(desenho({ tipo: 'implementacao' }), { tipo: 'desenho', arquivoId: 'a1' }),
    ).toMatchObject({ estado: 'bloqueada' })
  })

  test('aprovado conclui; ajuste volta com o pedido; na 3ª recusa trava', () => {
    const esperando = desenho({ estado: 'aguardando_dono' })
    expect(aplicarDecisaoDoDesenho(esperando, { tipo: 'aprovado' }).estado).toBe('concluida')
    expect(
      aplicarDecisaoDoDesenho(esperando, { tipo: 'ajuste', texto: 'Botão maior' }),
    ).toMatchObject({ estado: 'pendente', correcoes: 1, motivo: 'ajuste pedido: Botão maior' })
    expect(
      aplicarDecisaoDoDesenho(desenho({ estado: 'aguardando_dono', correcoes: 2 }), {
        tipo: 'ajuste',
        texto: 'x',
      }),
    ).toMatchObject({ estado: 'bloqueada', correcoes: 3 })
    // fora da espera do dono, nada muda
    expect(aplicarDecisaoDoDesenho(desenho(), { tipo: 'aprovado' }).estado).toBe('executando')
  })

  test('etapa de código que depende do desenho só fica elegível depois da aprovação', () => {
    const codigo: Etapa = {
      ...desenho({ id: 'c1', tipo: 'implementacao', estado: 'pendente' }),
      dependeDe: ['d1'],
    }
    expect(etapasElegiveis([desenho({ estado: 'aguardando_dono' }), codigo])).toEqual([])
    expect(etapasElegiveis([desenho({ estado: 'concluida' }), codigo])).toEqual(['c1'])
  })
})

describe('etapa externa (PR de sessão, F2b)', () => {
  const externa = (extra: Partial<Etapa> = {}) =>
    etapa('a', {
      estado: 'aguardando_gates',
      prUrl: 'https://github.com/o/r/pull/1',
      externa: true,
      ...extra,
    })

  test('corrigir volta à Fábrica, que corrige no ramo da sessão', () => {
    expect(
      aplicarDecisaoDeGate(externa(), 'corrigir', ['CI vermelho', 'falta teste']),
    ).toMatchObject({
      estado: 'pendente',
      correcoes: 1,
      motivo: 'CI vermelho; falta teste',
    })
  })

  test('depois do teto de correções da Fábrica, o PR volta para a sessão com o motivo', () => {
    expect(
      aplicarDecisaoDeGate(externa({ correcoes: MAX_CORRECOES_DA_SESSAO - 1 }), 'corrigir', ['x']),
    ).toMatchObject({ estado: 'pendente', correcoes: MAX_CORRECOES_DA_SESSAO })
    expect(
      aplicarDecisaoDeGate(externa({ correcoes: MAX_CORRECOES_DA_SESSAO }), 'corrigir', [
        'CI vermelho',
        'falta teste',
      ]),
    ).toMatchObject({
      estado: 'cancelada',
      correcoes: MAX_CORRECOES_DA_SESSAO,
      motivo: 'PR de sessão reprovado: CI vermelho; falta teste',
    })
  })

  test('corrigir sem texto ainda leva um pedido: sem ele nenhum worker pegaria o PR de sessão', () => {
    const nova = aplicarDecisaoDeGate(externa(), 'corrigir', ['', '  '])
    expect(nova).toMatchObject({ estado: 'pendente', correcoes: 1 })
    expect(rodaNoAgente({ externa: true, pedidoDeCorrecao: nova.motivo })).toBe(true)
  })

  test('a correção da Fábrica que falha três vezes devolve o PR à sessão, sem ir ao dono', () => {
    const corrigindo = externa({ estado: 'executando', correcoes: 1 })
    // falha do código (a da máquina, como o prazo, espera e tenta de novo sem contar)
    const falha = { tipo: 'sem_pr', motivo: 'checagem_vermelha', resumo: 'teste x falhou' } as const
    expect(aplicarResultado({ ...corrigindo, falhasTecnicas: 1 }, falha)).toMatchObject({
      estado: 'pendente',
      falhasTecnicas: 2,
    })
    expect(aplicarResultado({ ...corrigindo, falhasTecnicas: 2 }, falha)).toMatchObject({
      estado: 'cancelada',
      falhasTecnicas: 3,
      motivo:
        'PR de sessão reprovado: a Fábrica tentou corrigir 3 vezes e não conseguiu (a checagem rápida ficou vermelha: teste x falhou)',
    })
  })

  test('cada correção pedida recomeça a conta: conflitos resolvidos antes não contam contra ela', () => {
    const comConflitos = externa({ falhasTecnicas: 2 })
    const pedida = aplicarDecisaoDeGate(comConflitos, 'corrigir', ['falta teste'])
    expect(pedida).toMatchObject({ estado: 'pendente', correcoes: 1, falhasTecnicas: 0 })
    const falha = { tipo: 'sem_pr', motivo: 'checagem_vermelha' } as const
    expect(aplicarResultado({ ...pedida, estado: 'executando' }, falha)).toMatchObject({
      estado: 'pendente',
      falhasTecnicas: 1,
    })
    // a etapa da Fábrica mantém a conta dela
    expect(
      aplicarDecisaoDeGate(
        etapa('a', { estado: 'aguardando_gates', falhasTecnicas: 2 }),
        'corrigir',
        ['x'],
      ),
    ).toMatchObject({
      falhasTecnicas: 2,
    })
  })

  test('o comentário de saída leva o pedido da revisão quando a Fábrica desistiu da correção', () => {
    const corrigindo = externa({ estado: 'executando', correcoes: 1, falhasTecnicas: 2 })
    const desistiu = aplicarResultado(corrigindo, { tipo: 'sem_pr', motivo: 'checagem_vermelha' })
    const motivos = desistiu.motivo!.slice(PREFIXO_DA_EXTERNA_REPROVADA.length)
    expect(comentarioDaSaida(motivos, ' falta teste em a.ts ')).toBe(
      `Saiu da fila: ${motivos}. O que a revisão pediu: falta teste em a.ts. Corrija e ponha o rótulo fila de novo.`,
    )
    expect(comentarioDaSaida(motivos, null)).toBe(
      `Saiu da fila: ${motivos}. Corrija e ponha o rótulo fila de novo.`,
    )
    // reprovado pelo gate: o motivo já é o pedido, não repete
    expect(comentarioDaSaida('falta teste', 'pedido antigo')).toBe(
      'Saiu da fila: falta teste. Corrija e ponha o rótulo fila de novo.',
    )
  })

  test('prazo estourado três vezes seguidas na correção devolve o PR à sessão, sem travar para o dono', () => {
    const corrigindo = externa({ estado: 'executando', correcoes: 1 })
    const prazo = { tipo: 'falha_tecnica', motivo: 'prazo de 3600 s estourado' } as const
    expect(aplicarResultado({ ...corrigindo, falhasDeAmbiente: 1 }, prazo)).toMatchObject({
      estado: 'pendente',
      falhasDeAmbiente: 2,
    })
    const desistiu = aplicarResultado({ ...corrigindo, falhasDeAmbiente: 2 }, prazo)
    expect(desistiu).toMatchObject({
      estado: 'cancelada',
      motivo:
        'PR de sessão reprovado: a Fábrica tentou corrigir e a máquina falhou 3 vezes seguidas (prazo de 3600 s estourado)',
    })
    expect(
      comentarioDaSaida(desistiu.motivo!.slice(PREFIXO_DA_EXTERNA_REPROVADA.length), 'falta teste'),
    ).toContain('O que a revisão pediu: falta teste.')
    // só o conflito, ou a etapa da Fábrica: a espera da máquina segue como era
    expect(
      aplicarResultado({ ...corrigindo, correcoes: 0, falhasDeAmbiente: 2 }, prazo),
    ).toMatchObject({ estado: 'pendente', falhasDeAmbiente: 3 })
    expect(
      aplicarResultado(
        etapa('a', { estado: 'executando', correcoes: 1, falhasDeAmbiente: 2 }),
        prazo,
      ),
    ).toMatchObject({ estado: 'pendente', falhasDeAmbiente: 3 })
  })

  test('resolvendo só o conflito (sem correção pedida) o teto da sessão não vale', () => {
    const noConflito = externa({ estado: 'executando', correcoes: 0, falhasTecnicas: 5 })
    expect(
      aplicarResultado(noConflito, { tipo: 'sem_pr', motivo: 'checagem_vermelha' }),
    ).toMatchObject({ estado: 'pendente', falhasTecnicas: 6 })
  })

  test('etapa da Fábrica não é devolvida: segue o teto dela', () => {
    const daFabrica = etapa('a', { estado: 'executando', correcoes: 2, falhasTecnicas: 5 })
    expect(
      aplicarResultado(daFabrica, { tipo: 'sem_pr', motivo: 'checagem_vermelha' }),
    ).toMatchObject({ estado: 'pendente', falhasTecnicas: 6 })
  })

  test('humano continua indo ao dono', () => {
    expect(aplicarDecisaoDeGate(externa(), 'humano', ['sensível'])).toMatchObject({
      estado: 'bloqueada',
    })
  })

  test('conflito com o main volta à Fábrica resolver no ramo da sessão, sem o dono', () => {
    expect(aplicarConflitoComABase(externa())).toMatchObject({
      estado: 'pendente',
      falhasTecnicas: 1,
      motivo: PEDIDO_DO_CONFLITO,
    })
  })
})

describe('rodaNoAgente', () => {
  test('etapa da Fábrica sempre; PR de sessão quando há conflito com o main ou correção pedida', () => {
    expect(rodaNoAgente({ externa: false, pedidoDeCorrecao: null })).toBe(true)
    expect(rodaNoAgente({ externa: true, pedidoDeCorrecao: null })).toBe(false)
    expect(rodaNoAgente({ externa: true, pedidoDeCorrecao: '  ' })).toBe(false)
    expect(rodaNoAgente({ externa: true, pedidoDeCorrecao: 'CI vermelho' })).toBe(true)
    expect(rodaNoAgente({ externa: true, pedidoDeCorrecao: PEDIDO_DO_CONFLITO })).toBe(true)
  })

  test('a tentativa sem PR que refaz não tira o PR de sessão do agente, nem quando o pedido passa do limite', () => {
    let pedido = PEDIDO_DO_CONFLITO
    for (let i = 0; i < 40; i++) {
      pedido = pedidoDaTentativaSemPr(pedido, 'checagem_vermelha', 'x'.repeat(300))
      expect(rodaNoAgente({ externa: true, pedidoDeCorrecao: pedido }), String(i)).toBe(true)
    }
    expect(pedido.length).toBeLessThanOrEqual(4000)
  })
})

describe('devolverPorConflito', () => {
  const parada = (extra: Partial<Etapa> = {}) =>
    etapa('a', {
      estado: 'bloqueada',
      prUrl: 'https://github.com/o/r/pull/1',
      motivo: 'toca arquivos protegidos: .env',
      ...extra,
    })

  test('a etapa parada com o PR em conflito volta ao agente, contando falha técnica', () => {
    for (const externa of [false, true]) {
      expect(devolverPorConflito(parada({ externa, correcoes: 3 }))).toMatchObject({
        estado: 'pendente',
        correcoes: 3,
        falhasTecnicas: 1,
        motivo: PEDIDO_DO_CONFLITO,
      })
    }
  })

  test('no teto de falhas técnicas fica parada; sem PR ou fora da trava não muda', () => {
    const e = parada({ falhasTecnicas: LIMITES_PADRAO.maxFalhasTecnicas - 1 })
    expect(devolverPorConflito(e)).toBe(e)
    const semPr = parada({ prUrl: null })
    expect(devolverPorConflito(semPr)).toBe(semPr)
    const nosGates = etapa('a', {
      estado: 'aguardando_gates',
      prUrl: 'https://github.com/o/r/pull/1',
    })
    expect(devolverPorConflito(nosGates)).toBe(nosGates)
  })
})

describe('aplicarConflitoComABase', () => {
  const nos = (extra: Partial<Etapa> = {}) =>
    etapa('a', { estado: 'aguardando_gates', prUrl: 'https://github.com/o/r/pull/1', ...extra })

  test('volta ao agente sem gastar correção, contando falha técnica', () => {
    expect(aplicarConflitoComABase(nos({ correcoes: 2 }))).toMatchObject({
      estado: 'pendente',
      correcoes: 2,
      falhasTecnicas: 1,
      motivo: expect.stringMatching(/conflito com a base/),
    })
  })

  test('na 3ª vez trava com o motivo do GitHub', () => {
    expect(aplicarConflitoComABase(nos({ falhasTecnicas: 2 }), TETO_ANTIGO)).toMatchObject({
      estado: 'bloqueada',
      motivo: expect.stringMatching(/recusou o merge/),
    })
  })

  test('fora dos gates não muda nada', () => {
    const e = etapa('a', { estado: 'pendente' })
    expect(aplicarConflitoComABase(e)).toBe(e)
  })
})

describe('levaPedido', () => {
  test('correção, PR existente ou desenho levam o pedido; etapa nova sem PR não', () => {
    expect(levaPedido({ correcoes: 0, prUrl: null, tipo: 'implementacao' })).toBe(false)
    expect(levaPedido({ correcoes: 1, prUrl: null, tipo: 'implementacao' })).toBe(true)
    expect(
      levaPedido({ correcoes: 0, prUrl: 'https://github.com/o/r/pull/1', tipo: 'implementacao' }),
    ).toBe(true)
    // desenho retomado pelo dono (correções zeradas) ainda leva o último ajuste pedido
    expect(levaPedido({ correcoes: 0, prUrl: null, tipo: 'desenho' })).toBe(true)
  })

  test('a instrução do dono na retomada vai mesmo sem PR nem correção (D6)', () => {
    const pedido = pedidoDaRetomada('use o campo de busca novo', 'escalar: CI vermelho')!
    expect(
      levaPedido({ correcoes: 0, prUrl: null, tipo: 'implementacao', pedidoDeCorrecao: pedido }),
    ).toBe(true)
    expect(
      levaPedido({
        correcoes: 0,
        prUrl: null,
        tipo: 'implementacao',
        pedidoDeCorrecao: 'motivo velho',
      }),
    ).toBe(false)
  })
})

describe('pedidoDaRetomada (D6)', () => {
  test('a instrução e o motivo da trava; sem texto, nada', () => {
    expect(pedidoDaRetomada('  use o campo novo ', 'escalar: CI vermelho')).toBe(
      'Instrução do dono ao retomar: use o campo novo\n\nPor que a etapa travou: escalar: CI vermelho',
    )
    expect(pedidoDaRetomada('faça X', null)).toBe('Instrução do dono ao retomar: faça X')
    expect(pedidoDaRetomada('   ', 'm')).toBeNull()
    expect(pedidoDaRetomada(undefined, 'm')).toBeNull()
    // o registro da retomada depois do merge não é instrução
    expect(pedidoDaRetomada(textoDaRetomadaDoMerge(42), 'm')).toBeNull()
  })

  test('cabe em 2000', () => {
    expect(pedidoDaRetomada('x'.repeat(1500), 'y'.repeat(1500))!.length).toBeLessThanOrEqual(2000)
  })
})

describe('falha de ambiente (D2)', () => {
  const daMaquina = {
    tipo: 'falha_tecnica',
    motivo: 'erro no worker: OSError: [Errno 28] No space left on device',
  } as const
  const rodando = (extra: Partial<Etapa> = {}) => etapa('a', { estado: 'executando', ...extra })

  test('cinco seguidas não contam para o teto nem travam a etapa', () => {
    let e = rodando()
    for (let i = 0; i < 5; i++) e = iniciarExecucao(aplicarResultado(e, daMaquina))
    const depois = aplicarResultado(e, daMaquina)
    expect(depois).toMatchObject({ estado: 'pendente', falhasTecnicas: 0, falhasDeAmbiente: 6 })
    expect(depois.motivo).toBe(`esperando a máquina: ${daMaquina.motivo}`)
  })

  test('na correção de um PR, mantém o PR e volta a pendente', () => {
    const pr = 'https://github.com/o/r/pull/1'
    expect(aplicarResultado(rodando({ prUrl: pr, correcoes: 1 }), daMaquina)).toMatchObject({
      estado: 'pendente',
      prUrl: pr,
      correcoes: 1,
      falhasTecnicas: 0,
      falhasDeAmbiente: 1,
    })
  })

  test('outro resultado zera a sequência de ambiente', () => {
    expect(
      aplicarResultado(rodando({ falhasDeAmbiente: 2 }), {
        tipo: 'pr_aberto',
        prUrl: 'https://github.com/o/r/pull/2',
      }).falhasDeAmbiente,
    ).toBe(0)
    expect(
      aplicarResultado(rodando({ falhasDeAmbiente: 2 }), { tipo: 'falha_tecnica', motivo: 'x' }),
    ).toMatchObject({ falhasTecnicas: 1, falhasDeAmbiente: 0 })
  })

  test('o teto de segurança trava na 10ª seguida, com o motivo claro', () => {
    const e = aplicarResultado(rodando({ falhasDeAmbiente: 9 }), daMaquina)
    expect(e).toMatchObject({ estado: 'bloqueada', falhasTecnicas: 0, falhasDeAmbiente: 10 })
    expect(e.motivo).toBe(`a máquina falhou 10 vezes seguidas: ${daMaquina.motivo}`)
  })

  test('limite de uso, cancelamento e incerto não zeram a sequência', () => {
    const r = [
      { tipo: 'limite_de_uso', retornoEm: null },
      { tipo: 'cancelada' },
      { tipo: 'incerto' },
    ] as const
    for (const x of r)
      expect(aplicarResultado(rodando({ falhasDeAmbiente: 3 }), x).falhasDeAmbiente).toBe(3)
  })

  test('falha de código continua travando na terceira', () => {
    let e = rodando()
    for (let i = 0; i < 3; i++)
      e = aplicarResultado(
        iniciarExecucao(e.estado === 'executando' ? { ...e, estado: 'pendente' } : e),
        {
          tipo: 'falha_tecnica',
          motivo: 'teste vermelho',
        },
        TETO_ANTIGO,
      )
    expect(e).toMatchObject({ estado: 'bloqueada', falhasTecnicas: 3 })
  })
})

describe('sem_pr com motivo (F1 da esteira)', () => {
  const executando = (extra: Partial<Etapa> = {}) => etapa('a', { estado: 'executando', ...extra })
  const comPr = () => executando({ prUrl: 'https://x/pull/1', correcoes: 1 })

  test('checagem_vermelha numa etapa com PR volta a pendente, sem ir aos gates', () => {
    const depois = aplicarResultado(comPr(), {
      tipo: 'sem_pr',
      motivo: 'checagem_vermelha',
      resumo: 'erro X',
    })
    expect(depois.estado).toBe('pendente')
    expect(depois.falhasTecnicas).toBe(1)
    expect(depois.motivo).toBe('a checagem rápida ficou vermelha: erro X')
  })

  test('fora_do_escopo sem PR é falha técnica com a lista no motivo', () => {
    const depois = aplicarResultado(executando(), {
      tipo: 'sem_pr',
      motivo: 'fora_do_escopo',
      resumo: '- fora.txt',
    })
    expect(depois).toMatchObject({ estado: 'pendente', falhasTecnicas: 1 })
    expect(depois.motivo).toContain('fora da etapa')
    expect(depois.motivo).toContain('fora.txt')
  })

  test('sem motivo (worker antigo) e sem_mudancas seguem o comportamento de hoje', () => {
    expect(aplicarResultado(comPr(), { tipo: 'sem_pr' }).estado).toBe('aguardando_gates')
    expect(aplicarResultado(comPr(), { tipo: 'sem_pr', motivo: 'sem_mudancas' }).estado).toBe(
      'aguardando_gates',
    )
    expect(aplicarResultado(executando(), { tipo: 'sem_pr', motivo: 'sem_mudancas' }).motivo).toBe(
      'execução terminou sem PR',
    )
  })

  test('pedidoDaTentativaSemPr junta ao anterior e corta em 4000 guardando o fim', () => {
    const p = pedidoDaTentativaSemPr('corrija Y', 'checagem_vermelha', 'z'.repeat(5000))
    expect(p.length).toBe(4000)
    expect(p.endsWith('z')).toBe(true)
    expect(pedidoDaTentativaSemPr(null, 'fora_do_escopo', 'a.txt')).toBe(
      `${PREFIXO_SEM_PR} (o agente mexeu em arquivos fora da etapa):\na.txt`,
    )
    expect(pedidoDaTentativaSemPr('corrija Y', 'checagem_vermelha', 'erro')).toMatch(
      /^corrija Y\n\nA última tentativa não chegou ao PR/,
    )
  })

  test('levaPedido: etapa nova com o pedido da tentativa sem PR leva o pedido', () => {
    const base = { correcoes: 0, prUrl: null, tipo: 'implementacao' as const }
    expect(
      levaPedido({
        ...base,
        pedidoDeCorrecao: pedidoDaTentativaSemPr(null, 'checagem_vermelha', 'y'),
      }),
    ).toBe(true)
    expect(levaPedido({ ...base, pedidoDeCorrecao: null })).toBe(false)
  })
})

describe('sessaoQueSaiu', () => {
  const AGORA = new Date('2026-12-07T12:00:00Z')
  const antes = (ms: number) => new Date(AGORA.getTime() - ms)
  const externa = (motivo: string | null, atualizadaEm = AGORA, estado = 'cancelada') => ({
    externa: true,
    estado,
    motivo,
    atualizadaEm,
  })
  const recusada = retomadaDaExterna(RESPOSTA_DA_RECUSA_DA_SESSAO).motivo

  test('recusada pelo dono ou com o PR fechado: sai na hora', () => {
    expect(sessaoQueSaiu([externa(recusada)], AGORA)).toBe(true)
    expect(sessaoQueSaiu([externa(MOTIVO_DA_SESSAO_FECHADA)], AGORA)).toBe(true)
  })

  test('reprovada pelos gates: só depois da espera pela sessão', () => {
    const reprovada = 'PR de sessão reprovado: revisão pediu correções'
    expect(sessaoQueSaiu([externa(reprovada, antes(ESPERA_DA_SESSAO_MS - 1))], AGORA)).toBe(false)
    expect(sessaoQueSaiu([externa(reprovada, antes(ESPERA_DA_SESSAO_MS))], AGORA)).toBe(true)
    // "o dono pediu nova tentativa" também espera a sessão
    expect(sessaoQueSaiu([externa(retomadaDaExterna('tente de novo').motivo)], AGORA)).toBe(false)
  })

  test('etapa na fila, mergeada, travada ou da própria Fábrica: não é sessão que saiu', () => {
    const velha = antes(10 * ESPERA_DA_SESSAO_MS)
    for (const estado of ['aguardando_gates', 'mergeada', 'bloqueada', 'pendente']) {
      expect(sessaoQueSaiu([externa(MOTIVO_DA_SESSAO_FECHADA, velha, estado)], AGORA)).toBe(false)
    }
    expect(
      sessaoQueSaiu([{ ...externa(MOTIVO_DA_SESSAO_FECHADA, velha), externa: false }], AGORA),
    ).toBe(false)
    expect(sessaoQueSaiu([], AGORA)).toBe(false)
  })
})
