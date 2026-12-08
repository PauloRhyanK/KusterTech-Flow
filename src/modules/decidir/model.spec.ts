import { MOTIVO_CONFERIR_TELAS } from '@/modules/demandas/model'
import { describe, expect, it } from 'vitest'
import {
  pedidoDaDemanda,
  chaveDoAvisoDoItem,
  classeDoItem,
  emAndamento,
  hrefDoItem,
  separarPilha,
  travasDaManutencaoNoPlantao,
  type ClasseDoItem,
  type ItemDaPilha,
  amanhaAsSeis,
  chaveDaDemanda,
  chaveDaIssue,
  chaveDoPlanejamento,
  ORDEM_DOS_ITENS,
  PERGUNTAS,
  RESPOSTAS_DO_FLOW,
  chaveDaPublicacao,
  chaveDaEtapaParada,
  chaveValida,
  montarPilha,
  numeroDoPrDaTrava,
  travaDeCorrecao,
  explicarTrava,
  motivosDaIssue,
  respostasDoItem,
  textoDaTrava,
  trechosComLink,
  tipoDaDecisao,
  tipoDaDemanda,
  type DecisaoDoRetrato,
  type AvisoDaPublicacaoNaPilha,
  type EtapaParadaNaPilha,
  type DemandaEsperando,
  type MarcaDaConversa,
} from './model'
import { ehTravaDePublicacao } from '@/modules/demandas/ressalva'
import type { PlanejamentoEsperandoODono } from '@/modules/fabrica-operacao/queries-do-planejamento'

const AGORA = new Date('2026-11-21T15:00:00Z')

function demanda(o: Partial<DemandaEsperando> = {}): DemandaEsperando {
  return {
    id: 'd1',
    titulo: 'Corrigir o cadastro',
    projeto: 'Projeto Alfa',
    repositorio: 'kustertech-exemplo/alfa',
    tipo: 'defeito',
    origem: 'flow',
    nivel: 'vai_sozinho',
    espera: 'decidir_destino',
    esperaMotivo: null,
    urlDaTrava: null,
    desfecho: null,
    esperaDesde: new Date('2026-11-21T12:00:00Z'),
    versaoDoDesenho: 0,
    etapaAtual: 'triagem',
    rotuloDaEtapa: 'Triagem',
    descricao: null,
    anexos: 0,
    triagem: { tamanho: 'Pequeno', mexeEm: 'Cadastro', motivo: 'm', destino: 'fila' },
    ...o,
  }
}

function decisao(o: Partial<DecisaoDoRetrato> = {}): DecisaoDoRetrato {
  return {
    titulo: '[fábrica] orquestrador: pergunta para o Paulo',
    url: 'https://github.com/kustertech-exemplo/alfa/issues/7',
    planoId: 'p1',
    repo: 'kustertech-exemplo/alfa',
    feature: 'cadastro',
    faseAtual: null,
    raias: { concluidas: 0, total: 0 },
    ...o,
  }
}

function marca(chave: string, o: Partial<MarcaDaConversa> = {}): MarcaDaConversa {
  return { chave, encerrada: false, guardadaEm: null, adiadaAte: null, puladaEm: null, ...o }
}

const nomeDoProjeto = () => 'Projeto Alfa'
const pilha = (e: Partial<Parameters<typeof montarPilha>[0]>) =>
  montarPilha({ demandas: [], decisoes: [], marcas: [], agora: AGORA, nomeDoProjeto, ...e })

describe('tipoDaDemanda', () => {
  it('mapeia as esperas', () => {
    expect(tipoDaDemanda(demanda({ espera: 'travada' }))).toBe('trava')
    expect(tipoDaDemanda(demanda({ espera: 'teste_falhou' }))).toBe('trava')
    expect(tipoDaDemanda(demanda({ espera: 'aprovar_desenho' }))).toBe('desenho')
    expect(tipoDaDemanda(demanda({ espera: 'concluir_etapa' }))).toBe('concluir_etapa')
    expect(tipoDaDemanda(demanda())).toBe('pedido')
    expect(tipoDaDemanda(demanda({ triagem: null }))).toBe('nao_classificada')
    expect(tipoDaDemanda(demanda({ tipo: null }))).toBe('nao_classificada')
    expect(tipoDaDemanda(demanda({ espera: 'planejar_comigo' }))).toBeNull()
  })
})

describe('tipoDaDecisao', () => {
  it('reconhece o fim de fase pelo título', () => {
    for (const t of [
      'aprovar fase',
      'aprovar mudança de fase',
      'PR do orquestrador precisa de aprovação',
    ]) {
      expect(tipoDaDecisao(`[fábrica] orquestrador: ${t}`)).toBe('fim_de_fase')
    }
    expect(tipoDaDecisao('[fábrica] orquestrador: pergunta para o Paulo')).toBe(
      'decisao_da_fabrica',
    )
    expect(tipoDaDecisao('Pausa: x')).toBe('decisao_da_fabrica')
  })
})

describe('pedido e plano no cartão', () => {
  it('o cartão do pedido traz a descrição como foi escrita e o plano da triagem', () => {
    const plano = {
      pedido: 'Quer um texto pronto para conversar com o lead.',
      muda: ['Meu dia: aba de sugestões'],
      opcoes: [
        { nome: 'Texto fixo', tamanho: 'pequeno' as const, descricao: 'Escrito pela equipe.' },
      ],
      conflitos: [],
      recomendacao: 'Texto fixo.',
    }
    const base = demanda()
    const { itens } = pilha({
      demandas: [
        demanda({
          descricao: 'Vi que a aba sugere ações.\n\nPelo WhatsApp de Sistema Alfa · ticket R-0001',
          triagem: { ...base.triagem!, plano },
        }),
      ],
    })
    expect(itens[0]!.pedido).toBe(
      'Vi que a aba sugere ações.\n\nPelo WhatsApp de Sistema Alfa · ticket R-0001',
    )
    expect(itens[0]!.plano).toEqual(plano)
  })

  it('pedidoDaDemanda: vazia → null; longa é cortada com reticências', () => {
    expect(pedidoDaDemanda('  ')).toBeNull()
    const longa = pedidoDaDemanda('x'.repeat(3000))!
    expect(longa).toHaveLength(1500)
    expect(longa.endsWith('…')).toBe(true)
  })
})

describe('montarPilha', () => {
  it('ordena por tipo e, no mesmo tipo, a mais antiga primeiro', () => {
    const { itens } = pilha({
      demandas: [
        demanda({ id: 'a', espera: 'concluir_etapa' }),
        demanda({ id: 'b', esperaDesde: new Date('2026-11-21T13:00:00Z') }),
        demanda({ id: 'c', esperaDesde: new Date('2026-11-21T10:00:00Z') }),
        demanda({ id: 'd', triagem: null }),
        demanda({ id: 'e', espera: 'aprovar_desenho' }),
        demanda({ id: 'f', espera: 'travada' }),
        demanda({ id: 'g', espera: 'planejar_comigo' }),
      ],
      decisoes: [
        decisao({
          url: 'https://github.com/x/y/issues/1',
          titulo: '[fábrica] orquestrador: aprovar fase',
        }),
        decisao({ url: 'https://github.com/x/y/issues/2' }),
      ],
    })
    expect(itens.map((i) => i.tipo)).toEqual([
      'trava',
      'fim_de_fase',
      'decisao_da_fabrica',
      'desenho',
      'nao_classificada',
      'pedido',
      'pedido',
      'concluir_etapa',
    ])
    const pedidos = itens.filter((i) => i.tipo === 'pedido').map((i) => i.ref)
    expect(pedidos.map((r) => (r.tipo === 'demanda' ? r.demandaId : ''))).toEqual(['c', 'b'])
  })

  it('mesma URL em dois planos vira um item; URL que não é issue fica de fora', () => {
    const { itens } = pilha({
      decisoes: [
        decisao({ planoId: 'p1' }),
        decisao({ planoId: 'p2' }),
        decisao({ url: 'https://github.com/a/b/pull/1' }),
        decisao({ url: 'https://exemplo.com/a/b/issues/1' }),
      ],
    })
    expect(itens).toHaveLength(1)
    expect(itens[0]!.ref).toMatchObject({ tipo: 'issue', numero: 7, planoId: 'p1' })
  })

  it('encerrada sai, adiada no futuro sai, no passado volta, guardada vai para guardados, pulada vai para o fim', () => {
    const ds = ['a', 'b', 'c', 'd', 'e'].map((id, i) =>
      demanda({ id, esperaDesde: new Date(Date.UTC(2026, 10, 21, 1 + i)) }),
    )
    const k = (i: number) => chaveDaDemanda(ds[i]!.id, ds[i]!.espera, ds[i]!.esperaDesde)
    const { itens, guardados } = pilha({
      demandas: ds,
      marcas: [
        marca(k(0), { encerrada: true }),
        marca(k(1), { adiadaAte: new Date('2026-11-22T09:00:00Z') }),
        marca(k(2), {
          adiadaAte: new Date('2026-11-21T14:00:00Z'),
          puladaEm: new Date('2026-11-21T14:30:00Z'),
        }),
        marca(k(3), { guardadaEm: new Date('2026-11-21T14:00:00Z') }),
      ],
    })
    expect(guardados.map((i) => i.chave)).toEqual([k(3)])
    expect(itens.map((i) => i.chave)).toEqual([k(4), k(2)])
  })

  it('fim de fase com fase atual: título, fato e pergunta', () => {
    const { itens } = pilha({
      decisoes: [
        decisao({
          titulo: '[fábrica] orquestrador: aprovar fase',
          faseAtual: '2',
          raias: { concluidas: 6, total: 6 },
        }),
        decisao({
          url: 'https://github.com/x/y/issues/9',
          titulo: '[fábrica] orquestrador: aprovar fase',
        }),
      ],
    })
    const com = itens.find((i) => i.chave.endsWith('/7'))!
    expect(com.titulo).toBe('Fase 2 concluída: cadastro')
    expect(com.fatos).toEqual([{ rotulo: 'Raias', valor: '6 de 6' }])
    expect(com.pergunta).toBe('Aprovo a fase e sigo para a próxima?')
    expect(itens.find((i) => i.chave.endsWith('/9'))!.titulo).toBe('Fim de fase: cadastro')
  })

  it('decisão da Fábrica usa o título sem o prefixo como pergunta', () => {
    const { itens } = pilha({ decisoes: [decisao()] })
    expect(itens[0]!.pergunta).toBe('orquestrador: pergunta para o Paulo')
    expect(itens[0]!.linha).toBe('Fábrica · cadastro')
    expect(itens[0]!.relato).toEqual({
      resumo: 'Issue da Fábrica no GitHub',
      href: 'https://github.com/kustertech-exemplo/alfa/issues/7',
      externo: true,
    })
  })

  it('demanda: o tamanho da triagem aparece com acento ("medio" → "médio")', () => {
    const base = demanda()
    const { itens } = pilha({
      demandas: [{ ...base, triagem: { ...base.triagem!, tamanho: 'medio' } }],
    })
    expect(itens[0]!.fatos[0]).toEqual({ rotulo: 'Tamanho', valor: 'médio' })
  })

  it('demanda: linha, fatos e relato', () => {
    const { itens } = pilha({ demandas: [demanda({ descricao: 'texto', anexos: 2 })] })
    expect(itens[0]!.linha).toBe('Defeito · Flow · há 3 h')
    expect(itens[0]!.fatos).toEqual([
      { rotulo: 'Tamanho', valor: 'Pequeno' },
      { rotulo: 'Mexe em', valor: 'Cadastro' },
    ])
    expect(itens[0]!.relato).toEqual({
      resumo: 'Relato original: texto e 2 anexos',
      href: '/demandas/d1',
      externo: false,
    })
    expect(pilha({ demandas: [demanda()] }).itens[0]!.relato).toBeNull()
  })

  it('demanda: o resumo do relato diz só o que existe', () => {
    const resumo = (o: Partial<DemandaEsperando>) =>
      pilha({ demandas: [demanda(o)] }).itens[0]!.relato?.resumo
    expect(resumo({ descricao: 'texto', anexos: 0 })).toBe('Relato original: texto')
    expect(resumo({ descricao: '   ', anexos: 2 })).toBe('Relato original: 2 anexos')
    expect(resumo({ descricao: null, anexos: 1 })).toBe('Relato original: 1 anexo')
    expect(resumo({ descricao: 'texto', anexos: 1 })).toBe('Relato original: texto e 1 anexo')
  })
})

describe('chaves', () => {
  it('chaveValida aceita só os dois formatos', () => {
    expect(chaveValida(chaveDaDemanda('d1', 'travada', new Date(1000)))).toBe(true)
    expect(chaveValida(chaveDaDemanda('d1', 'triagem', new Date(1000)))).toBe(true)
    expect(chaveValida(chaveDaIssue('https://github.com/a/b/issues/3'))).toBe(true)
    expect(chaveValida('issue:https://github.com/a/b/pull/1')).toBe(false)
    expect(chaveValida('demanda:x')).toBe(false)
    expect(
      chaveValida(chaveDaPublicacao('parado-0b7f6c1e-1111-4111-8111-111111111111', new Date(5))),
    ).toBe(true)
    expect(chaveValida('publicacao:parado r1:5')).toBe(false)
    expect(chaveValida('publicacao:parado-r1')).toBe(false)
  })
})

describe('avisos da publicação na pilha', () => {
  const RUN = 'https://github.com/kustertech-exemplo/cais/actions/runs/88'
  function aviso(o: Partial<AvisoDaPublicacaoNaPilha> = {}): AvisoDaPublicacaoNaPilha {
    return {
      id: 'parado-r1',
      repositorioId: 'r1',
      titulo:
        'CAIS parou: o deploy terminou, mas o site no ar mostra a versão 1111111, não 2222222',
      contexto:
        'o workflow ficou verde, mas o site não trocou de versão; confira o servidor e retome a fila',
      href: RUN,
      externo: true,
      tom: 'erro',
      desde: new Date('2026-11-21T14:50:00Z'),
      projeto: 'CAIS',
      repositorio: 'kustertech-exemplo/cais',
      ...o,
    }
  }

  it('cada aviso vira um item "publicacao" com o run como relato e sem respostas rápidas', () => {
    const { itens } = pilha({ publicacoes: [aviso()] })
    expect(itens).toEqual([
      {
        chave: chaveDaPublicacao('parado-r1', new Date('2026-11-21T14:50:00Z')),
        tipo: 'publicacao',
        titulo:
          'CAIS parou: o deploy terminou, mas o site no ar mostra a versão 1111111, não 2222222',
        pergunta: 'Confira o servidor e retome a fila na tela Publicação.',
        projeto: 'CAIS',
        repositorio: 'kustertech-exemplo/cais',
        linha: 'Publicação · há 10 min',
        desde: new Date('2026-11-21T14:50:00Z'),
        fatos: [],
        relato: {
          resumo:
            'o workflow ficou verde, mas o site não trocou de versão; confira o servidor e retome a fila',
          href: RUN,
          externo: true,
        },
        ref: { tipo: 'publicacao', repositorioId: 'r1', avisoId: 'parado-r1', tom: 'erro' },
      },
    ])
    expect(respostasDoItem(itens[0]!)).toEqual([])
  })

  it('a pergunta segue o caso: falhou, dispensado; sem run, o relato leva à tela Publicação', () => {
    const { itens } = pilha({
      publicacoes: [
        aviso({ id: 'falhou-r1', tom: 'atencao' }),
        aviso({
          id: 'dispensado-r2',
          repositorioId: 'r2',
          tom: 'atencao',
          href: '#r2',
          externo: false,
        }),
      ],
    })
    expect(itens.map((i) => i.pergunta)).toEqual([
      'Confira se o site mostra mesmo a versão que você espera.',
      'Um agente está consertando. Confira o run se quiser saber o que quebrou.',
    ])
    expect(itens[0]!.relato).toEqual({
      resumo: aviso().contexto,
      href: '/publicacao#r2',
      externo: false,
    })
  })

  it('o aviso de erro (fila parada) vem antes do de atenção, mesmo mais novo', () => {
    const { itens } = pilha({
      publicacoes: [
        aviso({ id: 'dispensado-r2', tom: 'atencao', desde: new Date('2026-11-21T14:40:00Z') }),
        aviso(),
      ],
    })
    expect(itens.map((i) => i.ref.tipo === 'publicacao' && i.ref.avisoId)).toEqual([
      'parado-r1',
      'dispensado-r2',
    ])
  })

  it('a publicação vem depois das travas e antes do fim de fase; pular e adiar valem para ela', () => {
    const trava = demanda({
      id: 'd9',
      espera: 'travada',
      esperaDesde: new Date('2026-11-21T10:00:00Z'),
    })
    const fimDeFase = decisao({ titulo: '[fábrica] orquestrador: aprovar fase' })
    const { itens } = pilha({ demandas: [trava], decisoes: [fimDeFase], publicacoes: [aviso()] })
    expect(itens.map((i) => i.tipo)).toEqual(['trava', 'publicacao', 'fim_de_fase'])

    const chave = chaveDaPublicacao('parado-r1', new Date('2026-11-21T14:50:00Z'))
    const adiado = pilha({
      publicacoes: [aviso()],
      marcas: [marca(chave, { adiadaAte: new Date('2026-11-22T09:00:00Z') })],
    })
    expect(adiado.itens).toEqual([])
  })
})

describe('decisão da Fábrica no cabeçalho', () => {
  it('título e pergunta dizem o assunto, sem os prefixos', () => {
    const { itens } = pilha({
      decisoes: [decisao({ titulo: '[fábrica] pergunta: Cobrar à vista?' })],
    })
    expect(itens[0]).toMatchObject({
      tipo: 'decisao_da_fabrica',
      titulo: 'Cobrar à vista?',
      pergunta: 'Cobrar à vista?',
    })
  })
})

describe('amanhaAsSeis', () => {
  it('06:00 do dia seguinte em São Paulo', () => {
    expect(amanhaAsSeis(new Date('2026-11-21T23:30:00-03:00')).toISOString()).toBe(
      new Date('2026-11-22T06:00:00-03:00').toISOString(),
    )
    expect(amanhaAsSeis(new Date('2026-11-22T01:00:00-03:00')).toISOString()).toBe(
      new Date('2026-11-23T06:00:00-03:00').toISOString(),
    )
  })
})

describe('motivosDaIssue', () => {
  const corpo = (motivos: string) =>
    `PR: https://github.com/kustertech-exemplo/alfa/pull/7\nMotivo da acordada: fase_concluida\n\nMotivos:\n${motivos}\n\nPara aprovar, mergeie o PR.`

  it('as linhas "- " do bloco "Motivos:" do corpo escrito pelo despachante, em ordem', () => {
    expect(
      motivosDaIssue(
        corpo(
          '- mudanças de verificação na fase 3\n- aprovar fase (o orquestrador foi acordado por fase_concluida)',
        ),
      ),
    ).toEqual({
      motivos: [
        'mudanças de verificação na fase 3',
        'aprovar fase (o orquestrador foi acordado por fase_concluida)',
      ],
      restantes: 0,
    })
  })

  it('sem bloco, corpo nulo ou bloco vazio: nada', () => {
    expect(motivosDaIssue(null)).toEqual({ motivos: [], restantes: 0 })
    expect(motivosDaIssue('PR: x\n\n- solto fora do bloco')).toEqual({ motivos: [], restantes: 0 })
    expect(motivosDaIssue('Motivos:\n\n- depois da linha em branco')).toEqual({
      motivos: [],
      restantes: 0,
    })
  })

  it('para na primeira linha que não é item, aceita CRLF e ignora item vazio', () => {
    expect(motivosDaIssue('Motivos:\r\n- um\r\n-   \r\n- dois\r\nTexto\r\n- fora')).toEqual({
      motivos: ['um', 'dois'],
      restantes: 0,
    })
  })

  it('no máximo 5 motivos de até 200 caracteres; o resto vira a contagem', () => {
    const linhas = Array.from({ length: 7 }, (_, i) => `- m${i}`).join('\n')
    expect(motivosDaIssue(corpo(linhas))).toEqual({
      motivos: ['m0', 'm1', 'm2', 'm3', 'm4'],
      restantes: 2,
    })
    const [longo] = motivosDaIssue(corpo('- ' + 'x'.repeat(300))).motivos
    expect(longo).toBe('x'.repeat(199) + '…')
  })
})

describe('textoDaTrava', () => {
  it('teste que falhou explica o que cada botão faz, depois do resumo do teste', () => {
    expect(textoDaTrava('teste_falhou', 'Quase tudo funciona.\n')).toBe(
      'Quase tudo funciona.\n\nRetomar: o teste roda outra vez no mesmo código (serve quando a falha foi passageira).\n' +
        'Entregar o que funciona: a demanda segue para a entrega como está, e o que faltou vira uma demanda nova.\n' +
        'Encerrar a demanda: ela fecha como está, sem correção.',
    )
  })

  it('trava comum mostra só o motivo', () => {
    expect(textoDaTrava('travada', ' O PR não passou no CI. ')).toBe('O PR não passou no CI.')
  })

  it('com desfecho, diz o que o orquestrador concluiu e leva à outra demanda', () => {
    const outra = '7b7ba4b8-1111-4222-8333-444444444444'
    expect(textoDaTrava('travada', 'm', { resultado: 'duplicada', de: outra })).toBe(
      'O orquestrador concluiu que esta demanda é duplicada da 7b7ba4b8: o que ela pede já está feito lá. Não há plano a fazer.\n\n' +
        `A outra demanda: /demandas/${outra}`,
    )
    expect(textoDaTrava('travada', 'm', { resultado: 'duplicada', de: null })).toBe(
      'O orquestrador concluiu que esta demanda é duplicada de outra demanda. Não há plano a fazer.',
    )
    expect(textoDaTrava('travada', 'm', { resultado: 'ja_resolvida', de: null })).toBe(
      'O orquestrador concluiu que o que esta demanda pede já está resolvido no repositório. Não há plano a fazer.',
    )
  })

  it('sem motivo usa o texto padrão', () => {
    expect(textoDaTrava('travada', null)).toBe('A demanda está travada e espera você.')
    expect(textoDaTrava('teste_falhou', '  ')).toMatch(/^O teste no navegador falhou\.\n\nRetomar:/)
  })
})

describe('numeroDoPrDaTrava', () => {
  const repo = 'kustertech-exemplo/alfa'
  it('só o PR do repositório da demanda, sem diferença de caixa', () => {
    expect(numeroDoPrDaTrava('https://github.com/kustertech-exemplo/alfa/pull/500', repo)).toBe(500)
    expect(numeroDoPrDaTrava('https://github.com/Kustertech-Exemplo/Alfa/pull/7', repo)).toBe(7)
  })
  it('outro repositório, issue, lixo ou nulo não têm PR', () => {
    expect(
      numeroDoPrDaTrava('https://github.com/kustertech-exemplo/beta/pull/500', repo),
    ).toBeNull()
    expect(
      numeroDoPrDaTrava('https://github.com/kustertech-exemplo/alfa/issues/5', repo),
    ).toBeNull()
    expect(numeroDoPrDaTrava('https://github.com/kustertech-exemplo/alfa/pull/0', repo)).toBeNull()
    expect(
      numeroDoPrDaTrava('https://github.com/kustertech-exemplo/alfa/pull/5/files', repo),
    ).toBeNull()
    expect(numeroDoPrDaTrava(null, repo)).toBeNull()
  })
})

describe('travaDeCorrecao', () => {
  it('só os motivos da correção com PR aberto para conferir (demandas.py)', () => {
    for (const m of [
      'PR de correção sem CI: revise e faça o merge',
      'o PR da correção mexe em caminho protegido: .github/x.yml',
      'o PR da correção do teste está com o CI vermelho',
      'o CI da correção do teste não terminou em 2 h',
      'o GitHub recusou o merge da correção',
      'O revisor da Fábrica reprovou a correção: falta o teste do quadro',
      'O revisor da Fábrica não conseguiu avaliar a correção, nem na segunda tentativa',
      'O revisor da Fábrica passou de 2 h sem avaliar a correção',
    ]) {
      expect(travaDeCorrecao(m), m).toBe(true)
    }
    for (const m of [
      'o PR do plano foi recusado',
      'o desenho foi recusado',
      'o PR da correção já estava mergeado antes de o kit conferir',
      'o PR da correção está em outro repositório',
      null,
    ]) {
      expect(travaDeCorrecao(m), String(m)).toBe(false)
    }
  })

  it('a trava de correção leva o número do PR na ref; as outras, não', () => {
    const pr = 'https://github.com/kustertech-exemplo/alfa/pull/500'
    const trava = (esperaMotivo: string) =>
      pilha({ demandas: [demanda({ espera: 'travada', esperaMotivo, urlDaTrava: pr })] }).itens[0]!
        .ref
    expect(trava('PR de correção sem CI: revise e faça o merge')).toMatchObject({ prDaTrava: 500 })
    expect(trava('o PR do plano foi recusado')).toMatchObject({ prDaTrava: null })
  })
})

describe('trava do PR de sessão (F2b)', () => {
  it('a trava da etapa externa leva o número do PR, como a da correção', () => {
    const pr = 'https://github.com/kustertech-exemplo/alfa/pull/500'
    const ref = pilha({
      demandas: [
        demanda({
          espera: 'travada',
          esperaMotivo: 'A etapa "pr-da-sessao" travou: precisa do dono',
          urlDaTrava: pr,
          detalheDaTrava: {
            etapa: 'pr-da-sessao',
            tipoDaEtapa: 'implementacao',
            categoria: 'decisao',
            motivo: 'precisa do dono',
            tentativas: [],
            prUrl: pr,
            falhasTecnicas: 0,
            correcoes: 0,
            externa: true,
          },
        }),
      ],
    }).itens[0]!.ref
    expect(ref).toMatchObject({ prDaTrava: 500 })
  })
})

describe('cartão da trava (D4)', () => {
  const detalheDaTrava = {
    etapa: 'exportar-pessoas',
    tipoDaEtapa: 'implementacao',
    categoria: 'codigo' as const,
    motivo: 'escalar: CI vermelho',
    tentativas: [],
    prUrl: null,
    falhasTecnicas: 0,
    correcoes: 2,
  }
  const item = (o: Partial<DemandaEsperando>) =>
    pilha({ demandas: [demanda({ espera: 'travada', esperaMotivo: 'x', detalheDaTrava, ...o })] })
      .itens[0]!

  it('a trava com detalhe ganha o cartão, e a pergunta do item é a dele', () => {
    const i = item({})
    expect(i.trava?.acoes[0]).toEqual({ chave: 'retomar_mais_forte', rotulo: 'Tentar com o Opus' })
    expect(i.pergunta).toBe(i.trava?.pergunta)
  })

  it('sem detalhe, com desfecho, publicação ou conferir telas: sem cartão', () => {
    expect(item({ detalheDaTrava: null }).trava).toBeUndefined()
    expect(item({ desfecho: { resultado: 'duplicada', de: null } }).trava).toBeUndefined()
    expect(item({ esperaMotivo: MOTIVO_CONFERIR_TELAS }).trava).toBeUndefined()
    expect(item({ espera: 'teste_falhou' }).trava).toBeUndefined()
  })

  it('a trava da demanda inteira (sem detalhe) ganha o cartão claro, sem os fatos da triagem', () => {
    const i = item({
      detalheDaTrava: null,
      esperaMotivo: 'O plano terminou sem nenhuma mudança de código para publicar.',
    })
    expect(i.pergunta).toBe(
      'A Fábrica terminou o plano sem mudar código. O pedido já está atendido?',
    )
    expect(i.trava?.acoes.map((a) => a.chave)).toEqual(['explicar', 'encerrar'])
    expect(i.fatos).toEqual([])
    // um motivo sem cartão fica como estava: pergunta genérica e os fatos da triagem
    const outro = item({ detalheDaTrava: null, esperaMotivo: 'o PR do plano foi recusado' })
    expect(outro.trava).toBeUndefined()
    expect(outro.pergunta).toBe('Qual caminho seguimos?')
    expect(outro.fatos.map((f) => f.rotulo)).toEqual(['Tamanho', 'Mexe em'])
  })

  it('Decidir só com negócio (F3): ambiente, configuração e orçamento não viram item', () => {
    const com = (categoria: string) =>
      pilha({
        demandas: [
          demanda({
            espera: 'travada',
            esperaMotivo: 'x',
            detalheDaTrava: { ...detalheDaTrava, categoria } as never,
          }),
        ],
      }).itens
    expect(com('ambiente')).toEqual([])
    expect(com('configuracao')).toEqual([])
    expect(com('orcamento')).toEqual([])
    expect(com('decisao')).toHaveLength(1)
    expect(com('codigo')).toHaveLength(1)
    expect(com('parte_que_nao_sai')).toHaveLength(1)
    // o teste no navegador esgotado não tem linha na Saúde: continua no Decidir
    const teste = pilha({
      demandas: [
        demanda({
          espera: 'travada',
          esperaMotivo: 'x',
          detalheDaTrava: { ...detalheDaTrava, categoria: 'ambiente', tipoDaEtapa: 'teste' },
        }),
      ],
    }).itens
    expect(teste).toHaveLength(1)
  })
})

describe('respostasDoItem', () => {
  const pilha = (d: DemandaEsperando) =>
    montarPilha({
      demandas: [d],
      decisoes: [],
      marcas: [],
      agora: AGORA,
      nomeDoProjeto: () => null,
    }).itens[0]!
  const chaves = (d: DemandaEsperando) => respostasDoItem(pilha(d)).map((r) => r.chave)

  it('"Entregar o que funciona" só aparece no teste que falhou', () => {
    expect(chaves(demanda({ espera: 'teste_falhou', esperaMotivo: 'r' }))).toEqual([
      'retomar',
      'entregar_parcial',
      'encerrar',
    ])
    expect(respostasDoItem(pilha(demanda({ espera: 'teste_falhou' })))[1]!.rotulo).toBe(
      'Entregar o que funciona',
    )
    expect(chaves(demanda({ espera: 'travada', esperaMotivo: 'CI' }))).toEqual([
      'retomar',
      'encerrar',
    ])
  })

  it('trava com desfecho: só "Encerrar como …", nunca Retomar', () => {
    const outra = '7b7ba4b8-1111-4222-8333-444444444444'
    const duplicada = demanda({
      espera: 'travada',
      esperaMotivo: 'm',
      desfecho: { resultado: 'duplicada', de: outra },
    })
    expect(respostasDoItem(pilha(duplicada))).toEqual([
      { chave: 'encerrar', rotulo: 'Encerrar como duplicada da 7b7ba4b8' },
    ])
    const resolvida = demanda({
      espera: 'travada',
      desfecho: { resultado: 'ja_resolvida', de: null },
    })
    expect(respostasDoItem(pilha(resolvida))).toEqual([
      { chave: 'encerrar', rotulo: 'Encerrar como já resolvida' },
    ])
    expect(pilha(duplicada).ref).toMatchObject({ desfecho: { resultado: 'duplicada', de: outra } })
    // Só a espera travada leva o desfecho.
    expect(
      pilha(demanda({ espera: 'teste_falhou', desfecho: { resultado: 'ja_resolvida', de: null } }))
        .ref,
    ).toMatchObject({ desfecho: null })
  })

  it('os outros tipos seguem com as respostas de sempre', () => {
    expect(chaves(demanda())).toEqual([
      'fila_de_agentes',
      'urgente',
      'lote_da_noite',
      'guardar',
      'recusar',
    ])
  })
})

describe('trechosComLink', () => {
  const ID = '11111111-1111-4111-8111-111111111111'
  it('o caminho de uma demanda vira link; o resto fica texto', () => {
    expect(trechosComLink(`O que faltou virou uma demanda nova: /demandas/${ID}.`)).toEqual([
      { texto: 'O que faltou virou uma demanda nova: ' },
      { texto: `/demandas/${ID}`, href: `/demandas/${ID}` },
      { texto: '.' },
    ])
  })
  it('sem caminho, um trecho só; caminho que não é de demanda não vira link', () => {
    expect(trechosComLink('Registrado.')).toEqual([{ texto: 'Registrado.' }])
    expect(trechosComLink('/demandas/abc e https://x.com/demandas/' + ID)).toEqual([
      { texto: '/demandas/abc e https://x.com/demandas/' + ID },
    ])
  })
})

describe('trava de publicação no Decidir', () => {
  it('os botões dizem que publica ou encerra sem publicar', () => {
    const respostas = respostasDoItem({
      tipo: 'trava',
      ref: { tipo: 'demanda', espera: 'travada', desfecho: null, travaDePublicacao: true },
    } as unknown as Parameters<typeof respostasDoItem>[0])
    expect(respostas).toEqual([
      { chave: 'retomar', rotulo: 'Publicar mesmo assim' },
      { chave: 'encerrar', rotulo: 'Encerrar sem publicar' },
    ])
  })
})

describe('texto da trava de publicação', () => {
  it('diz o que cada botão faz, com os nomes dos botões', () => {
    expect(
      textoDaTrava('travada', 'Sem as rotas. Retomar publica mesmo assim; Encerrar não publica.'),
    ).toBe(
      'Sem as rotas.\n\nPublicar mesmo assim: coloca no ar agora, com o aviso acima ainda valendo. Encerrar sem publicar: a demanda é encerrada e nada vai ao ar.',
    )
  })
})

describe('trava para conferir as telas', () => {
  it('sem respostas rápidas e com o caminho na pergunta', () => {
    expect(textoDaTrava('travada', MOTIVO_CONFERIR_TELAS)).toMatch(/Conferi as telas, pode seguir/)
    expect(
      respostasDoItem({
        tipo: 'trava',
        ref: { tipo: 'demanda', demandaId: 'd', espera: 'travada', conferirTelas: true } as never,
      }),
    ).toEqual([])
  })
})

describe('planejamento na pilha', () => {
  const DESDE = new Date('2026-11-21T13:00:00Z')
  const opcoes = [
    { rotulo: 'Só e-mail', consequencia: 'Sai mais rápido.', recomendada: true },
    { rotulo: 'E-mail e SMS', consequencia: 'Custa mais.', recomendada: false },
  ]
  const naPergunta: PlanejamentoEsperandoODono = {
    demandaId: 'd1',
    titulo: 'Avisos do cadastro',
    projeto: 'Projeto Alfa',
    repositorio: 'kustertech-exemplo/alfa',
    espera: {
      momento: 'pergunta',
      texto: 'Por onde avisamos?',
      contexto: 'O cadastro não avisa ninguém.',
      opcoes,
      desde: DESDE,
    },
  }
  const naAprovacao: PlanejamentoEsperandoODono = {
    ...naPergunta,
    demandaId: 'd2',
    espera: {
      momento: 'aprovar',
      numero: 3,
      objetivo: 'Avisar por e-mail.',
      mudanca: null,
      porQue: ['A demanda tem tela.', 'O crítico não aprovou o plano: pediu ajustes.'],
      desde: DESDE,
    },
  }
  const chave = chaveDoPlanejamento('d1', 'pergunta', DESDE)

  it('entra logo depois da decisão da Fábrica, sem respostas rápidas', () => {
    expect(ORDEM_DOS_ITENS.indexOf('planejamento')).toBe(
      ORDEM_DOS_ITENS.indexOf('decisao_da_fabrica') + 1,
    )
    const { itens } = pilha({
      demandas: [demanda({ id: 'z', espera: 'aprovar_desenho' })],
      decisoes: [decisao()],
      planejamentos: [naPergunta],
    })
    expect(itens.map((i) => i.tipo)).toEqual(['decisao_da_fabrica', 'planejamento', 'desenho'])
    expect(RESPOSTAS_DO_FLOW.planejamento).toEqual([])
    expect(respostasDoItem(itens[1]!)).toEqual([])
  })

  it('a chave leva a demanda, o momento e o instante, e é válida', () => {
    expect(chave).toBe(`planejamento:d1:pergunta:${DESDE.getTime()}`)
    expect(chaveValida(chave)).toBe(true)
    expect(chaveValida(chaveDoPlanejamento('d2', 'aprovar', DESDE))).toBe(true)
    expect(chaveValida('planejamento:d1:outro:5')).toBe(false)
    expect(chaveValida('planejamento:d1:pergunta')).toBe(false)
    expect(chaveValida('planejamento:d 1:pergunta:5')).toBe(false)
  })

  it('na pergunta, o item traz a pergunta, o contexto, as opções e o link da conversa', () => {
    const { itens } = pilha({ planejamentos: [naPergunta] })
    expect(itens).toEqual([
      {
        chave,
        tipo: 'planejamento',
        titulo: 'Avisos do cadastro',
        pergunta: 'Por onde avisamos?',
        projeto: 'Projeto Alfa',
        repositorio: 'kustertech-exemplo/alfa',
        linha: 'Planejamento · há 2 h',
        desde: DESDE,
        fatos: [],
        relato: null,
        planejamento: { contexto: 'O cadastro não avisa ninguém.', opcoes },
        ref: {
          tipo: 'planejamento',
          demandaId: 'd1',
          momento: 'pergunta',
          href: '/fabrica/planejar/d1',
        },
      },
    ])
  })

  it('na aprovação, pergunta pela versão e mostra o objetivo e por que voltou para o dono', () => {
    const { itens } = pilha({ planejamentos: [naAprovacao] })
    expect(itens[0]).toMatchObject({
      pergunta: 'Aprovo a versão 3 do plano?',
      planejamento: {
        contexto:
          'Avisar por e-mail.\n\nPor que voltou para você:\n- A demanda tem tela.\n- O crítico não aprovou o plano: pediu ajustes.',
        opcoes: [],
      },
      ref: { momento: 'aprovar', href: '/fabrica/planejar/d2' },
    })
    expect(PERGUNTAS.planejamento).not.toBe('')
  })

  it('na aprovação sem motivos, o contexto é só o objetivo', () => {
    const semMotivos: PlanejamentoEsperandoODono = {
      ...naAprovacao,
      espera: {
        momento: 'aprovar',
        numero: 3,
        objetivo: 'Avisar por e-mail.',
        mudanca: null,
        porQue: [],
        desde: DESDE,
      },
    }
    const { itens } = pilha({ planejamentos: [semMotivos] })
    expect(itens[0]).toMatchObject({ planejamento: { contexto: 'Avisar por e-mail.' } })
  })

  it('no aviso (planejamento que não fechou), pergunta o aviso e mostra os problemas', () => {
    const noAviso: PlanejamentoEsperandoODono = {
      ...naAprovacao,
      espera: {
        momento: 'aviso',
        texto: 'Não consegui fechar um plano válido em três tentativas.',
        contexto: 'Etapa 1: verificação longa demais.',
        desde: DESDE,
      },
    }
    const { itens } = pilha({ planejamentos: [noAviso] })
    expect(itens[0]).toMatchObject({
      chave: `planejamento:d2:aviso:${DESDE.getTime()}`,
      pergunta: 'Não consegui fechar um plano válido em três tentativas.',
      planejamento: { contexto: 'Etapa 1: verificação longa demais.', opcoes: [] },
      ref: { momento: 'aviso', href: '/fabrica/planejar/d2' },
    })
    expect(chaveValida(itens[0]!.chave)).toBe(true)
  })

  it('mudança no meio do caminho: pergunta pela mudança e mostra onde ela entra', () => {
    const mudou: PlanejamentoEsperandoODono = {
      ...naAprovacao,
      espera: { ...naAprovacao.espera, mudanca: 'Entra na etapa 3 e cria a etapa 5.' } as never,
    }
    const { itens } = pilha({ planejamentos: [mudou] })
    expect(itens[0]).toMatchObject({
      pergunta: 'Mudança no plano: aprovo a versão 3?',
      planejamento: {
        contexto: 'Entra na etapa 3 e cria a etapa 5.',
        rotulo: 'ONDE ENTRA A MUDANÇA',
      },
    })
  })

  it.each([
    ['visível', {}, 'itens'],
    ['adiado', { adiadaAte: new Date('2026-11-22T09:00:00Z') }, null],
    ['guardado', { guardadaEm: AGORA }, 'guardados'],
  ] as const)('com o item da demanda %s, o planejamento fica oculto', (_, extra, onde) => {
    const d = demanda()
    const r = pilha({
      demandas: [d],
      planejamentos: [naPergunta],
      marcas: [marca(chaveDaDemanda(d.id, d.espera, d.esperaDesde), extra)],
    })
    expect(r.ocultos.map((i) => i.chave)).toEqual([chave])
    expect([...r.itens, ...r.guardados].map((i) => i.tipo)).not.toContain('planejamento')
    if (onde) expect(r[onde].map((i) => i.tipo)).toEqual(['pedido'])
  })

  it('o planejamento guardado com o item da demanda não entra nos guardados', () => {
    const r = pilha({
      demandas: [demanda()],
      planejamentos: [naPergunta],
      marcas: [marca(chave, { guardadaEm: AGORA })],
    })
    expect(r.guardados).toEqual([])
    expect(r.ocultos.map((i) => i.chave)).toEqual([chave])
  })

  it('sem item da demanda (encerrado, outra demanda ou espera sem item), não oculta', () => {
    const d = demanda()
    for (const e of [
      {
        demandas: [d],
        marcas: [marca(chaveDaDemanda(d.id, d.espera, d.esperaDesde), { encerrada: true })],
      },
      { demandas: [demanda({ id: 'outra' })] },
      { demandas: [demanda({ espera: 'planejar_comigo' })] },
    ]) {
      const r = pilha({ ...e, planejamentos: [naPergunta] })
      expect(r.itens.map((i) => i.chave)).toContain(chave)
      expect(r.ocultos).toEqual([])
    }
  })
})

describe('reuniões na pilha (K2)', () => {
  const fonte = {
    id: 'f1',
    titulo: 'Alinhamento do portal',
    data: new Date('2026-11-18T15:00:00Z'),
    duracaoSeg: 3120,
    projeto: 'Portal de pedidos',
  }
  const proposta = (itemId: string) => ({
    itemId,
    tipo: 'decisao',
    situacao: 'proposta',
    titulo: `Proposta ${itemId}`,
    resumo: 'R',
    trecho: null,
  })
  it('uma reunião vira um item com as propostas; sem propostas, nada', () => {
    const { itens } = pilha({
      reunioes: [
        { fonte, propostas: [proposta('a'), proposta('b')], foramAoDecidir: 0 },
        { fonte: { ...fonte, id: 'f2' }, propostas: [], foramAoDecidir: 0 },
      ],
    })
    expect(itens).toHaveLength(1)
    expect(itens[0]).toMatchObject({
      chave: 'reuniao:f1',
      tipo: 'reuniao',
      titulo: 'Reunião de 18/11',
      projeto: 'Portal de pedidos',
      pergunta: 'Isto foi decidido na reunião?',
    })
    expect(itens[0]!.linha).toMatch(/^Alinhamento do portal · 2 propostas/)
  })
  it('o conflito vem antes das demandas comuns e a reunião depois dos pedidos', () => {
    const lado = { ...proposta('x'), fonte }
    const { itens } = pilha({
      demandas: [demanda({ id: 'p' })],
      reunioes: [{ fonte, propostas: [proposta('a')], foramAoDecidir: 0 }],
      conflitos: [
        {
          relacaoId: 'r1',
          desde: new Date('2026-11-25T12:00:00Z'),
          nova: lado,
          existente: { ...lado, itemId: 'y' },
        },
      ],
    })
    expect(itens.map((i) => i.tipo)).toEqual(['conflito', 'pedido', 'reuniao'])
    expect(itens[0]).toMatchObject({
      chave: 'conflito:r1',
      pergunta: 'Qual das duas vale daqui para frente?',
    })
  })
})

describe('item da triagem (F4)', () => {
  const agora = new Date('2026-11-21T13:00:00Z')
  const pilhaDe = (d: DemandaEsperando) =>
    montarPilha({ demandas: [d], decisoes: [], marcas: [], agora, nomeDoProjeto: () => null })

  it('antes da análise o pedido não aparece', () => {
    expect(
      pilhaDe(demanda({ espera: 'triagem', origem: 'usuario', analiseDoPedido: null })).itens,
    ).toEqual([])
  })

  it('com a análise: a pergunta, o pedido, a análise e os botões com a recomendada primeiro', () => {
    const [item] = pilhaDe(
      demanda({
        espera: 'triagem',
        origem: 'usuario',
        tipo: null,
        triagem: null,
        descricao: 'Quero exportar a lista.',
        analiseDoPedido: {
          classe: 'pedido',
          analise: 'Pede exportar em CSV.',
          recomendacao: 'ajustar',
          textoAjustado: 'Exportar a lista em CSV.',
        },
      }),
    ).itens
    expect(item).toMatchObject({
      tipo: 'triagem',
      pergunta: 'Um usuário pediu isto. Seguimos?',
      pedido: 'Quero exportar a lista.',
      analiseDoPedido: {
        analise: 'Pede exportar em CSV.',
        textoAjustado: 'Exportar a lista em CSV.',
      },
    })
    expect(item!.chave).toBe(chaveDaDemanda('d1', 'triagem', new Date('2026-11-21T12:00:00Z')))
    expect(respostasDoItem(item!).map((r) => r.rotulo)).toEqual([
      'Ajustar e aceitar',
      'Aceitar',
      'Recusar',
    ])
  })

  it('a análise que falhou: o item vem sem recomendação', () => {
    const [item] = pilhaDe(
      demanda({ espera: 'triagem', origem: 'usuario', analiseDoPedido: { falhou: true } }),
    ).itens
    expect(item!.analiseDoPedido).toMatchObject({ falhou: true, recomendacao: null })
    expect(respostasDoItem(item!).map((r) => r.chave)).toEqual([
      'aceitar_pedido',
      'ajustar_pedido',
      'recusar_pedido',
    ])
  })
})

describe('etapa parada do roteiro (pacotes grandes, spec 3.5)', () => {
  const DESDE = new Date('2026-11-21T12:00:00Z')
  const parada: EtapaParadaNaPilha = {
    etapaId: 'et1',
    ideiaId: 'id1',
    chave: 'e2',
    titulo: 'Painel da recepção',
    ideia: 'Agenda online',
    projeto: 'Projeto Alfa',
    motivo: 'O crítico não aprovou o plano da etapa em três rodadas.',
    desde: DESDE,
  }
  const chave = chaveDaEtapaParada('et1', DESDE)

  it('a chave leva a etapa e o instante da parada, e é válida', () => {
    expect(chave).toBe(`etapa:et1:${DESDE.getTime()}`)
    expect(chaveValida(chave)).toBe(true)
    expect(chaveValida('etapa:et1')).toBe(false)
    expect(chaveValida('etapa:e t1:5')).toBe(false)
  })

  it('entra depois do planejamento, com o motivo, o link da ideia e nenhuma resposta rápida', () => {
    expect(ORDEM_DOS_ITENS.indexOf('etapa_parada')).toBe(
      ORDEM_DOS_ITENS.indexOf('planejamento') + 1,
    )
    const { itens } = pilha({ etapas: [parada] })
    expect(itens).toEqual([
      {
        chave,
        tipo: 'etapa_parada',
        titulo: 'Etapa e2: Painel da recepção',
        pergunta: PERGUNTAS.etapa_parada,
        projeto: 'Projeto Alfa',
        repositorio: 'Estúdio',
        linha: 'Estúdio · Agenda online · há 3 h',
        desde: DESDE,
        fatos: [],
        relato: null,
        planejamento: { contexto: parada.motivo, opcoes: [], rotulo: 'POR QUE PAROU' },
        ref: { tipo: 'etapa', etapaId: 'et1', href: '/estudio/id1' },
      },
    ])
    expect(respostasDoItem(itens[0]!)).toEqual([])
  })

  it('a marca de encerrada tira a etapa da pilha', () => {
    const { itens } = pilha({ etapas: [parada], marcas: [marca(chave, { encerrada: true })] })
    expect(itens).toEqual([])
  })
})

describe('explicarTrava', () => {
  it.each([
    ['escalar: CI vermelho', /não conseguiu resolver sozinha: CI vermelho\n\nPróximo passo: /],
    ['resultado incerto', /se a execução terminou.*\n\nPróximo passo: /],
    ['execução terminou sem PR', /sem abrir um PR.*\n\nPróximo passo: /],
    ['reconciliação falhou 5 vezes: conferir sessão, commits e PR', /5 vezes.*\n\nPróximo passo: /],
    ['erro de configuração: modelo inválido', /configuração.*: modelo inválido\n\nPróximo passo: /],
  ])('traduz %s, com ou sem o prefixo da etapa', (motivo, esperado) => {
    expect(explicarTrava(motivo)).toMatch(esperado)
    expect(explicarTrava(`A etapa "x" travou: ${motivo}`)).toBe(explicarTrava(motivo))
  })

  // textos que o worker e o verificador gravam (`fabrica/worker`, `fabrica/scripts/verificacao.py`)
  it.each([
    "There's an issue with the selected model (x). It may not exist or you may not have access to it.",
    "The 'x' model is not supported when using Codex with a ChatGPT account.",
    'invalid model selection (--model "x" --effort ""): model x is not recognized as a known model',
    'a .fabrica/config.json do commit está ilegível',
    'o projeto não tem `qa` em .fabrica/config.json neste commit',
    'config `qa` inválida: porta',
    'o repositório não tem `verificacao` em .fabrica/config.json',
    'verificacaoDoPr inválida em .fabrica/config.json (esperado: {"comando": "..."})',
    'checagemRapida.prazo inválido em .fabrica/config.json (de 60 a 1800 s)',
    'a conta fabrica-codex não está neste worker',
    'a conta fabrica-codex está sem login de assinatura',
    'orçamento da chave esgotado',
    'conta da chave de API sem orçamento',
    'verificador: config de contêiner inválida: env.X',
    'verificador: comando inválido',
    'modelo fora da lista do worker: modelo-x',
    'verificador: docker pull node:99: manifest unknown',
    'verificador: Error response from daemon: pull access denied for x',
    'verificador: repository does not exist or may require login',
    'sem endereço de QA para org/repo',
    'credenciais do QA: KeyError',
    'o usuário de QA não conseguiu entrar no site',
    'auditoria de segurança sem repositório no pacote',
    'o turno desenhar veio sem a tela',
    'a demanda está sem espaço para as capturas do teste (limite de 100 MB)',
  ])('traduz o erro de configuração real: %s', (motivo) => {
    const texto = explicarTrava(`A etapa "x" travou: ${motivo}`)
    expect(texto).toBe(
      `A Fábrica parou num erro de configuração: ${motivo}\n\nPróximo passo: ajuste a configuração e retome.`,
    )
  })

  it.each([
    'O revisor da Fábrica reprovou a correção: o teste não cobre comando inválido',
    'a revisão pediu correção: tratar o caso de orçamento da chave esgotado',
    'o teste falhou: unknown model no formulário',
    'o teste falhou: manifest unknown na tela',
    'a máquina falhou 10 vezes seguidas: verificador: sem espaço',
  ])('não confunde com configuração o texto no meio do motivo: %s', (motivo) => {
    expect(explicarTrava(motivo)).toBe(motivo)
  })

  it('guarda todas as linhas do detalhe', () => {
    expect(explicarTrava('escalar: CI vermelho\nlinha 2')).toContain('CI vermelho\nlinha 2')
  })

  it.each(['precisa do dono', 'A etapa "x" travou: precisa do dono', ''])(
    'devolve igual o motivo desconhecido: %j',
    (motivo) => {
      expect(explicarTrava(motivo)).toBe(motivo)
    },
  )

  it('textoDaTrava traduz só depois das checagens atuais', () => {
    const motivo = 'A etapa "x" travou: execução terminou sem PR'
    expect(textoDaTrava('travada', motivo)).toBe(explicarTrava(motivo))
    expect(textoDaTrava('teste_falhou', motivo).startsWith(`${motivo}\n\n`)).toBe(true)
    expect(
      textoDaTrava('travada', 'escalar: x. Retomar publica mesmo assim; Encerrar não publica.'),
    ).toMatch(/^escalar: x\.\n\nPublicar mesmo assim/)
  })

  it('regressão: as regras que leem o motivo gravado não mudam', () => {
    const publicacao = 'Sem as rotas. Retomar publica mesmo assim; Encerrar não publica.'
    const correcao = 'O revisor da Fábrica reprovou a correção: faltou teste'
    expect(travaDeCorrecao(correcao)).toBe(true)
    expect(travaDeCorrecao('escalar: x')).toBe(false)
    expect(ehTravaDePublicacao(publicacao)).toBe(true)
    expect(ehTravaDePublicacao('escalar: x')).toBe(false)
    expect(explicarTrava(correcao)).toBe(correcao)
    expect(explicarTrava(publicacao)).toBe(publicacao)
    expect(explicarTrava(MOTIVO_CONFERIR_TELAS)).toBe(MOTIVO_CONFERIR_TELAS)
    expect(textoDaTrava('travada', MOTIVO_CONFERIR_TELAS)).toMatch(/Conferi as telas, pode seguir/)
  })
})

describe('classeDoItem (D93: só o que é do dono chega ao dono)', () => {
  const base = {
    chave: 'k',
    titulo: 't',
    pergunta: 'p',
    projeto: null,
    repositorio: 'r',
    linha: 'l',
    desde: null,
    fatos: [],
    relato: null,
  }
  const demanda = (extra: Record<string, unknown> = {}) =>
    ({
      tipo: 'demanda',
      demandaId: 'd1',
      espera: 'travada',
      nivel: 'normal',
      tipoDeDemanda: null,
      versaoDoDesenho: 0,
      etapaAtual: 'x',
      rotuloDaEtapa: 'x',
      prDaTrava: null,
      desfecho: null,
      ...extra,
    }) as unknown as ItemDaPilha['ref']
  const item = (tipo: ItemDaPilha['tipo'], ref: ItemDaPilha['ref']): ItemDaPilha => ({
    ...base,
    tipo,
    ref,
  })
  const plan = (momento: string) =>
    ({
      tipo: 'planejamento',
      demandaId: 'd1',
      momento,
      href: '/h',
    }) as unknown as ItemDaPilha['ref']
  const etapa = (motivo?: string) =>
    ({
      tipo: 'etapa',
      etapaId: 'e',
      href: '/h',
      ...(motivo ? { motivo } : {}),
    }) as ItemDaPilha['ref']
  const pub = { tipo: 'publicacao', repositorioId: 'r', avisoId: 'parado-r', tom: 'erro' } as const

  const casos: [string, ItemDaPilha, ClasseDoItem][] = [
    ['trava de conferir telas', item('trava', demanda({ conferirTelas: true })), 'conferir_tela'],
    ['trava de código', item('trava', demanda({ categoriaDaTrava: 'codigo' })), 'tecnico'],
    [
      'trava de código com PR da trava',
      item('trava', demanda({ categoriaDaTrava: 'codigo', prDaTrava: 12 })),
      'negocio',
    ],
    [
      'desfecho vale mais que a categoria',
      item('trava', demanda({ categoriaDaTrava: 'codigo', desfecho: 'duplicada' })),
      'negocio',
    ],
    ['trava sem detalhe', item('trava', demanda()), 'tecnico'],
    ['trava de decisão', item('trava', demanda({ categoriaDaTrava: 'decisao' })), 'negocio'],
    [
      'trava parte que não sai',
      item('trava', demanda({ categoriaDaTrava: 'parte_que_nao_sai' })),
      'negocio',
    ],
    ['trava da demanda inteira', { ...item('trava', demanda()), trava: {} as never }, 'negocio'],
    ['trava com desfecho', item('trava', demanda({ desfecho: 'duplicada' })), 'negocio'],
    ['ressalva de publicação', item('trava', demanda({ travaDePublicacao: true })), 'negocio'],
    ['publicação parado', item('publicacao', pub), 'tecnico'],
    [
      'publicação pr-do-conserto',
      item('publicacao', { ...pub, avisoId: 'pr-do-conserto-r' }),
      'tecnico',
    ],
    ['planejamento aprovar', item('planejamento', plan('aprovar')), 'aprovar_plano'],
    ['planejamento pergunta', item('planejamento', plan('pergunta')), 'negocio'],
    ['planejamento aviso', item('planejamento', plan('aviso')), 'tecnico'],
    ['etapa tela_nova', item('etapa_parada', etapa('tela_nova')), 'conferir_tela'],
    ['etapa falhas_seguidas', item('etapa_parada', etapa('falhas_seguidas')), 'tecnico'],
    ['etapa crítico esgotado', item('etapa_parada', etapa('critico_esgotado')), 'aprovar_plano'],
    ['etapa divisões esgotadas', item('etapa_parada', etapa('divisoes_esgotadas')), 'negocio'],
    ['etapa base não foi ao ar', item('etapa_parada', etapa('base_nao_foi_ao_ar')), 'negocio'],
    ['etapa pendência', item('etapa_parada', etapa('pendencia_bloqueante')), 'negocio'],
    ['etapa sem motivo', item('etapa_parada', etapa()), 'tecnico'],
    ['desenho', item('desenho', demanda({ espera: 'aprovar_desenho' })), 'conferir_tela'],
    ['pedido', item('pedido', demanda({ espera: 'decidir_destino' })), 'negocio'],
    ['triagem', item('triagem', demanda({ espera: 'triagem' })), 'negocio'],
    ['nao_classificada', item('nao_classificada', demanda()), 'negocio'],
    ['concluir_etapa', item('concluir_etapa', demanda({ espera: 'concluir_etapa' })), 'tecnico'],
    ['reuniao', item('reuniao', { tipo: 'reuniao' } as ItemDaPilha['ref']), 'negocio'],
    ['conflito', item('conflito', { tipo: 'conflito' } as ItemDaPilha['ref']), 'negocio'],
    ['fim_de_fase', item('fim_de_fase', { tipo: 'issue' } as ItemDaPilha['ref']), 'aprovar_plano'],
    [
      'decisao_da_fabrica',
      item('decisao_da_fabrica', { tipo: 'issue' } as ItemDaPilha['ref']),
      'negocio',
    ],
  ]
  it.each(casos)('%s', (_nome, i, classe) => {
    expect(classeDoItem(i)).toBe(classe)
  })

  it('separarPilha manda só o técnico para o plantão, na mesma ordem', () => {
    const a = item('pedido', demanda())
    const b = item('concluir_etapa', demanda())
    const c = item('desenho', demanda())
    expect(separarPilha([a, b, c])).toEqual({ doDono: [a, c], doPlantao: [b] })
  })
})

describe('montarPilha: a trava técnica não esconde o planejamento do dono (D93)', () => {
  const DESDE = new Date('2026-11-21T13:00:00Z')
  const planejamento: PlanejamentoEsperandoODono = {
    demandaId: 'd1',
    titulo: 'Avisos do cadastro',
    projeto: 'Projeto Alfa',
    repositorio: 'kustertech-exemplo/alfa',
    espera: {
      momento: 'pergunta',
      texto: 'Por onde avisamos?',
      contexto: 'ctx',
      opcoes: [],
      desde: DESDE,
    },
  }
  const travaTecnica = demanda({
    id: 'd1',
    espera: 'travada',
    esperaMotivo: 'o agente falhou',
    detalheDaTrava: {
      etapa: 'e1',
      tipoDaEtapa: 'implementacao',
      categoria: 'codigo',
      motivo: 'erro',
      tentativas: [],
      prUrl: null,
      falhasTecnicas: 1,
      correcoes: 0,
    } as never,
  })

  it('o item do planejamento fica visível e a trava é a única técnica, sem duplicar', () => {
    const { itens, ocultos } = pilha({ demandas: [travaTecnica], planejamentos: [planejamento] })
    expect(ocultos).toEqual([])
    expect(itens.filter((i) => i.tipo === 'planejamento')).toHaveLength(1)
    const { doDono, doPlantao } = separarPilha(itens)
    expect(doDono.map((i) => i.tipo)).toEqual(['planejamento'])
    expect(doPlantao.map((i) => i.tipo)).toEqual(['trava'])
  })

  it('a trava do dono (decisão) continua escondendo o planejamento da mesma demanda', () => {
    const decisao = {
      ...travaTecnica,
      detalheDaTrava: { ...travaTecnica.detalheDaTrava!, categoria: 'decisao' as const },
    }
    const { itens, ocultos } = pilha({ demandas: [decisao], planejamentos: [planejamento] })
    expect(itens.map((i) => i.tipo)).toEqual(['trava'])
    expect(ocultos.map((i) => i.tipo)).toEqual(['planejamento'])
  })
})

describe('em andamento: o conserto da publicação e a verificação atrasada não são do dono nem do plantão (D93)', () => {
  const pub = (avisoId: string): ItemDaPilha => ({
    chave: `publicacao:${avisoId}:1`,
    tipo: 'publicacao',
    titulo: avisoId,
    pergunta: 'p',
    projeto: null,
    repositorio: 'r',
    linha: 'l',
    desde: null,
    fatos: [],
    relato: null,
    ref: { tipo: 'publicacao', repositorioId: 'r', avisoId, tom: 'atencao' },
  })

  it.each([
    ['falhou-r', true],
    ['verificacao-r', true],
    ['dispensado-r', false],
    ['pr-do-conserto-r', false],
    ['parado-r', false],
    ['historico-r', false],
  ])('%s em andamento: %s', (avisoId, esperado) => {
    expect(emAndamento(pub(avisoId))).toBe(esperado)
  })

  it('separarPilha deixa o que está em andamento fora das duas listas, pelo id e não pelo tom', () => {
    const itens = ['falhou-r', 'verificacao-r', 'dispensado-r', 'pr-do-conserto-r', 'parado-r'].map(
      pub,
    )
    const { doDono, doPlantao } = separarPilha(itens)
    expect(doDono).toEqual([])
    expect(doPlantao.map((i) => i.ref.tipo === 'publicacao' && i.ref.avisoId)).toEqual([
      'dispensado-r',
      'pr-do-conserto-r',
      'parado-r',
    ])
  })
})

describe('travas da manutenção no plantão (D93)', () => {
  const trava = (id: string, categoria: string, tipoDaEtapa = 'implementacao') =>
    demanda({
      id,
      titulo: `Trava ${categoria}`,
      espera: 'travada',
      esperaMotivo: 'a máquina não tem o docker',
      detalheDaTrava: {
        etapa: 'e1',
        tipoDaEtapa,
        categoria,
        motivo: 'sem docker',
        tentativas: [],
        prUrl: null,
        falhasTecnicas: 1,
        correcoes: 0,
      } as never,
    })

  it('ambiente e configuração vão ao plantão; orçamento e trava comum não', () => {
    const demandas = [
      trava('d-amb', 'ambiente'),
      trava('d-conf', 'configuracao'),
      trava('d-orc', 'orcamento'),
      trava('d-cod', 'codigo'),
      trava('d-teste', 'ambiente', 'teste'),
    ]
    const itens = travasDaManutencaoNoPlantao(demandas, AGORA)
    expect(itens.map((i) => i.ref.tipo === 'demanda' && i.ref.demandaId)).toEqual([
      'd-amb',
      'd-conf',
    ])
    expect(itens.map(classeDoItem)).toEqual(['tecnico', 'tecnico'])
    expect(itens.map(hrefDoItem)).toEqual(['/demandas/d-amb', '/demandas/d-conf'])
  })

  it('continuam fora da pilha do Decidir', () => {
    const { itens } = pilha({ demandas: [trava('d-amb', 'ambiente')] })
    expect(itens).toEqual([])
  })
})

describe('hrefDoItem: o que não tem página própria abre o item no Decidir', () => {
  const base = {
    titulo: 't',
    pergunta: 'p',
    projeto: null,
    repositorio: 'r',
    linha: 'l',
    desde: null,
    fatos: [],
    relato: null,
  }
  it.each([
    [
      'issue',
      {
        ...base,
        chave: 'issue:https://github.com/x/y/issues/7',
        tipo: 'decisao_da_fabrica',
        ref: { tipo: 'issue' },
      },
    ],
    ['reunião', { ...base, chave: 'reuniao:f1', tipo: 'reuniao', ref: { tipo: 'reuniao' } }],
    ['conflito', { ...base, chave: 'conflito:c1', tipo: 'conflito', ref: { tipo: 'conflito' } }],
  ])('%s', (_nome, i) => {
    const item = i as unknown as ItemDaPilha
    expect(hrefDoItem(item)).toBe(`/decidir?item=${encodeURIComponent(item.chave)}`)
  })
})

describe('chaveDoAvisoDoItem: a chave do aviso não muda quando a data é estimada', () => {
  const avisoPub = (desde: Date, desdeEstimado?: boolean): AvisoDaPublicacaoNaPilha => ({
    id: 'parado-r1',
    repositorioId: 'r1',
    titulo: 'CAIS parou',
    contexto: 'c',
    href: '#r1',
    externo: false,
    tom: 'erro',
    desde,
    ...(desdeEstimado ? { desdeEstimado } : {}),
    projeto: 'CAIS',
    repositorio: 'kustertech-exemplo/cais',
  })
  const depois = new Date(AGORA.getTime() + 30_000)

  it('com a data conhecida, a chave do aviso é a do item', () => {
    const [item] = pilha({ publicacoes: [avisoPub(AGORA)] }).itens
    expect(chaveDoAvisoDoItem(item!)).toBe(`item:${item!.chave}`)
  })

  it('publicação com a data estimada (agora a cada ciclo): a mesma chave nos dois ciclos', () => {
    const [a] = pilha({ publicacoes: [avisoPub(AGORA, true)] }).itens
    const [b] = montarPilha({
      demandas: [],
      decisoes: [],
      marcas: [],
      agora: depois,
      nomeDoProjeto,
      publicacoes: [avisoPub(depois, true)],
    }).itens
    expect(a!.chave).not.toBe(b!.chave)
    expect(chaveDoAvisoDoItem(a!)).toBe('item:publicacao:parado-r1')
    expect(chaveDoAvisoDoItem(b!)).toBe(chaveDoAvisoDoItem(a!))
  })

  it('demanda sem esperaDesde (data emprestada de atualizadaEm): a chave do aviso não leva a data', () => {
    const travada = (esperaDesde: Date) =>
      demanda({
        espera: 'travada',
        esperaMotivo: 'falhas_seguidas',
        esperaDesde,
        esperaDesdeEstimada: true,
      })
    const [a] = pilha({ demandas: [travada(AGORA)] }).itens
    const [b] = pilha({ demandas: [travada(depois)] }).itens
    expect(chaveDoAvisoDoItem(a!)).toBe('item:demanda:d1:travada')
    expect(chaveDoAvisoDoItem(b!)).toBe(chaveDoAvisoDoItem(a!))
  })
})
