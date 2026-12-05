import { describe, expect, test } from 'vitest'
import type { DetalheDaTrava } from '@/modules/demandas/contrato'
import { cartaoDaTrava, cartaoDaTravaDaDemanda, oQueAconteceu } from './trava'

const PR = 'https://github.com/kustertech-exemplo/alfa/pull/7'
const base: DetalheDaTrava = {
  etapa: 'exportar-pessoas',
  tipoDaEtapa: 'implementacao',
  categoria: 'codigo',
  objetivo: 'Botão para baixar a lista de pessoas em planilha.',
  motivo: 'escalar: verificação falhou (código 1)\nTestingLibraryElementError: x',
  tentativas: [
    { em: '2026-12-04T10:00:00Z', acao: 'executar', resultado: 'Abri o PR' },
    { em: '2026-12-04T10:05:00Z', acao: 'verificar', resultado: 'A verificação falhou (código 1)' },
  ],
  prUrl: PR,
  falhasTecnicas: 0,
  correcoes: 2,
}

describe('cartaoDaTrava do PR de sessão (F2b)', () => {
  test('aprovar e mergear ou recusar, em qualquer categoria; nada que chame o planejador ou o agente', () => {
    for (const categoria of ['codigo', 'decisao', 'parte_que_nao_sai'] as const) {
      const c = cartaoDaTrava(
        { ...base, categoria, externa: true, modelo: 'claude:sonnet' },
        'Ajusta o rodapé',
      )
      expect(c.acoes, categoria).toEqual([
        { chave: 'aprovar_e_mergear', rotulo: 'Aprovar e mergear' },
        { chave: 'recusar_sessao', rotulo: 'Recusar' },
      ])
      expect(c.pergunta).toMatch(/sessão/)
      expect(c.prUrl).toBe(PR)
    }
  })
})

describe('cartaoDaTrava', () => {
  test('código: pergunta, recomendação e a ação recomendada primeiro', () => {
    const c = cartaoDaTrava({ ...base, modelo: 'claude:sonnet' }, 'Pessoas: exportar a lista')
    expect(c.pergunta).toMatch(/“exportar-pessoas”.*Posso tentar com o Opus\?$/)
    expect(c.recomendacao).toMatch(/Opus/)
    expect(c.acoes).toEqual([
      { chave: 'retomar_mais_forte', rotulo: 'Tentar com o Opus' },
      { chave: 'retomar_com_instrucao', rotulo: 'Tentar de novo com uma instrução' },
      { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
    ])
    expect(c.prUrl).toBe(PR)
    expect(c.fatos).toEqual({
      oQueE: 'Botão para baixar a lista de pessoas em planilha.',
      oQueAconteceu: 'verificação falhou (código 1)',
      oQueJaTentei: ['Abri o PR', 'A verificação falhou (código 1)'],
    })
    expect(c.tecnico).toBe(base.motivo)
  })

  test('código já no modelo mais forte: recomenda a instrução (D5)', () => {
    const c = cartaoDaTrava({ ...base, modelo: 'claude:opus' }, 't')
    expect(c.acoes.map((a) => a.chave)).toEqual(['retomar_com_instrucao', 'encerrar'])
    expect(c.recomendacao).toMatch(/dizer ao agente o que mudar/)
    expect(c.pergunta).toMatch(/O que eu mudo\?$/)
  })

  test('sem modelo registrado, parte do padrão (Sonnet) e oferece o Opus', () => {
    expect(cartaoDaTrava(base, 't').acoes[0]).toEqual({
      chave: 'retomar_mais_forte',
      rotulo: 'Tentar com o Opus',
    })
  })

  test('configuração: diz onde ajustar e recomenda tentar depois de ajustar', () => {
    const chave = cartaoDaTrava(
      { ...base, categoria: 'configuracao', motivo: 'orçamento da chave esgotado' },
      't',
    )
    expect(chave.acoes[0]).toEqual({ chave: 'retomar', rotulo: 'Já ajustei, tentar de novo' })
    expect(chave.recomendacao).toMatch(/Fábrica › Cotas/)
    const conteiner = cartaoDaTrava(
      { ...base, categoria: 'configuracao', motivo: 'verificador: config de contêiner inválida' },
      't',
    )
    expect(conteiner.recomendacao).toMatch(/\.fabrica\/config\.json/)
  })

  test('ambiente no teto: aponta para a máquina', () => {
    const c = cartaoDaTrava(
      {
        ...base,
        categoria: 'ambiente',
        motivo: 'a máquina falhou 10 vezes seguidas: prazo de 60 s estourado',
      },
      't',
    )
    expect(c.recomendacao).toMatch(/Fábrica › Operação/)
    expect(c.fatos.oQueAconteceu).toBe('prazo de 60 s estourado')
    expect(c.acoes[0]!.chave).toBe('retomar')
  })

  test('decisão: sem recomendação, Retomar e Encerrar', () => {
    const c = cartaoDaTrava(
      { ...base, categoria: 'decisao', motivo: 'toca arquivos protegidos: a' },
      't',
    )
    expect(c.recomendacao).toBeNull()
    expect(c.acoes.map((a) => a.rotulo)).toEqual(['Retomar', 'Encerrar a demanda'])
    expect(c.pergunta).toMatch(/precisa de uma decisão sua/)
  })

  test('sem objetivo, o que é vem do título da demanda; o teste no navegador tem texto próprio', () => {
    expect(cartaoDaTrava({ ...base, objetivo: undefined }, 'Pessoas').fatos.oQueE).toBe('Pessoas')
    const teste = cartaoDaTrava(
      { ...base, etapa: 'teste no navegador', tipoDaEtapa: 'teste', falhasTecnicas: 3 },
      'P',
    )
    expect(teste.pergunta).toMatch(/^O teste no navegador falhou 3 vezes/)
    expect(teste.fatos.oQueE).toMatch(/teste no navegador/)
  })
})

describe('cartaoDaTrava: a parte que não sai (F3)', () => {
  const parte: DetalheDaTrava = {
    ...base,
    categoria: 'parte_que_nao_sai',
    motivo: 'parte que não sai: 8 execuções em 6.2 h depois de refazer o plano',
  }

  test('pergunta, recomendação e os três botões nos textos exatos', () => {
    const c = cartaoDaTrava(parte, 't')
    expect(c.pergunta).toBe('Esta parte não sai. Como seguimos?')
    expect(c.recomendacao).toBe('Recomendo: dividir em partes menores.')
    expect(c.acoes).toEqual([
      { chave: 'dividir', rotulo: 'Dividir mais' },
      { chave: 'adiar', rotulo: 'Adiar' },
      { chave: 'descartar', rotulo: 'Descartar' },
    ])
    expect(c.ajuda).toBe(
      'Dividir pede ao planejador para quebrar a parte (você pode escrever como). Adiar deixa a demanda esperando. Descartar cancela a parte e fecha o PR.',
    )
  })

  test('o que aconteceu em linguagem simples, sem o prefixo do motor', () => {
    expect(cartaoDaTrava(parte, 't').fatos.oQueAconteceu).toBe(
      'A Fábrica tentou 8 vezes em 6,2 h, refez o plano desta parte e tentou de novo.',
    )
  })
})

describe('oQueAconteceu', () => {
  test.each([
    ['escalar: CI vermelho', 'CI vermelho'],
    ['verificação falhou 3 vezes: Error: boom\nstack', 'Error: boom'],
    ['revisão falhou 3 vezes: sem veredito', 'sem veredito'],
    ['a máquina falhou 10 vezes seguidas na verificação: código 124', 'código 124'],
    ['…cortado no começo\nlinha útil', 'cortado no começo'],
    ['   ', 'Sem motivo registrado.'],
  ])('%s', (motivo, texto) => {
    expect(oQueAconteceu(motivo)).toBe(texto)
  })

  test('linha longa é cortada em 240', () => {
    expect(oQueAconteceu('x'.repeat(500))).toHaveLength(240)
  })
})

describe('cartaoDaTravaDaDemanda', () => {
  const ENCERRAR = { chave: 'encerrar', rotulo: 'Encerrar a demanda' }

  test('o plano terminou sem código: explicar de novo primeiro, ou encerrar', () => {
    const motivo = 'O plano terminou sem nenhuma mudança de código para publicar.'
    const c = cartaoDaTravaDaDemanda(motivo, 'Pessoas: exportar a lista')
    expect(c).toEqual({
      pergunta: 'A Fábrica terminou o plano sem mudar código. O pedido já está atendido?',
      recomendacao:
        'Leia na conversa do planejamento o que a Fábrica concluiu. Se falta algo, explique de novo; se não, encerre.',
      acoes: [{ chave: 'explicar', rotulo: 'Explicar de novo' }, ENCERRAR],
      prUrl: null,
      fatos: { oQueE: 'Pessoas: exportar a lista', oQueAconteceu: motivo, oQueJaTentei: [] },
      tecnico: motivo,
    })
  })

  test('o plano sem etapa de desenho: pedir a etapa, ou encerrar', () => {
    const motivo = 'O plano não tem etapa de desenho; esta demanda precisa do dono.'
    const c = cartaoDaTravaDaDemanda(motivo, 't')!
    expect(c.pergunta).toBe(
      'O plano não tem a etapa de desenho que esta demanda precisa. Peço para incluir?',
    )
    expect(c.acoes).toEqual([{ chave: 'explicar', rotulo: 'Pedir a etapa de desenho' }, ENCERRAR])
    expect(c.fatos).toEqual({ oQueE: 't', oQueAconteceu: motivo, oQueJaTentei: [] })
    expect(c.tecnico).toBe(motivo)
  })

  test.each(['descartada', 'nao_chegou'])(
    'a parte %s: explicar o que fazer, ou encerrar',
    (estado) => {
      const motivo = `A parte "exportar" está "${estado}"; o motor novo não a retoma sozinho.`
      const c = cartaoDaTravaDaDemanda(motivo, 't')!
      expect(c.pergunta).toBe(
        'Uma parte desta demanda não chegou ao ar e a Fábrica não a retoma sozinha. Como seguimos?',
      )
      expect(c.acoes).toEqual([{ chave: 'explicar', rotulo: 'Explicar o que fazer' }, ENCERRAR])
      expect(c.fatos.oQueAconteceu).toBe(motivo)
      expect(c.prUrl).toBeNull()
    },
  )

  test.each([
    'Ninguém responde pela publicação (plano aprovado pela política, demanda sem autor); publique pela fila.',
    'O teste no navegador falhou 3 vezes por problema técnico; esta demanda precisa do dono.',
    'A etapa "x" travou: escalar: CI vermelho',
    'o PR do plano foi recusado',
  ])('outro motivo fica como está: %s', (motivo) => {
    expect(cartaoDaTravaDaDemanda(motivo, 't')).toBeNull()
  })
})
