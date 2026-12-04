import { describe, expect, test } from 'vitest'
import {
  classificarFalha,
  contaParaOTetoDoTeste,
  ehFalhaDeAmbiente,
  problemaDaMaquina,
} from './falhas'

const tecnica = (motivo: string) => ({ tipo: 'falha_tecnica', motivo })

describe('classificarFalha', () => {
  test.each([
    'erro no worker: OSError: [Errno 28] No space left on device',
    'erro no worker: ErroDeGit: git merge falhou (código 128)',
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

describe('problemaDaMaquina', () => {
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
