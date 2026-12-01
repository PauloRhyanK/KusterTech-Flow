import { describe, expect, test } from 'vitest'
import {
  avisoDeTelaAprovada,
  diferencasEntreVersoes,
  efeitoDaAprovacao,
  efeitoDeManter,
  elementoSchema,
  podeAprovar,
  podePedirMudanca,
  arquivoDaTelaNaDemanda,
  demandasAfetadas,
  telaParaADemanda,
  versaoVigente,
  alvosDeNavegacao,
  htmlComparavel,
  lerLinkDoElemento,
  mapaDoCanvas,
  normalizarNavegacao,
  planoDaSincronia,
  rotuloDaVersao,
  situacaoDaTela,
  type TelaParaSincronia,
} from './canvas'
import type { FrameNoDoop } from './doop'

describe('situacaoDaTela', () => {
  test('antiga mais nova que a aprovada não põe a tela em revisão (decisão 14)', () => {
    expect(
      situacaoDaTela([
        { numero: 3, estado: 'antiga' },
        { numero: 2, estado: 'aprovada' },
      ]),
    ).toEqual({ bola: 'ok', rotulo: 'Aprovada v2', atual: 2, aprovada: 2 })
    expect(
      situacaoDaTela([
        { numero: 3, estado: 'antiga' },
        { numero: 2, estado: 'proposta' },
      ]),
    ).toEqual({ bola: 'warn', rotulo: 'v2 em revisão', atual: 2, aprovada: null })
  })

  test('sem versões → neutra "Rascunho"', () => {
    expect(situacaoDaTela([])).toEqual({
      bola: 'neutra',
      rotulo: 'Rascunho',
      atual: null,
      aprovada: null,
    })
  })

  test('v2 aprovada e mais nova → ok "Aprovada v2"', () => {
    expect(
      situacaoDaTela([
        { numero: 1, estado: 'substituida' },
        { numero: 2, estado: 'aprovada' },
      ]),
    ).toEqual({ bola: 'ok', rotulo: 'Aprovada v2', atual: 2, aprovada: 2 })
  })

  test('v2 aprovada e v3 proposta → warn "v3 em revisão"', () => {
    expect(
      situacaoDaTela([
        { numero: 3, estado: 'proposta' },
        { numero: 2, estado: 'aprovada' },
      ]),
    ).toEqual({ bola: 'warn', rotulo: 'v3 em revisão', atual: 3, aprovada: 2 })
  })

  test('só v1 proposta → warn "v1 em revisão"', () => {
    expect(situacaoDaTela([{ numero: 1, estado: 'proposta' }])).toEqual({
      bola: 'warn',
      rotulo: 'v1 em revisão',
      atual: 1,
      aprovada: null,
    })
  })

  test('v3 recusada depois da v2 aprovada → ok "Aprovada v2"', () => {
    expect(
      situacaoDaTela([
        { numero: 2, estado: 'aprovada' },
        { numero: 3, estado: 'recusada' },
      ]),
    ).toEqual({ bola: 'ok', rotulo: 'Aprovada v2', atual: 2, aprovada: 2 })
  })
})

describe('rotuloDaVersao', () => {
  test('cada estado tem texto e tom', () => {
    expect(rotuloDaVersao('proposta')).toEqual({ texto: 'Revisar', tom: 'atencao' })
    expect(rotuloDaVersao('aprovada')).toEqual({ texto: 'Aprovada', tom: 'sucesso' })
    expect(rotuloDaVersao('substituida')).toEqual({ texto: 'Antiga', tom: 'neutro' })
    expect(rotuloDaVersao('antiga')).toEqual({ texto: 'Antiga', tom: 'neutro' })
    expect(rotuloDaVersao('recusada')).toEqual({ texto: 'Recusada', tom: 'neutro' })
  })
})

describe('mapaDoCanvas', () => {
  const telas = [
    { id: 'c', nome: 'Fila do dia', trilha: 'Recepção', ordem: 3 },
    { id: 'd', nome: 'Rascunho solto', trilha: '', ordem: 0 },
    { id: 'b', nome: 'Confirmar', trilha: 'Paciente', ordem: 2 },
    { id: 'a', nome: 'Escolher horário', trilha: 'Paciente', ordem: 1 },
  ]

  test('agrupa "Paciente" antes de "Recepção" pela ordem', () => {
    const mapa = mapaDoCanvas(telas)
    expect(mapa.map((g) => g.trilha).slice(0, 2)).toEqual(['Paciente', 'Recepção'])
    expect(mapa[0]!.telas.map((t) => t.id)).toEqual(['a', 'b'])
  })

  test('trilha vazia vai para "Sem jornada" no fim', () => {
    const mapa = mapaDoCanvas(telas)
    expect(mapa.at(-1)!.trilha).toBe('Sem jornada')
    expect(mapa.at(-1)!.telas.map((t) => t.id)).toEqual(['d'])
  })

  test('numera 1..4 em todo o canvas', () => {
    const ns = mapaDoCanvas(telas).flatMap((g) => g.telas.map((t) => [t.id, t.n]))
    expect(ns).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
      ['d', 4],
    ])
  })
})

describe('normalizarNavegacao', () => {
  const externos = new Map([['tela-2', 'frameB']])

  test('data-ir de tela com externoId vira data-doop-on="click" data-doop-action="navigate:<frame>"', () => {
    expect(normalizarNavegacao('<button data-ir="tela-2">Ir</button>', externos)).toBe(
      '<button data-doop-on="click" data-doop-action="navigate:frameB">Ir</button>',
    )
  })

  test('data-ir sem externoId fica', () => {
    const html = '<a data-ir="tela-9">Ir</a>'
    expect(normalizarNavegacao(html, externos)).toBe(html)
  })

  test('não mexe em data-ir dentro de <script> ou de comentário', () => {
    const html =
      '<script>const s = \'<b data-ir="tela-2">\'</script><!-- <i data-ir="tela-2"> --><p data-ir="tela-2">x</p>'
    expect(normalizarNavegacao(html, externos)).toBe(
      '<script>const s = \'<b data-ir="tela-2">\'</script><!-- <i data-ir="tela-2"> --><p data-doop-on="click" data-doop-action="navigate:frameB">x</p>',
    )
  })

  test('atributo com aspas simples também', () => {
    expect(normalizarNavegacao("<a class='x' data-ir='tela-2'>Ir</a>", externos)).toBe(
      '<a class=\'x\' data-doop-on="click" data-doop-action="navigate:frameB">Ir</a>',
    )
  })
})

describe('alvosDeNavegacao', () => {
  test('lê data-ir e navigate:, ignora back e url', () => {
    const html = [
      '<a data-ir="tela-1">a</a>',
      '<b data-doop-on="click" data-doop-action="navigate:frameX">b</b>',
      '<c data-doop-on="click" data-doop-action="back">c</c>',
      '<d data-doop-on="click" data-doop-action="url:https://exemplo.invalid">d</d>',
    ].join('')
    expect(alvosDeNavegacao(html)).toEqual([{ telaId: 'tela-1' }, { frameId: 'frameX' }])
  })
})

describe('lerLinkDoElemento', () => {
  const origem = 'https://oficina.exemplo.ts.net:8443'

  test('link válido → {canvas, frame, elemento}', () => {
    expect(lerLinkDoElemento(`${origem}/c/CanvasA1?frame=FrameB2&element=el_3-x`, origem)).toEqual({
      canvas: 'CanvasA1',
      frame: 'FrameB2',
      elemento: 'el_3-x',
    })
  })

  test('outra origem → null', () => {
    expect(
      lerLinkDoElemento('https://outro.exemplo.invalid/c/C?frame=F&element=E', origem),
    ).toBeNull()
  })

  test('sem element → null', () => {
    expect(lerLinkDoElemento(`${origem}/c/C?frame=F`, origem)).toBeNull()
  })

  test('element com caractere fora de [A-Za-z0-9_-] → null', () => {
    expect(lerLinkDoElemento(`${origem}/c/C?frame=F&element=a%22b`, origem)).toBeNull()
    expect(lerLinkDoElemento(`${origem}/c/C?frame=F&element=a.b`, origem)).toBeNull()
  })

  test('javascript: → null', () => {
    expect(lerLinkDoElemento('javascript:alert(1)//c/C?frame=F&element=E', origem)).toBeNull()
  })
})

describe('planoDaSincronia', () => {
  const frame = (o: Partial<FrameNoDoop> = {}): FrameNoDoop => ({
    id: 'f1',
    nome: 'Escolher horário',
    pagina: 'Paciente',
    largura: 1440,
    altura: 900,
    versao: '10',
    aprovacao: 'draft',
    ...o,
  })
  const tela = (o: Partial<TelaParaSincronia> = {}): TelaParaSincronia => ({
    id: 't1',
    nome: 'Escolher horário',
    trilha: 'Paciente',
    largura: 1440,
    altura: 900,
    externoId: 'f1',
    versaoExterna: '10',
    removidaNoDoop: false,
    atual: { id: 'v1', numero: 1, versaoExterna: '10' },
    aprovada: null,
    ...o,
  })
  const canvas = { externoId: 'c1' }

  test('canvas sem externoId → só criar_canvas', () => {
    expect(
      planoDaSincronia({
        canvas: { externoId: null },
        telas: [tela({ externoId: null })],
        doop: null,
      }),
    ).toEqual([{ tipo: 'criar_canvas' }])
  })

  test('ciclo sem mudança devolve []', () => {
    expect(planoDaSincronia({ canvas, telas: [tela()], doop: { frames: [frame()] } })).toEqual([])
  })

  test('tela sem externoId → criar_frame (o envio vem no ciclo seguinte)', () => {
    const t = tela({
      externoId: null,
      versaoExterna: null,
      atual: { id: 'v1', numero: 1, versaoExterna: null },
    })
    expect(planoDaSincronia({ canvas, telas: [t], doop: { frames: [] } })).toEqual([
      { tipo: 'criar_frame', telaId: 't1' },
    ])
  })

  test('frame do Doop sem tela no Flow → trazer_tela_nova', () => {
    const novo = frame({ id: 'f9', nome: 'Tela nova' })
    expect(
      planoDaSincronia({ canvas, telas: [tela()], doop: { frames: [frame(), novo] } }),
    ).toEqual([{ tipo: 'trazer_tela_nova', frame: novo }])
  })

  test('frame com versão diferente da conhecida → trazer_edicao', () => {
    expect(
      planoDaSincronia({ canvas, telas: [tela()], doop: { frames: [frame({ versao: '11' })] } }),
    ).toEqual([{ tipo: 'trazer_edicao', telaId: 't1', frameId: 'f1' }])
  })

  test('frame sem versão no get_canvas → trazer_edicao (a sincronia compara depois de ler o HTML)', () => {
    expect(
      planoDaSincronia({ canvas, telas: [tela()], doop: { frames: [frame({ versao: null })] } }),
    ).toEqual([{ tipo: 'trazer_edicao', telaId: 't1', frameId: 'f1' }])
  })

  test('versão atual sem versaoExterna → enviar_versao com If-Match da tela', () => {
    const t = tela({ atual: { id: 'v2', numero: 2, versaoExterna: null } })
    expect(planoDaSincronia({ canvas, telas: [t], doop: { frames: [frame()] } })).toEqual([
      { tipo: 'enviar_versao', telaId: 't1', versaoId: 'v2', seVersao: '10' },
    ])
  })

  test('com trazer_edicao na mesma rodada, só o trazer_edicao (o envio vai no próximo ciclo)', () => {
    const t = tela({ atual: { id: 'v2', numero: 2, versaoExterna: null } })
    expect(
      planoDaSincronia({ canvas, telas: [t], doop: { frames: [frame({ versao: '12' })] } }),
    ).toEqual([{ tipo: 'trazer_edicao', telaId: 't1', frameId: 'f1' }])
  })

  test('"Manter a v2": a aprovada volta a ser a atual e é reenviada ao Doop', () => {
    const t = tela({
      versaoExterna: '12',
      atual: { id: 'v2', numero: 2, versaoExterna: '10' },
      aprovada: { id: 'v2', versaoExterna: '10' },
    })
    expect(
      planoDaSincronia({ canvas, telas: [t], doop: { frames: [frame({ versao: '12' })] } }),
    ).toEqual([{ tipo: 'enviar_versao', telaId: 't1', versaoId: 'v2', seVersao: '12' }])
  })

  test('aprovada e atual no Doop → espelhar ready_for_dev', () => {
    const t = tela({ aprovada: { id: 'v1', versaoExterna: '10' } })
    expect(planoDaSincronia({ canvas, telas: [t], doop: { frames: [frame()] } })).toEqual([
      { tipo: 'espelhar_aprovacao', telaId: 't1', frameId: 'f1', estado: 'ready_for_dev' },
    ])
  })

  test('needs_review conta como diferente de ready_for_dev', () => {
    const t = tela({ aprovada: { id: 'v1', versaoExterna: '10' } })
    expect(
      planoDaSincronia({
        canvas,
        telas: [t],
        doop: { frames: [frame({ aprovacao: 'needs_review' })] },
      }),
    ).toEqual([
      { tipo: 'espelhar_aprovacao', telaId: 't1', frameId: 'f1', estado: 'ready_for_dev' },
    ])
  })

  test('aprovada já espelhada não gera ação', () => {
    const t = tela({ aprovada: { id: 'v1', versaoExterna: '10' } })
    expect(
      planoDaSincronia({
        canvas,
        telas: [t],
        doop: { frames: [frame({ aprovacao: 'ready_for_dev' })] },
      }),
    ).toEqual([])
  })

  test('ready_for_dev posto à mão no Doop com a atual em proposta → espelhar draft', () => {
    expect(
      planoDaSincronia({
        canvas,
        telas: [tela()],
        doop: { frames: [frame({ aprovacao: 'ready_for_dev' })] },
      }),
    ).toEqual([{ tipo: 'espelhar_aprovacao', telaId: 't1', frameId: 'f1', estado: 'draft' }])
  })

  test('edição no Doop de tela aprovada → trazer_edicao e nunca ready_for_dev', () => {
    const t = tela({ aprovada: { id: 'v1', versaoExterna: '10' } })
    const acoes = planoDaSincronia({
      canvas,
      telas: [t],
      doop: { frames: [frame({ versao: '11', aprovacao: 'needs_review' })] },
    })
    expect(acoes).toEqual([{ tipo: 'trazer_edicao', telaId: 't1', frameId: 'f1' }])
    const depois = tela({
      versaoExterna: '11',
      atual: { id: 'v2', numero: 2, versaoExterna: '11' },
      aprovada: { id: 'v1', versaoExterna: '10' },
    })
    expect(
      planoDaSincronia({
        canvas,
        telas: [depois],
        doop: { frames: [frame({ versao: '11', aprovacao: 'needs_review' })] },
      }),
    ).toEqual([{ tipo: 'espelhar_aprovacao', telaId: 't1', frameId: 'f1', estado: 'draft' }])
  })

  test('frame vazio órfão com o nome de uma tela sem frame → vincular_frame, sem tela fantasma nem frame novo', () => {
    const orfao = frame({ id: 'f7', vazio: true })
    const t = tela({ externoId: null, versaoExterna: null })
    expect(planoDaSincronia({ canvas, telas: [t], doop: { frames: [orfao] } })).toEqual([
      { tipo: 'vincular_frame', telaId: 't1', frame: orfao },
    ])
  })

  test('frame com conteúdo e o mesmo nome não é vinculado (é tela nova do dono)', () => {
    const doDono = frame({ id: 'f7', vazio: false })
    const t = tela({ externoId: null, versaoExterna: null })
    expect(
      planoDaSincronia({ canvas, telas: [t], doop: { frames: [doDono] } }).map((a) => a.tipo),
    ).toEqual(['criar_frame', 'trazer_tela_nova'])
  })

  test('tela com frame que sumiu do Doop → marcar_removida', () => {
    expect(planoDaSincronia({ canvas, telas: [tela()], doop: { frames: [] } })).toEqual([
      { tipo: 'marcar_removida', telaId: 't1' },
    ])
  })

  test('tela removida não é recriada nem recebe outras ações', () => {
    const t = tela({ removidaNoDoop: true, atual: { id: 'v2', numero: 2, versaoExterna: null } })
    expect(planoDaSincronia({ canvas, telas: [t], doop: { frames: [] } })).toEqual([])
  })

  test('ordem das ações: criar_frame, trazer_*, enviar_versao, espelhar_aprovacao, marcar_removida', () => {
    const telas = [
      tela({ id: 'tRem', externoId: 'fRem' }),
      tela({ id: 'tEsp', externoId: 'fEsp', aprovada: { id: 'v1', versaoExterna: '10' } }),
      tela({ id: 'tEnv', externoId: 'fEnv', atual: { id: 'v5', numero: 5, versaoExterna: null } }),
      tela({ id: 'tEd', externoId: 'fEd' }),
      tela({ id: 'tNova', externoId: null, versaoExterna: null }),
    ]
    const frames = [
      frame({ id: 'fEsp' }),
      frame({ id: 'fEnv' }),
      frame({ id: 'fEd', versao: '99' }),
      frame({ id: 'fDoop' }),
    ]
    expect(planoDaSincronia({ canvas, telas, doop: { frames } }).map((a) => a.tipo)).toEqual([
      'criar_frame',
      'trazer_tela_nova',
      'trazer_edicao',
      'enviar_versao',
      'espelhar_aprovacao',
      'marcar_removida',
    ])
  })
})

describe('htmlComparavel', () => {
  test('ignora os data-doop-id que o Doop carimba', () => {
    expect(htmlComparavel('<main data-doop-id="a1"><p data-doop-id=\'b_2\'>Oi</p></main>')).toBe(
      htmlComparavel('<main><p>Oi</p></main>'),
    )
  })

  test('ignora o <link data-doop-webfonts> que o Doop injeta', () => {
    expect(
      htmlComparavel(
        '<link rel="stylesheet" data-doop-webfonts href="https://fonts.exemplo.invalid/css"><main>Oi</main>',
      ),
    ).toBe(htmlComparavel('<main>Oi</main>'))
  })

  test('mudança de texto continua diferente', () => {
    expect(htmlComparavel('<main data-doop-id="a">Oi</main>')).not.toBe(
      htmlComparavel('<main>Olá</main>'),
    )
  })

  test('espaços nas pontas e repetidos não contam', () => {
    expect(htmlComparavel('  <main>\n  Oi </main>\n')).toBe(htmlComparavel('<main> Oi </main>'))
  })
})

describe('versaoVigente (decisão 14)', () => {
  const v = (numero: number, estado: string) => ({ numero, estado })
  test('a mais nova proposta ou aprovada; antiga, substituída e recusada não contam', () => {
    expect(
      versaoVigente([v(4, 'antiga'), v(3, 'antiga'), v(2, 'proposta'), v(1, 'antiga')]),
    ).toEqual(v(2, 'proposta'))
    expect(versaoVigente([v(3, 'recusada'), v(2, 'substituida'), v(1, 'aprovada')])).toEqual(
      v(1, 'aprovada'),
    )
  })
  test('sem vigente, a mais nova não recusada; sem versão, null', () => {
    expect(versaoVigente([v(2, 'recusada'), v(1, 'antiga')])).toEqual(v(1, 'antiga'))
    expect(versaoVigente([])).toBeNull()
  })
})

describe('podePedirMudanca (E8a)', () => {
  const ok = {
    ideiaEstado: 'explorando',
    versaoBaseEhAtual: true,
    pedidoAbertoNaTela: false,
    texto: 'Botão maior',
  }
  test('pode', () => {
    expect(podePedirMudanca(ok)).toEqual({ ok: true })
  })
  test('ideia fora da conversa', () => {
    expect(podePedirMudanca({ ...ok, ideiaEstado: 'consolidada' })).toEqual({
      ok: false,
      motivo: 'Comece a conversa antes de pedir.',
    })
  })
  test('base que não é a atual', () => {
    expect(podePedirMudanca({ ...ok, versaoBaseEhAtual: false })).toEqual({
      ok: false,
      motivo: 'Há uma versão mais nova desta tela.',
    })
  })
  test('pedido já aberto na tela', () => {
    expect(podePedirMudanca({ ...ok, pedidoAbertoNaTela: true })).toEqual({
      ok: false,
      motivo: 'Já há um pedido nesta tela; espere o parceiro.',
    })
  })
  test('texto vazio', () => {
    expect(podePedirMudanca({ ...ok, texto: '   ' })).toEqual({
      ok: false,
      motivo: 'Diga o que mudar.',
    })
  })
})

describe('podeAprovar (E8b)', () => {
  test('a proposta mais nova pode', () => {
    expect(podeAprovar({ estado: 'proposta', ehAMaisNova: true })).toEqual({ ok: true })
  })
  test('uma que não é a mais nova', () => {
    expect(podeAprovar({ estado: 'proposta', ehAMaisNova: false })).toEqual({
      ok: false,
      motivo: 'Há uma versão mais nova desta tela.',
    })
  })
  test('só proposta', () => {
    for (const estado of ['aprovada', 'antiga', 'recusada', 'substituida'] as const) {
      expect(podeAprovar({ estado, ehAMaisNova: true })).toEqual({
        ok: false,
        motivo: 'Só uma versão proposta pode ser aprovada.',
      })
    }
  })
})

describe('efeitoDaAprovacao e efeitoDeManter (E8b)', () => {
  test('aprovar v3 com v2 aprovada → v3 aprovada, v2 substituida', () => {
    expect(
      efeitoDaAprovacao(
        [
          { id: 'v3', estado: 'proposta' },
          { id: 'v2', estado: 'aprovada' },
          { id: 'v1', estado: 'antiga' },
        ],
        'v3',
      ),
    ).toEqual([
      { id: 'v3', estado: 'aprovada' },
      { id: 'v2', estado: 'substituida' },
    ])
  })
  test('aprovar v3 com v1 e v2 propostas → v1 e v2 antigas', () => {
    expect(
      efeitoDaAprovacao(
        [
          { id: 'v3', estado: 'proposta' },
          { id: 'v2', estado: 'proposta' },
          { id: 'v1', estado: 'proposta' },
        ],
        'v3',
      ),
    ).toEqual([
      { id: 'v3', estado: 'aprovada' },
      { id: 'v2', estado: 'antiga' },
      { id: 'v1', estado: 'antiga' },
    ])
  })
  test('manter recusa a v3 e a aprovada volta a ser a atual', () => {
    const versoes = [
      { id: 'v3', numero: 3, estado: 'proposta' as const },
      { id: 'v2', numero: 2, estado: 'aprovada' as const },
    ]
    expect(efeitoDeManter(versoes, 'v3')).toEqual([{ id: 'v3', estado: 'recusada' }])
  })
  test('manter só recusa uma proposta', () => {
    expect(efeitoDeManter([{ id: 'v2', numero: 2, estado: 'aprovada' }], 'v2')).toEqual([])
  })
})

describe('elementoSchema (E8a)', () => {
  const ok = { doopId: 'confirmar', seletor: 'body>main>button', nome: 'Confirmar', texto: '' }
  test('aceita o elemento do visualizador e o do link do Doop', () => {
    expect(elementoSchema.safeParse(ok).success).toBe(true)
    expect(elementoSchema.safeParse({ ...ok, doopId: null }).success).toBe(true)
  })
  test('recusa doopId com espaço e campo a mais', () => {
    expect(elementoSchema.safeParse({ ...ok, doopId: 'a b' }).success).toBe(false)
    expect(elementoSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false)
  })
})

describe('diferencasEntreVersoes (E8b)', () => {
  const v2 =
    '<main><h1 data-doop-id="t">Seus dados</h1><div data-doop-id="cel">Celular</div>' +
    '<button data-doop-id="ok">Confirmar</button></main>'
  test('marca o que entrou e o que mudou, nunca o que ficou igual', () => {
    const v3 =
      '<main><h1 data-doop-id="t">Seus dados</h1><div data-doop-id="cel">Celular</div>' +
      '<div data-doop-id="conv">Convênio</div>' +
      '<button data-doop-id="ok" class="maior">Confirmar horário</button></main>'
    expect(diferencasEntreVersoes(v2, v3)).toEqual(['conv', 'ok'])
  })
  test('sem data-doop-id não marca nada', () => {
    expect(diferencasEntreVersoes('<main>a</main>', '<main>b</main>')).toEqual([])
  })
  test('ignora o que está em script e comentário, e id fora do formato', () => {
    const b = v2 + '<!-- <p data-doop-id="x">y</p> --><p data-doop-id="a b">z</p>'
    expect(diferencasEntreVersoes(v2, b)).toEqual([])
  })
})

describe('avisoDeTelaAprovada (E8b; E10 passa as demandas)', () => {
  test('sem demandas', () => {
    expect(avisoDeTelaAprovada({ aprovada: 2, proposta: 3 })).toBe(
      'Esta tela já estava aprovada na v2. A v3 só vale depois do seu ok.',
    )
  })
  test('com uma e com duas demandas', () => {
    expect(avisoDeTelaAprovada({ aprovada: 2, proposta: 3, demandas: ['Agenda'] })).toBe(
      'Esta tela já estava aprovada na v2. A v3 só vale depois do seu ok, e a demanda Agenda usa esta tela.',
    )
    expect(avisoDeTelaAprovada({ aprovada: 2, proposta: 3, demandas: ['A', 'B'] })).toBe(
      'Esta tela já estava aprovada na v2. A v3 só vale depois do seu ok, e as demandas A, B usam esta tela.',
    )
  })
})

describe('telaParaADemanda (E10)', () => {
  const v = (id: string, numero: number, estado: string) => ({ id, numero, estado })
  test('aprovada e mais nova → leva a aprovada', () => {
    expect(telaParaADemanda(2, [v('b', 2, 'aprovada'), v('a', 1, 'substituida')])).toEqual({
      ok: true,
      versaoId: 'b',
      numero: 2,
    })
  })
  test('antiga ou recusada mais nova não bloqueia', () => {
    expect(
      telaParaADemanda(1, [v('c', 3, 'recusada'), v('b', 2, 'antiga'), v('a', 1, 'aprovada')]),
    ).toEqual({ ok: true, versaoId: 'a', numero: 1 })
  })
  test('proposta mais nova que a aprovada bloqueia com o motivo', () => {
    expect(telaParaADemanda(3, [v('b', 2, 'proposta'), v('a', 1, 'aprovada')])).toEqual({
      ok: false,
      motivo: 'A tela 3 tem uma versão esperando você.',
    })
  })
  test('tela nunca aprovada bloqueia', () => {
    expect(telaParaADemanda(1, [v('a', 1, 'proposta')])).toEqual({
      ok: false,
      motivo: 'A tela 1 ainda não foi aprovada.',
    })
    expect(telaParaADemanda(4, [])).toEqual({
      ok: false,
      motivo: 'A tela 4 ainda não foi aprovada.',
    })
  })
})

describe('demandasAfetadas (E10, Pergunta 4)', () => {
  const d = (
    id: string,
    marco: string | null,
    telas: string[],
    encerrada: string | null = null,
  ) => ({
    id,
    titulo: `Demanda ${id}`,
    telasAprovadas: telas,
    marco,
    encerrada,
  })
  test('demanda em desenho troca', () => {
    expect(demandasAfetadas('v2', [d('a', 'desenho', ['v1', 'v2'])])).toEqual({
      trocar: [{ id: 'a', titulo: 'Demanda a' }],
      avisar: [],
    })
  })
  test('antes do código (recebida, planejada ou etapa do dono) também troca', () => {
    const r = demandasAfetadas('v2', [
      d('a', 'recebida', ['v2']),
      d('b', 'planejada', ['v2']),
      d('c', null, ['v2']),
    ])
    expect(r.trocar.map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(r.avisar).toEqual([])
  })
  test('demanda com código em andamento só avisa', () => {
    expect(
      demandasAfetadas('v2', [d('a', 'desenvolvida', ['v2']), d('b', 'testada', ['v2'])]),
    ).toEqual({
      trocar: [],
      avisar: [
        { id: 'a', titulo: 'Demanda a' },
        { id: 'b', titulo: 'Demanda b' },
      ],
    })
  })
  test('encerrada não aparece, nem a que não usa a versão', () => {
    expect(
      demandasAfetadas('v2', [d('a', 'desenho', ['v2'], 'entregue'), d('b', 'desenho', ['v1'])]),
    ).toEqual({ trocar: [], avisar: [] })
  })
})

describe('arquivoDaTelaNaDemanda (E10)', () => {
  test('posição e nome sem acento, só [a-z0-9-], .html', () => {
    expect(arquivoDaTelaNaDemanda(1, 'Escolher horário')).toBe('tela-1-escolher-horario.html')
    expect(arquivoDaTelaNaDemanda(12, '  Seus dados / Convênio!! ')).toBe(
      'tela-12-seus-dados-convenio.html',
    )
  })
  test('nome vazio ou só símbolos vira só a posição; nome longo é cortado', () => {
    expect(arquivoDaTelaNaDemanda(3, '***')).toBe('tela-3.html')
    expect(arquivoDaTelaNaDemanda(2, 'a'.repeat(200))).toBe(`tela-2-${'a'.repeat(40)}.html`)
  })
})
