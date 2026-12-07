import { describe, expect, test } from 'vitest'
import {
  ESPERA_DA_TRAVA_DE_AMBIENTE_MIN,
  MAX_FALHAS_DE_AMBIENTE,
  MAX_VOLTAS_DA_TRAVA_DE_AMBIENTE,
  voltaDaTravaDeAmbiente,
  classificarFalha,
  contaParaOTetoDoTeste,
  contarResolvidosSozinhos,
  ehFalhaDeAmbiente,
  inicioDoDiaEmSaoPaulo,
  problemaDaMaquina,
  testeEsgotado,
} from './falhas'

const tecnica = (motivo: string) => ({ tipo: 'falha_tecnica', motivo })

describe('classificarFalha', () => {
  test.each([
    'erro no worker: OSError: [Errno 28] No space left on device',
    'erro no worker: ErroDeGit: git fetch falhou (código 128)',
    'erro no worker: ErroDeGit: git merge da base falhou (código 128)',
    'erro no worker: ErroDoGitHub: GET /repos/dono/repo: URLError',
    'erro no worker: ErroDoGitHub: GET /repos/dono/repo: TimeoutError',
    'erro no worker: ErroDoGitHub: POST /repos/dono/repo/pulls: ConnectionResetError',
    'erro no worker: ErroDoGitHub: GET /repos/dono/repo: RemoteDisconnected',
    'erro no worker: ErroDoGitHub: GET /repos/dono/repo: HTTP 502',
    'erro no worker: ErroDoGitHub: GET /repos/dono/repo: HTTP 503',
    'Failed to authenticate: OAuth session expired and could not be refreshed',
    'erro no worker: ErroDeGit: git merge passou de 120 s',
    'erro no worker: TimeoutExpired: Command timed out',
    'erro no worker: interrompido',
    'o Claude terminou com código 1 sem resultado',
    'o Codex terminou com código 2 sem resultado',
    'o docker não respondeu a tempo (run) no ambiente temporário',
    'não consegui exportar o commit abc1234: GitFalhou',
    'verificador: imagem indisponível',
    'a verificação estourou o tempo (código 124)',
    'prazo de 1800 s estourado',
    'reconciliação: nada entregue pela execução anterior',
    'o teste no navegador passou do prazo',
    'o teste no navegador não devolveu o resultado',
    'o navegador não rodou: Error: spawn ENOENT',
    'as telas aprovadas não chegaram: 502',
    'falhou ao gravar: ENOSPC',
  ])('ambiente: %s', (motivo) => {
    expect(classificarFalha(tecnica(motivo))).toBe('ambiente')
    expect(ehFalhaDeAmbiente(tecnica(motivo))).toBe(true)
  })

  test.each([
    'orçamento da chave esgotado',
    'conta da chave de API sem orçamento',
    'chave de API exige agente isolado',
    'tarefa da chave de API sem a chave',
    'pacote com a chave de API',
    'chave de API em conta que não é de API',
    'a chave de API só vale para o Claude',
    'orçamento só vale para a chave do Claude',
  ])('configuração: %s', (motivo) => {
    expect(classificarFalha(tecnica(motivo))).toBe('configuracao')
  })

  test('erro de configuração é configuração', () => {
    expect(classificarFalha({ tipo: 'erro_de_configuracao', motivo: 'sem endereço' })).toBe(
      'configuracao',
    )
  })

  test('conflito no merge é código, mesmo vindo do worker', () => {
    expect(
      classificarFalha(tecnica('erro no worker: ErroDeGit: git merge falhou (conflito)')),
    ).toBe('codigo')
    expect(classificarFalha(tecnica('erro no worker: merge conflict in a.ts'))).toBe('codigo')
  })

  test.each([
    tecnica('execução terminou sem PR'),
    tecnica('o navegador falhou: TypeError'),
    { tipo: 'sem_pr' },
    { tipo: 'saida_invalida', motivo: 'erro no worker: x' },
    {},
    null,
    undefined,
  ])('desconhecido é código: %j', (r) => {
    expect(classificarFalha(r as never)).toBe('codigo')
  })
})

describe('o que parece máquina mas não é (revisão)', () => {
  test.each([
    ['erro no worker: ErroDeGit: git push falhou (código 1)', 'codigo'],
    ['erro no worker: ErroDoGitHub: POST /repos/o/r/pulls: HTTP 422', 'codigo'],
    ["erro no worker: KeyError: 'sha'", 'codigo'],
    ['verificador: config de contêiner inválida: imagem vazia', 'configuracao'],
    ['verificador: comando inválido', 'configuracao'],
    ['verificador: docker pull node:99: manifest unknown', 'configuracao'],
    ['verificador: export inválido: componente é um symlink', 'codigo'],
    ['não consegui exportar o commit abc1234: ExportInvalido', 'codigo'],
  ])('%s → %s', (motivo, categoria) => {
    expect(classificarFalha(tecnica(motivo))).toBe(categoria)
  })
})

describe('testeEsgotado', () => {
  const amb = { falhou: true, resultado: tecnica('o teste no navegador passou do prazo') }
  const cod = { falhou: true, resultado: tecnica('o navegador falhou: x') }
  test('3 de código esgotam; 3 de ambiente e 1 de código não', () => {
    expect(testeEsgotado([cod, cod, cod], 3)).toBe(true)
    expect(testeEsgotado([amb, amb, amb, cod], 3)).toBe(false)
  })
  test('o teto de segurança das de ambiente esgota', () => {
    expect(testeEsgotado(Array(MAX_FALHAS_DE_AMBIENTE - 1).fill(amb), 3)).toBe(false)
    expect(testeEsgotado(Array(MAX_FALHAS_DE_AMBIENTE).fill(amb), 3)).toBe(true)
  })
})

describe('problemaDaMaquina', () => {
  test('reconciliação não culpa a máquina que reconcilia', () => {
    const rec = tecnica('reconciliação: nada entregue pela execução anterior')
    const amb = tecnica('o docker não respondeu a tempo (run)')
    expect(problemaDaMaquina([rec, amb, amb, amb])).toBeNull()
  })
  const amb = tecnica('o docker não respondeu a tempo (run)')
  test('3 falhas de ambiente ainda não é problema', () => {
    expect(problemaDaMaquina([amb, amb, amb])).toBeNull()
  })
  test('4 seguidas devolvem o motivo da mais nova', () => {
    expect(problemaDaMaquina([tecnica('prazo de 60 s estourado'), amb, amb, amb])).toBe(
      'prazo de 60 s estourado',
    )
  })
  test('um resultado bom no meio quebra a sequência', () => {
    expect(problemaDaMaquina([amb, amb, { tipo: 'pr_aberto' }, amb])).toBeNull()
  })
  test('motivo longo é cortado em 120', () => {
    expect(
      problemaDaMaquina(Array(4).fill(tecnica(`verificador: ${'x'.repeat(300)}`))),
    ).toHaveLength(120)
  })
})

describe('contaParaOTetoDoTeste', () => {
  test('só falha que não é de ambiente conta', () => {
    expect(contaParaOTetoDoTeste({ falhou: false, resultado: null })).toBe(false)
    expect(
      contaParaOTetoDoTeste({
        falhou: true,
        resultado: tecnica('o teste no navegador passou do prazo'),
      }),
    ).toBe(false)
    expect(
      contaParaOTetoDoTeste({ falhou: true, resultado: tecnica('o navegador falhou: x') }),
    ).toBe(true)
  })
})

describe('resolvidos sozinhos (D9)', () => {
  const amb = tecnica('o docker não respondeu a tempo (run)')
  const em = (min: number) => new Date(Date.UTC(2026, 11, 4, 12, min))
  const ok = { tipo: 'pr_aberto', prUrl: 'x' }
  test('conta a etapa cuja falha da máquina foi seguida de um sucesso, uma vez', () => {
    expect(
      contarResolvidosSozinhos([
        { etapaId: 'a', resultado: amb, encerradaEm: em(1) },
        { etapaId: 'a', resultado: amb, encerradaEm: em(2) },
        { etapaId: 'a', resultado: ok, encerradaEm: em(3) },
        { etapaId: 'a', resultado: ok, encerradaEm: em(4) },
        // ainda esperando a máquina
        { etapaId: 'b', resultado: amb, encerradaEm: em(1) },
        // sucesso antes da falha não resolve a falha
        { etapaId: 'c', resultado: ok, encerradaEm: em(1) },
        { etapaId: 'c', resultado: amb, encerradaEm: em(2) },
        // depois da máquina veio uma falha de código: não foi resolvida
        { etapaId: 'd', resultado: amb, encerradaEm: em(1) },
        { etapaId: 'd', resultado: tecnica('execução terminou sem PR'), encerradaEm: em(2) },
        // gates que passaram também contam como sucesso
        { etapaId: 'e', resultado: amb, encerradaEm: em(1) },
        {
          etapaId: 'e',
          resultado: { tipo: 'verificacao', sha: 'a', codigo: 0 },
          encerradaEm: em(2),
        },
        { etapaId: 'f', resultado: amb, encerradaEm: em(1) },
        {
          etapaId: 'f',
          resultado: { tipo: 'verificacao', sha: 'a', codigo: 1 },
          encerradaEm: em(2),
        },
      ]),
    ).toBe(2)
  })

  test('o dia começa à meia-noite de São Paulo', () => {
    expect(inicioDoDiaEmSaoPaulo(new Date('2026-12-04T12:00:00Z')).toISOString()).toBe(
      '2026-12-04T03:00:00.000Z',
    )
    expect(inicioDoDiaEmSaoPaulo(new Date('2026-12-04T02:00:00Z')).toISOString()).toBe(
      '2026-12-03T03:00:00.000Z',
    )
  })
})

describe('motivos da F1 da esteira', () => {
  test('checagem vermelha e fora do escopo são do código; o tempo esgotado da checagem é da máquina', () => {
    expect(classificarFalha({ tipo: 'sem_pr', motivo: 'checagem_vermelha' })).toBe('codigo')
    expect(classificarFalha({ tipo: 'sem_pr', motivo: 'fora_do_escopo' })).toBe('codigo')
    expect(
      classificarFalha({
        tipo: 'falha_tecnica',
        motivo: 'a checagem rápida estourou o tempo (código 124)',
      }),
    ).toBe('ambiente')
  })
})

describe('rede e login: o que continua sendo do código (revisão do #419)', () => {
  test.each([
    'erro no worker: ErroDoGitHub: GET /repos/dono/repo: HTTP 401',
    'erro no worker: ErroDoGitHub: POST /repos/dono/repo/pulls: HTTP 403',
    'erro no worker: ErroDoGitHub: POST /repos/dono/repo/pulls: HTTP 422',
    'o navegador falhou: Failed to authenticate: usuário ou senha inválidos',
    'o navegador falhou: OAuth session expired',
  ])('%s', (motivo) => {
    expect(classificarFalha(tecnica(motivo))).toBe('codigo')
  })
})

describe('voltaDaTravaDeAmbiente', () => {
  const AGORA = new Date('2026-12-06T12:00:00.000Z')
  const ha = (min: number) => new Date(AGORA.getTime() - min * 60_000)
  const NO_GATE =
    'a máquina falhou 10 vezes seguidas na verificação: a verificação estourou o tempo (código 124)'
  const NA_EXECUCAO = 'a máquina falhou 10 vezes seguidas: prazo de 3600 s estourado'
  const velha = ha(ESPERA_DA_TRAVA_DE_AMBIENTE_MIN + 1)

  test('antes do tempo de espera não faz nada', () => {
    expect(
      voltaDaTravaDeAmbiente({ motivo: NO_GATE, temPr: true, bloqueadaEm: ha(30) }, 0, AGORA),
    ).toBeNull()
  })
  test('trava do gate com PR volta ao gate', () => {
    expect(
      voltaDaTravaDeAmbiente({ motivo: NO_GATE, temPr: true, bloqueadaEm: velha }, 0, AGORA),
    ).toEqual({ tipo: 'voltar', estado: 'aguardando_gates' })
  })
  test('trava do gate sem PR e trava da execução recomeçam a execução', () => {
    expect(
      voltaDaTravaDeAmbiente({ motivo: NO_GATE, temPr: false, bloqueadaEm: velha }, 1, AGORA),
    ).toEqual({ tipo: 'voltar', estado: 'pendente' })
    expect(
      voltaDaTravaDeAmbiente({ motivo: NA_EXECUCAO, temPr: true, bloqueadaEm: velha }, 2, AGORA),
    ).toEqual({ tipo: 'voltar', estado: 'pendente' })
  })
  test('depois das voltas automáticas vai ao dono com motivo de decisão', () => {
    const r = voltaDaTravaDeAmbiente(
      { motivo: NO_GATE, temPr: true, bloqueadaEm: velha },
      MAX_VOLTAS_DA_TRAVA_DE_AMBIENTE,
      AGORA,
    )
    expect(r).toMatchObject({ tipo: 'dono' })
    expect((r as { motivo: string }).motivo).toMatch(
      /^precisa do dono: a máquina continua falhando/,
    )
    expect((r as { motivo: string }).motivo).toContain('a verificação estourou o tempo')
  })
  test('PR de sessão sem como voltar ao gate vai ao dono na hora, sem esperar as duas horas', () => {
    expect(
      voltaDaTravaDeAmbiente(
        { motivo: NA_EXECUCAO, temPr: false, bloqueadaEm: ha(1), externa: true },
        0,
        AGORA,
      ),
    ).toMatchObject({ tipo: 'dono' })
    expect(
      voltaDaTravaDeAmbiente(
        { motivo: NO_GATE, temPr: true, bloqueadaEm: velha, externa: true },
        0,
        AGORA,
      ),
    ).toEqual({ tipo: 'voltar', estado: 'aguardando_gates' })
  })
  test('PR de sessão com o agente resolvendo o conflito volta à execução como a etapa da Fábrica', () => {
    const e = {
      motivo: NA_EXECUCAO,
      temPr: true,
      externa: true,
      resolvendoConflito: true,
    }
    expect(voltaDaTravaDeAmbiente({ ...e, bloqueadaEm: ha(1) }, 0, AGORA)).toBeNull()
    expect(voltaDaTravaDeAmbiente({ ...e, bloqueadaEm: velha }, 0, AGORA)).toMatchObject({
      tipo: 'voltar',
    })
  })
  test('o motivo original é cortado sem partir um emoji', () => {
    const r = voltaDaTravaDeAmbiente(
      {
        motivo: `a máquina falhou 10 vezes seguidas: ${'a'.repeat(299)}😀😀`,
        temPr: false,
        bloqueadaEm: velha,
      },
      MAX_VOLTAS_DA_TRAVA_DE_AMBIENTE,
      AGORA,
    ) as { motivo: string }
    expect(r.motivo).toContain(`${'a'.repeat(299)}😀)`)
  })
  test.each([
    'a correção não mudou nada no PR',
    'reconciliação falhou 5 vezes: conferir sessão, commits e PR',
    'precisa do dono: a máquina continua falhando depois de 3 voltas automáticas (x)',
    null,
  ])('outras travas ficam como estão: %s', (motivo) => {
    expect(voltaDaTravaDeAmbiente({ motivo, temPr: true, bloqueadaEm: velha }, 0, AGORA)).toBeNull()
  })
})
