import { describe, expect, test } from 'vitest'
import type { ItemDaPilha } from './model'
import {
  LIMITE_DE_MENSAGENS_DO_ATENDIMENTO,
  lerMotivoDoAtendimento,
  lerRespostaDoAtendente,
  motivoDoAtendimento,
  pacoteDoAtendimento,
} from './atendente-v2'

const ITEM: ItemDaPilha = {
  chave: 'demanda:d1:travada:1',
  tipo: 'trava',
  titulo: 'Pessoas: exportar a lista',
  pergunta: 'Posso tentar com o Opus?',
  projeto: 'CAIS v2',
  repositorio: 'exemplo/cais-v2',
  linha: '',
  desde: null,
  fatos: [{ rotulo: 'Tamanho', valor: 'pequeno' }],
  relato: null,
  pedido: 'Quero baixar a lista.',
  trava: {
    pergunta: 'Posso tentar com o Opus?',
    recomendacao: 'Recomendo o Opus.',
    acoes: [
      { chave: 'retomar_mais_forte', rotulo: 'Tentar com o Opus' },
      { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
    ],
    prUrl: 'https://github.com/exemplo/cais-v2/pull/4',
    fatos: { oQueE: 'Botão', oQueAconteceu: 'teste falhou', oQueJaTentei: ['Abri o PR'] },
    tecnico: 'x'.repeat(6000),
  },
  ref: {
    tipo: 'demanda',
    demandaId: 'd1',
    espera: 'travada',
    nivel: 'vai_sozinho',
    tipoDeDemanda: 'ajuste',
    versaoDoDesenho: 0,
    etapaAtual: 'desenvolvida',
    rotuloDaEtapa: 'Desenvolvida',
    prDaTrava: null,
    desfecho: null,
  },
}

describe('pacoteDoAtendimento', () => {
  const mensagens = Array.from({ length: 40 }, (_, i) => ({
    autor: (i % 2 ? 'PAULO' : 'FLOW') as 'PAULO' | 'FLOW',
    texto: `m${i}`,
  }))
  test('leva a trava, o pedido, as ações e só as últimas mensagens', () => {
    const p = pacoteDoAtendimento(ITEM, mensagens)
    expect(p.item).toMatchObject({
      titulo: 'Pessoas: exportar a lista',
      pedido: 'Quero baixar a lista.',
    })
    expect(p.trava?.prUrl).toBe('https://github.com/exemplo/cais-v2/pull/4')
    expect(p.trava?.tecnico).toHaveLength(4000)
    expect(p.acoes).toEqual(ITEM.trava!.acoes)
    expect(p.mensagens).toHaveLength(LIMITE_DE_MENSAGENS_DO_ATENDIMENTO)
    expect(p.mensagens.at(-1)).toEqual({ autor: 'dono', texto: 'm39' })
  })
  test('sem cartão, as respostas do item', () => {
    const p = pacoteDoAtendimento({ ...ITEM, trava: undefined }, [])
    expect(p.trava).toBeNull()
    expect(p.acoes.map((a) => a.chave)).toEqual(['retomar', 'encerrar'])
  })
})

describe('lerRespostaDoAtendente', () => {
  const acoes = ITEM.trava!.acoes
  test('mensagem com a sugestão válida', () => {
    expect(
      lerRespostaDoAtendente({ mensagem: ' Não quebra nada. ', acaoSugerida: 'encerrar' }, acoes),
    ).toEqual({
      mensagem: 'Não quebra nada.',
      acao: { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
    })
  })
  test('sugestão fora das ações é descartada; a mensagem fica', () => {
    expect(
      lerRespostaDoAtendente({ mensagem: 'ok', acaoSugerida: 'aprovar_e_mergear' }, acoes),
    ).toEqual({
      mensagem: 'ok',
      acao: null,
    })
  })
  test.each([
    {},
    { mensagem: '' },
    { mensagem: 'x'.repeat(4001) },
    { mensagem: 'a\u0007b' },
    { mensagem: 1 },
    null,
    'texto',
  ])('formato inválido: %j', (saida) => {
    expect(lerRespostaDoAtendente(saida, acoes)).toBeNull()
  })
})

describe('motivo do atendimento', () => {
  test('ida e volta; torto é null', () => {
    const c = '11111111-1111-4111-8111-111111111111'
    const m = '22222222-2222-4222-8222-222222222222'
    expect(lerMotivoDoAtendimento(motivoDoAtendimento(c, m))).toEqual({
      conversaId: c,
      responderA: m,
    })
    expect(lerMotivoDoAtendimento('commit:abc')).toBeNull()
    expect(lerMotivoDoAtendimento(null)).toBeNull()
  })
})
