import { describe, expect, test } from 'vitest'
import { detalheDaTravaSchema } from '@/modules/demandas/contrato'
import {
  categoriaDaTrava,
  cortarTexto,
  detalheDaEtapa,
  detalheDoTeste,
  motivoParaGravar,
  recortarMotivo,
  MOTIVO_AUSENTE,
  resumoDaTentativa,
} from './trava'

const tecnica = (motivo: string) => ({ tipo: 'falha_tecnica', motivo })
const PR = 'https://github.com/kustertech-exemplo/alfa/pull/7'

describe('categoriaDaTrava', () => {
  test.each([
    ['repositório sem CI', 'decisao'],
    ['estado de CI desconhecido: "x"', 'decisao'],
    ['toca arquivos protegidos: .github/workflows/ci.yml', 'decisao'],
    ['lista de arquivos/protegidos inválida', 'decisao'],
    [
      'plano aprovado pela política, mas o PR mexe em arquivo sensível (a); precisa do dono',
      'decisao',
    ],
    ['o PR foi fechado sem merge', 'decisao'],
    ['o PR não foi encontrado no GitHub', 'decisao'],
    ['o PR não é do repositório da etapa', 'decisao'],
    ['a versão 3 do plano tirou ou refez esta etapa; o PR não entra', 'decisao'],
    ['desenho recusado 3 vezes', 'decisao'],
    ['a máquina falhou 10 vezes seguidas: prazo de 60 s estourado', 'ambiente'],
    ['a máquina falhou 10 vezes seguidas na verificação: código 124', 'ambiente'],
    ['orçamento da chave esgotado', 'configuracao'],
    ['verificador: config de contêiner inválida: imagem vazia', 'configuracao'],
    ['escalar: verificação falhou (código 1)', 'codigo'],
    ['verificação falhou 3 vezes: x', 'codigo'],
    ['execução terminou sem PR', 'codigo'],
    ['reconciliação falhou 3 vezes: conferir sessão, commits e PR', 'ambiente'],
    ['o GitHub recusou o merge 3 vezes (conflito com a base ou regra do repositório)', 'codigo'],
  ])('%s → %s', (motivo, categoria) => {
    expect(categoriaDaTrava(motivo, null)).toBe(categoria)
  })

  test('o último resultado de configuração decide, mesmo com motivo genérico', () => {
    expect(categoriaDaTrava('sem endereço', { tipo: 'erro_de_configuracao', motivo: 'x' })).toBe(
      'configuracao',
    )
  })

  test('sem motivo é código', () => {
    expect(categoriaDaTrava(null, null)).toBe('codigo')
  })

  test('orçamento (F3): o primeiro estouro a Fábrica refaz; o segundo é a parte que não sai', () => {
    const config = { tipo: 'erro_de_configuracao', motivo: 'x' }
    expect(
      categoriaDaTrava(
        'orçamento estourado: 8 execuções em 6.2 h; a Fábrica vai refazer o plano desta parte',
        config,
      ),
    ).toBe('orcamento')
    expect(
      categoriaDaTrava('parte que não sai: 9 execuções em 7.0 h depois de refazer o plano', config),
    ).toBe('parte_que_nao_sai')
  })
})

describe('recortarMotivo', () => {
  test('guarda o fim, onde está o erro', () => {
    const r = recortarMotivo(`${'a'.repeat(5000)}FIM`, 100)
    expect(r).toHaveLength(100)
    expect(r.startsWith('…')).toBe(true)
    expect(r.endsWith('FIM')).toBe(true)
  })
  test('nunca parte um emoji ao meio (o jsonb recusaria o texto)', () => {
    const r = recortarMotivo(`${'a'.repeat(50)}${'😀'.repeat(60)}`, 100)
    expect(r).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
    expect(cortarTexto(`${'a'.repeat(299)}😀`, 300)).toBe('a'.repeat(299))
  })
  test('texto curto fica igual; vazio vira um traço', () => {
    expect(recortarMotivo('curto')).toBe('curto')
    expect(recortarMotivo('  ')).toBe(MOTIVO_AUSENTE)
  })
})

describe('motivoParaGravar', () => {
  const meiaLetra = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

  test('texto curto fica igual', () => {
    expect(motivoParaGravar('curto\noutra linha')).toBe('curto\noutra linha')
  })
  test('guarda o começo e o fim', () => {
    const r = motivoParaGravar(`A etapa "x" travou: escalar: ${'a'.repeat(5000)}FIM`)
    expect(r.length).toBeLessThanOrEqual(4000)
    expect(r.startsWith('A etapa "x" travou: escalar:')).toBe(true)
    expect(r.endsWith('FIM')).toBe(true)
  })
  test('do começo fica só a primeira linha', () => {
    expect(motivoParaGravar(`começo\n${'a'.repeat(200)}FIM`, 20)).toBe(
      `começo…${'a'.repeat(10)}FIM`,
    )
  })
  test('emoji nas pontas do corte não fica partido', () => {
    const r = motivoParaGravar(`${'a'.repeat(299)}😀${'b'.repeat(100)}😀${'c'.repeat(98)}`, 399)
    expect(r.length).toBeLessThanOrEqual(399)
    expect(r).not.toMatch(meiaLetra)
  })
})

describe('resumoDaTentativa', () => {
  test.each([
    ['executar', { tipo: 'pr_aberto', prUrl: PR }, 'Abri o PR'],
    ['executar', { tipo: 'sem_pr' }, 'Terminei sem abrir PR'],
    [
      'executar',
      { tipo: 'sem_pr', motivo: 'checagem_vermelha', resumo: 'erro' },
      'Terminei sem abrir PR: a checagem rápida ficou vermelha',
    ],
    ['executar', tecnica('erro no worker: KeyError\nlinha 2'), 'Falhou: erro no worker: KeyError'],
    [
      'executar',
      { tipo: 'saida_invalida', motivo: 'sem marcadores' },
      'Resposta fora do formato: sem marcadores',
    ],
    ['executar', { tipo: 'erro_de_configuracao', motivo: 'sem chave' }, 'Configuração: sem chave'],
    ['executar', { tipo: 'desenho', arquivoId: 'a' }, 'Entreguei o desenho'],
    ['verificar', { tipo: 'verificacao', sha: 'a', codigo: 0 }, 'A verificação passou'],
    ['verificar', { tipo: 'verificacao', sha: 'a', codigo: 1 }, 'A verificação falhou (código 1)'],
    [
      'revisar',
      { tipo: 'revisao', sha: 'a', veredito: { resultado: 'aprovado' } },
      'A revisão aprovou',
    ],
    [
      'revisar',
      { tipo: 'revisao', sha: 'a', veredito: { resultado: 'correcoes' } },
      'A revisão pediu correções',
    ],
    ['executar', null, 'Sem resultado'],
  ])('%s %j', (finalidade, resultado, texto) => {
    expect(resumoDaTentativa(finalidade, resultado)).toBe(texto)
  })

  test('cabe em 300', () => {
    expect(resumoDaTentativa('executar', tecnica('x'.repeat(900))).length).toBeLessThanOrEqual(300)
  })
})

describe('detalheDaEtapa', () => {
  const em = (min: number) => new Date(Date.UTC(2026, 11, 4, 10, min, 30, 123))
  const etapa = {
    chave: 'exportar-pessoas',
    tipo: 'implementacao',
    instrucoes: 'Botão para baixar a lista de pessoas em planilha.\nDetalhes: …',
    motivo: 'escalar: verificação falhou (código 1)',
    prUrl: PR,
    falhasTecnicas: 0,
    correcoes: 2,
    execucoes: Array.from({ length: 8 }, (_, i) => ({
      finalidade: i % 2 === 0 ? 'executar' : 'verificar',
      encerradaEm: em(i),
      resultado:
        i % 2 === 0
          ? { tipo: 'pr_aberto', prUrl: PR }
          : { tipo: 'verificacao', sha: 'a', codigo: 1 },
    })),
  }

  test('monta o detalhe válido no contrato, com as 6 tentativas mais novas em ordem', () => {
    const d = detalheDaEtapa(etapa)
    expect(detalheDaTravaSchema.safeParse(d).success).toBe(true)
    expect(d.categoria).toBe('codigo')
    expect(d.objetivo).toBe('Botão para baixar a lista de pessoas em planilha.')
    expect(d.tentativas).toHaveLength(6)
    expect(d.tentativas[0]!.em).toBe('2026-12-04T10:02:30Z')
    expect(d.tentativas.at(-1)!.em).toBe('2026-12-04T10:07:30Z')
    expect(d.prUrl).toBe(PR)
  })

  test('sem execução encerrada nem instruções: sem tentativas e sem objetivo', () => {
    const d = detalheDaEtapa({
      ...etapa,
      instrucoes: '',
      execucoes: [{ finalidade: 'executar', encerradaEm: null, resultado: null }],
    })
    expect(d.tentativas).toEqual([])
    expect(d.objetivo).toBeUndefined()
    expect(detalheDaTravaSchema.safeParse(d).success).toBe(true)
  })

  test('o modelo é o da última execução do agente (não a do contêiner)', () => {
    const d = detalheDaEtapa({
      ...etapa,
      execucoes: [
        {
          finalidade: 'executar',
          encerradaEm: em(1),
          resultado: null,
          executor: 'claude',
          modelo: 'haiku',
        },
        {
          finalidade: 'executar',
          encerradaEm: em(2),
          resultado: null,
          executor: 'claude',
          modelo: 'sonnet',
        },
        {
          finalidade: 'verificar',
          encerradaEm: em(3),
          resultado: null,
          executor: 'conteiner',
          modelo: null,
        },
      ],
    })
    expect(d.modelo).toBe('claude:sonnet')
    expect(detalheDaEtapa(etapa).modelo).toBeUndefined()
    // o modelo atual lido à parte vale (as 6 últimas podem ser só gates)
    expect(detalheDaEtapa({ ...etapa, modeloAtual: 'codex:gpt-6.2-sol' }).modelo).toBe(
      'codex:gpt-6.2-sol',
    )
  })

  test('PR que não é do GitHub não entra', () => {
    expect(detalheDaEtapa({ ...etapa, prUrl: 'https://exemplo.com/pr/1' }).prUrl).toBeNull()
  })
})

describe('detalheDoTeste', () => {
  test('o teste no navegador esgotado leva os motivos dos turnos que falharam', () => {
    const d = detalheDoTeste([
      { em: new Date('2026-12-04T10:00:00Z'), resultado: tecnica('o navegador falhou: A') },
      { em: new Date('2026-12-04T11:00:00Z'), resultado: tecnica('o navegador falhou: B') },
    ])
    expect(detalheDaTravaSchema.safeParse(d).success).toBe(true)
    expect(d).toMatchObject({
      etapa: 'teste no navegador',
      tipoDaEtapa: 'teste',
      categoria: 'codigo',
    })
    expect(d.motivo).toBe('o navegador falhou: B')
    expect(d.tentativas.map((t) => t.acao)).toEqual(['testar', 'testar'])
    expect(d.falhasTecnicas).toBe(2)
  })

  test('falhas da máquina no teste não entram na contagem das que gastam tentativa', () => {
    const d = detalheDoTeste([
      {
        em: new Date('2026-12-04T10:00:00Z'),
        resultado: tecnica('o teste no navegador passou do prazo'),
      },
      { em: new Date('2026-12-04T11:00:00Z'), resultado: tecnica('o navegador falhou: B') },
    ])
    expect(d.falhasTecnicas).toBe(1)
  })

  test('a etapa externa (PR de sessão, F2b) vai marcada no detalhe', () => {
    const e = {
      chave: 'pr-da-sessao',
      tipo: 'implementacao',
      instrucoes: 'PR de sessão: x',
      motivo: 'precisa do dono',
      prUrl: 'https://github.com/o/r/pull/7',
      falhasTecnicas: 0,
      correcoes: 0,
      execucoes: [],
    }
    expect(detalheDaEtapa({ ...e, externa: true }).externa).toBe(true)
    expect(detalheDaEtapa(e)).not.toHaveProperty('externa')
  })
})
