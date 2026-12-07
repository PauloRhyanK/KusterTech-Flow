import { RESPOSTA_DA_RECUSA_DA_SESSAO } from '@/modules/fabrica-operacao/etapas'
import { describe, expect, it } from 'vitest'
import { ErroDeDominio } from '@/lib/erros'
import {
  ACOES_POR_TIPO,
  acoesDoItem,
  arquivosForaDoPermitido,
  avaliarMerge,
  casaGlob,
  protegidosDaConfig,
  cartaoDaRespostaRapida,
  comentarioSeguro,
  efeitoDoCartao,
  estadoDoCi,
  validarCartao,
  type Cartao,
  type ContextoDoItem,
} from './cartao'
import type { ItemDaPilha, TipoDeItem } from './model'

const HEAD = 'a41c9e2' + '0'.repeat(33)
const HEAD_NOVO = 'b52d0f3' + '1'.repeat(33)
const PR_URL = 'https://github.com/kustertech-exemplo/alfa/pull/412'

function itemDeDemanda(tipo: TipoDeItem, o: Partial<ItemDaPilha['ref']> = {}): ItemDaPilha {
  return {
    chave: 'demanda:d1:decidir_destino:1',
    tipo,
    titulo: 'Corrigir o cadastro',
    pergunta: '',
    projeto: 'Projeto Alfa',
    repositorio: 'kustertech-exemplo/alfa',
    linha: '',
    desde: null,
    fatos: [],
    relato: null,
    ref: {
      tipo: 'demanda',
      demandaId: 'd1',
      espera: 'decidir_destino',
      nivel: 'vai_sozinho',
      tipoDeDemanda: tipo === 'nao_classificada' ? null : 'defeito',
      versaoDoDesenho: 3,
      etapaAtual: 'homologacao',
      rotuloDaEtapa: 'Homologação',
      prDaTrava: null,
      desfecho: null,
      ...o,
    } as ItemDaPilha['ref'],
  }
}

function itemDeIssue(tipo: 'fim_de_fase' | 'decisao_da_fabrica'): ItemDaPilha {
  return {
    chave: 'issue:https://github.com/kustertech-exemplo/alfa/issues/41',
    tipo,
    titulo: 'Fim de fase: cadastro',
    pergunta: '',
    projeto: 'Projeto Alfa',
    repositorio: 'kustertech-exemplo/alfa',
    linha: '',
    desde: null,
    fatos: [],
    relato: null,
    ref: {
      tipo: 'issue',
      url: 'https://github.com/kustertech-exemplo/alfa/issues/41',
      repositorio: 'kustertech-exemplo/alfa',
      numero: 41,
      planoId: 'p1',
      feature: 'cadastro',
    },
  }
}

const SEM_PR: ContextoDoItem = { pr: null }
const COM_PR: ContextoDoItem = {
  pr: { url: PR_URL, numero: 412, head: HEAD, fora: ['src/a.ts'], ci: 'verde' },
}

const FORMATO = 'O cartão não tem o formato esperado.'
const NAO_VALE = 'Esta ação não vale para este item.'
const LIMITE = 'O texto passou do limite.'

describe('ACOES_POR_TIPO', () => {
  it('fecha as ações por tipo de item', () => {
    expect(ACOES_POR_TIPO).toEqual({
      pedido: ['destino', 'guardar', 'recusar'],
      nao_classificada: ['destino', 'guardar', 'recusar'],
      triagem: ['aceitar_pedido', 'ajustar_pedido', 'recusar_pedido'],
      desenho: ['aprovar_desenho', 'ajustar_desenho'],
      decisao_da_fabrica: ['responder'],
      fim_de_fase: ['aprovar_e_mergear', 'pedir_mudanca'],
      trava: [
        'retomar',
        'retomar_mais_forte',
        'entregar_parcial',
        'encerrar',
        'aprovar_e_mergear',
        'dividir',
        'descartar',
        'explicar',
      ],
      concluir_etapa: ['concluir'],
      // O aviso da publicação não fecha por cartão: resolve-se na tela Publicação.
      publicacao: [],
      planejamento: [],
      // A etapa parada do Estúdio retoma no próprio cartão.
      etapa_parada: [],
      // Reunião e conflito (K2) respondem-se no próprio cartão, sem conversa.
      reuniao: [],
      conflito: [],
    })
  })
})

describe('acoesDoItem', () => {
  it('sem PR lido, o merge sai da lista (a trava e o fim de fase)', () => {
    expect(acoesDoItem('trava', SEM_PR)).toEqual(['retomar', 'encerrar'])
    expect(acoesDoItem('fim_de_fase', SEM_PR)).toEqual(['pedir_mudanca'])
    expect(acoesDoItem('trava', COM_PR)).toEqual(['retomar', 'encerrar', 'aprovar_e_mergear'])
    expect(acoesDoItem('pedido', SEM_PR)).toEqual(['destino', 'guardar', 'recusar'])
  })

  it('"entregar o que funciona" só no teste que falhou', () => {
    expect(acoesDoItem('trava', SEM_PR, 'teste_falhou')).toEqual([
      'retomar',
      'entregar_parcial',
      'encerrar',
    ])
    expect(acoesDoItem('trava', SEM_PR, 'travada')).toEqual(['retomar', 'encerrar'])
  })
})

describe('trava com desfecho (duplicada ou já resolvida)', () => {
  const OUTRA = '7b7ba4b8-1111-4222-8333-444444444444'
  const desfecho = { resultado: 'duplicada', de: OUTRA } as const
  const item = () => itemDeDemanda('trava', { espera: 'travada', desfecho })

  it('só encerrar vale, mesmo com o PR lido', () => {
    expect(acoesDoItem('trava', COM_PR, 'travada', desfecho)).toEqual(['encerrar'])
    expect(acoesDoItem('trava', SEM_PR, 'travada', null)).toEqual(['retomar', 'encerrar'])
    for (const acao of ['retomar', 'aprovar_e_mergear', 'entregar_parcial']) {
      expect(validarCartao(item(), COM_PR, { acao })).toEqual({ ok: false, motivo: NAO_VALE })
    }
    expect(() => efeitoDoCartao(item(), { acao: 'retomar', resposta: null })).toThrow(NAO_VALE)
  })

  it('o cartão de encerrar leva o desfecho; o efeito é o encerramento de sempre', () => {
    const cartao: Cartao = { acao: 'encerrar', desfecho }
    expect(validarCartao(item(), SEM_PR, { acao: 'encerrar' })).toEqual({ ok: true, cartao })
    expect(cartaoDaRespostaRapida(item(), SEM_PR, 'encerrar')).toEqual({ cartao })
    expect(efeitoDoCartao(item(), cartao)).toEqual({ tipo: 'encerrar_demanda', demandaId: 'd1' })
    expect(() => cartaoDaRespostaRapida(item(), SEM_PR, 'retomar')).toThrow(ErroDeDominio)
  })
})

describe('entregar o que funciona (teste que falhou)', () => {
  const testeFalhou = () => itemDeDemanda('trava', { espera: 'teste_falhou' })
  const trava = () => itemDeDemanda('trava', { espera: 'travada' })

  it('o cartão vale no teste que falhou e não aceita campo nenhum', () => {
    expect(validarCartao(testeFalhou(), SEM_PR, { acao: 'entregar_parcial' })).toEqual({
      ok: true,
      cartao: { acao: 'entregar_parcial' },
    })
    expect(
      validarCartao(testeFalhou(), SEM_PR, { acao: 'entregar_parcial', titulo: 'outro' }),
    ).toEqual({ ok: false, motivo: FORMATO })
  })

  it('na trava comum, e nos outros tipos, não vale', () => {
    expect(validarCartao(trava(), SEM_PR, { acao: 'entregar_parcial' })).toEqual({
      ok: false,
      motivo: NAO_VALE,
    })
    expect(validarCartao(itemDeDemanda('pedido'), SEM_PR, { acao: 'entregar_parcial' })).toEqual({
      ok: false,
      motivo: NAO_VALE,
    })
    expect(() => cartaoDaRespostaRapida(trava(), SEM_PR, 'entregar_parcial')).toThrow(
      'Resposta rápida inválida.',
    )
    expect(() => efeitoDoCartao(trava(), { acao: 'entregar_parcial' })).toThrow(NAO_VALE)
  })

  it('a resposta rápida monta o cartão, e o efeito é a entrega parcial da demanda', () => {
    expect(cartaoDaRespostaRapida(testeFalhou(), SEM_PR, 'entregar_parcial')).toEqual({
      cartao: { acao: 'entregar_parcial' },
    })
    expect(efeitoDoCartao(testeFalhou(), { acao: 'entregar_parcial' })).toEqual({
      tipo: 'entregar_parcial',
      demandaId: 'd1',
    })
  })
})

describe('trava com o PR da correção', () => {
  const trava = () => itemDeDemanda('trava', { espera: 'travada' })

  it('o merge vira cartão com o PR lido; sem PR, não vale', () => {
    expect(validarCartao(trava(), COM_PR, { acao: 'aprovar_e_mergear' })).toEqual({
      ok: true,
      cartao: {
        acao: 'aprovar_e_mergear',
        pr: PR_URL,
        numero: 412,
        head: HEAD,
        protegidos: ['src/a.ts'],
      },
    })
    expect(validarCartao(trava(), SEM_PR, { acao: 'aprovar_e_mergear' })).toEqual({
      ok: false,
      motivo: 'O PR não pôde ser lido; abra no GitHub.',
    })
  })

  it('o merge de outra espera da demanda não vale', () => {
    expect(validarCartao(itemDeDemanda('desenho'), COM_PR, { acao: 'aprovar_e_mergear' }).ok).toBe(
      false,
    )
  })

  it('o efeito mergeia o PR e retoma a demanda', () => {
    expect(
      efeitoDoCartao(trava(), {
        acao: 'aprovar_e_mergear',
        pr: PR_URL,
        numero: 412,
        head: HEAD,
        protegidos: [],
      }),
    ).toEqual({
      tipo: 'mergear_pr',
      repositorio: 'kustertech-exemplo/alfa',
      feature: null,
      demandaId: 'd1',
      numero: 412,
      head: HEAD,
      protegidos: [],
    })
  })

  it('no PR da demanda, fora do permitido é só a credencial (06/12/2026)', () => {
    expect(
      arquivosForaDoPermitido(
        [
          'front/a.ts',
          '.fabrica/config.json',
          '.claude/x.md',
          '.warren/y',
          '.env',
          'apps/web/.env.local',
          'front/a.ts',
          '.github/ci.yml',
          '.github/workflows/deploy.yml',
          '.github/actions/subir/action.yml',
        ],
        null,
      ),
    ).toEqual([
      '.env',
      'apps/web/.env.local',
      '.github/workflows/deploy.yml',
      '.github/actions/subir/action.yml',
    ])
  })

  it('avaliarMerge da demanda aceita CI ausente e cobra o protegido não dito', () => {
    const base = {
      repositorio: 'kustertech-exemplo/alfa',
      pr: {
        repositorio: 'kustertech-exemplo/alfa',
        estado: 'ABERTO' as const,
        head: HEAD,
        arquivos: ['front/a.ts'],
      },
      ci: 'ausente' as const,
      cartao: { head: HEAD, protegidos: [] as string[] },
      feature: null,
    }
    expect(avaliarMerge(base)).toEqual({ ok: true, jaMergeado: false })
    expect(
      avaliarMerge({ ...base, pr: { ...base.pr, arquivos: ['front/a.ts', '.env.local'] } }),
    ).toEqual({ ok: false, motivo: 'O PR mexe em .env.local e o cartão não disse.' })
    expect(
      avaliarMerge({ ...base, pr: { ...base.pr, arquivos: ['front/a.ts', '.claude/x.md'] } }),
    ).toEqual({ ok: true, jaMergeado: false })
  })
})

describe('validarCartao', () => {
  it('pedido + destino fila_de_agentes → ok, tipoDeDemanda do item, escopo e resposta null', () => {
    expect(
      validarCartao(itemDeDemanda('pedido'), SEM_PR, {
        acao: 'destino',
        destino: 'fila_de_agentes',
        nivel: 'aprovar_desenho',
      }),
    ).toEqual({
      ok: true,
      cartao: {
        acao: 'destino',
        destino: 'fila_de_agentes',
        nivel: 'aprovar_desenho',
        tipoDeDemanda: 'defeito',
        escopo: null,
        resposta: null,
      },
    })
  })

  it('pedido: tipo, escopo e resposta do agente entram aparados', () => {
    const r = validarCartao(itemDeDemanda('pedido'), SEM_PR, {
      acao: 'destino',
      destino: 'urgente',
      nivel: 'vai_sozinho',
      tipoDeDemanda: 'ajuste',
      escopo: '  só o formulário  ',
      resposta: '   ',
    })
    expect(r).toEqual({
      ok: true,
      cartao: {
        acao: 'destino',
        destino: 'urgente',
        nivel: 'vai_sozinho',
        tipoDeDemanda: 'ajuste',
        escopo: 'só o formulário',
        resposta: null,
      },
    })
  })

  it('Review Focus 2: campos que o Flow decide ou ação fora do tipo são recusados', () => {
    const desenho = itemDeDemanda('desenho')
    expect(validarCartao(desenho, SEM_PR, { acao: 'aprovar_desenho', versao: 9 })).toEqual({
      ok: false,
      motivo: FORMATO,
    })
    const fim = itemDeIssue('fim_de_fase')
    for (const extra of [{ head: HEAD_NOVO }, { pr: PR_URL }, { protegidos: ['src/b.ts'] }]) {
      expect(validarCartao(fim, COM_PR, { acao: 'aprovar_e_mergear', ...extra })).toEqual({
        ok: false,
        motivo: FORMATO,
      })
    }
    expect(
      validarCartao(itemDeDemanda('concluir_etapa'), SEM_PR, { acao: 'concluir', etapa: 'x' }),
    ).toEqual({ ok: false, motivo: FORMATO })
    expect(validarCartao(itemDeDemanda('pedido'), COM_PR, { acao: 'aprovar_e_mergear' })).toEqual({
      ok: false,
      motivo: NAO_VALE,
    })
    expect(validarCartao(itemDeDemanda('pedido'), SEM_PR, { acao: 'apagar_tudo' })).toEqual({
      ok: false,
      motivo: FORMATO,
    })
    expect(validarCartao(itemDeDemanda('pedido'), SEM_PR, 'destino')).toEqual({
      ok: false,
      motivo: FORMATO,
    })
    expect(
      validarCartao(itemDeDemanda('pedido'), SEM_PR, {
        acao: 'destino',
        destino: 'decisao_do_paulo',
        nivel: 'vai_sozinho',
      }),
    ).toEqual({ ok: false, motivo: FORMATO })
  })

  it('nao_classificada sem tipoDeDemanda → "Escolha o tipo da demanda."; com tipo → ok', () => {
    const item = itemDeDemanda('nao_classificada')
    const base = { acao: 'destino', destino: 'lote_da_noite', nivel: 'vai_sozinho' }
    expect(validarCartao(item, SEM_PR, base)).toEqual({
      ok: false,
      motivo: 'Escolha o tipo da demanda.',
    })
    const r = validarCartao(item, SEM_PR, { ...base, tipoDeDemanda: 'ideia' })
    expect(r.ok && r.cartao.acao === 'destino' && r.cartao.tipoDeDemanda).toBe('ideia')
  })

  it('preenche versao, etapa e o PR pelo item e pelo contexto', () => {
    expect(validarCartao(itemDeDemanda('desenho'), SEM_PR, { acao: 'aprovar_desenho' })).toEqual({
      ok: true,
      cartao: { acao: 'aprovar_desenho', versao: 3 },
    })
    expect(validarCartao(itemDeDemanda('concluir_etapa'), SEM_PR, { acao: 'concluir' })).toEqual({
      ok: true,
      cartao: { acao: 'concluir', etapa: 'homologacao' },
    })
    const fim = itemDeIssue('fim_de_fase')
    expect(validarCartao(fim, COM_PR, { acao: 'aprovar_e_mergear' })).toEqual({
      ok: true,
      cartao: {
        acao: 'aprovar_e_mergear',
        pr: PR_URL,
        numero: 412,
        head: HEAD,
        protegidos: ['src/a.ts'],
      },
    })
    expect(validarCartao(fim, SEM_PR, { acao: 'aprovar_e_mergear' })).toEqual({
      ok: false,
      motivo: 'O PR não pôde ser lido; abra no GitHub.',
    })
    expect(validarCartao(fim, SEM_PR, { acao: 'pedir_mudanca', texto: 'refaça a raia 2' })).toEqual(
      { ok: true, cartao: { acao: 'pedir_mudanca', texto: 'refaça a raia 2' } },
    )
  })

  it('textos fora dos limites', () => {
    const pedido = itemDeDemanda('pedido')
    const destino = { acao: 'destino', destino: 'urgente', nivel: 'vai_sozinho' }
    expect(validarCartao(pedido, SEM_PR, { ...destino, escopo: 'a'.repeat(500) }).ok).toBe(true)
    expect(validarCartao(pedido, SEM_PR, { ...destino, escopo: 'a'.repeat(501) })).toEqual({
      ok: false,
      motivo: LIMITE,
    })
    expect(validarCartao(pedido, SEM_PR, { acao: 'recusar', resposta: 'a'.repeat(1001) })).toEqual({
      ok: false,
      motivo: LIMITE,
    })
    const decisao = itemDeIssue('decisao_da_fabrica')
    expect(validarCartao(decisao, SEM_PR, { acao: 'responder', texto: '  ' })).toEqual({
      ok: false,
      motivo: LIMITE,
    })
    expect(validarCartao(decisao, SEM_PR, { acao: 'responder', texto: 'a'.repeat(2001) })).toEqual({
      ok: false,
      motivo: LIMITE,
    })
    expect(validarCartao(decisao, SEM_PR, { acao: 'responder' })).toEqual({
      ok: false,
      motivo: FORMATO,
    })
    expect(
      validarCartao(itemDeDemanda('desenho'), SEM_PR, {
        acao: 'ajustar_desenho',
        texto: 'a'.repeat(501),
      }),
    ).toEqual({ ok: false, motivo: LIMITE })
    expect(
      validarCartao(itemDeDemanda('trava'), SEM_PR, {
        acao: 'retomar',
        resposta: 'a'.repeat(1001),
      }),
    ).toEqual({ ok: false, motivo: LIMITE })
  })
})

describe('cartaoDaRespostaRapida', () => {
  it('"urgente" num pedido → cartão destino urgente com o nível do item', () => {
    expect(cartaoDaRespostaRapida(itemDeDemanda('pedido'), SEM_PR, 'urgente')).toEqual({
      cartao: {
        acao: 'destino',
        destino: 'urgente',
        nivel: 'vai_sozinho',
        tipoDeDemanda: 'defeito',
        escopo: null,
        resposta: null,
      },
    })
  })

  it('o que falta: texto no ajuste e na mudança, tipo na não classificada', () => {
    expect(cartaoDaRespostaRapida(itemDeIssue('fim_de_fase'), COM_PR, 'pedir_mudanca')).toEqual({
      faltam: ['texto'],
      base: { acao: 'pedir_mudanca' },
    })
    expect(cartaoDaRespostaRapida(itemDeDemanda('desenho'), SEM_PR, 'ajustar_desenho')).toEqual({
      faltam: ['texto'],
      base: { acao: 'ajustar_desenho', versao: 3 },
    })
    expect(
      cartaoDaRespostaRapida(itemDeDemanda('nao_classificada'), SEM_PR, 'fila_de_agentes'),
    ).toEqual({
      faltam: ['tipoDeDemanda'],
      base: {
        acao: 'destino',
        destino: 'fila_de_agentes',
        nivel: 'vai_sozinho',
        escopo: null,
        resposta: null,
      },
    })
  })

  it('demais respostas viram cartão preenchido pelo item', () => {
    expect(cartaoDaRespostaRapida(itemDeDemanda('pedido'), SEM_PR, 'guardar')).toEqual({
      cartao: { acao: 'guardar' },
    })
    expect(cartaoDaRespostaRapida(itemDeDemanda('pedido'), SEM_PR, 'recusar')).toEqual({
      cartao: { acao: 'recusar', resposta: null },
    })
    expect(cartaoDaRespostaRapida(itemDeDemanda('trava'), SEM_PR, 'retomar')).toEqual({
      cartao: { acao: 'retomar', resposta: null },
    })
    expect(cartaoDaRespostaRapida(itemDeDemanda('concluir_etapa'), SEM_PR, 'concluir')).toEqual({
      cartao: { acao: 'concluir', etapa: 'homologacao' },
    })
    expect(cartaoDaRespostaRapida(itemDeIssue('fim_de_fase'), COM_PR, 'aprovar_e_mergear')).toEqual(
      {
        cartao: {
          acao: 'aprovar_e_mergear',
          pr: PR_URL,
          numero: 412,
          head: HEAD,
          protegidos: ['src/a.ts'],
        },
      },
    )
  })

  it('chave fora das respostas do tipo → ErroDeDominio', () => {
    const tentar = () =>
      cartaoDaRespostaRapida(itemDeDemanda('pedido'), COM_PR, 'aprovar_e_mergear')
    expect(tentar).toThrow(ErroDeDominio)
    expect(tentar).toThrow('Resposta rápida inválida.')
    expect(() => cartaoDaRespostaRapida(itemDeIssue('decisao_da_fabrica'), SEM_PR, 'x')).toThrow(
      'Resposta rápida inválida.',
    )
  })

  it('aprovar_e_mergear sem o PR lido → ErroDeDominio com o motivo', () => {
    expect(() =>
      cartaoDaRespostaRapida(itemDeIssue('fim_de_fase'), SEM_PR, 'aprovar_e_mergear'),
    ).toThrow('O PR não pôde ser lido; abra no GitHub.')
  })
})

describe('efeitoDoCartao', () => {
  it('ações da demanda', () => {
    const pedido = itemDeDemanda('pedido')
    expect(
      efeitoDoCartao(pedido, {
        acao: 'destino',
        destino: 'lote_da_noite',
        nivel: 'aprovar_desenho',
        tipoDeDemanda: 'ajuste',
        escopo: 'só o formulário',
        resposta: null,
      }),
    ).toEqual({
      tipo: 'decidir_destino',
      demandaId: 'd1',
      destino: 'lote_da_noite',
      extras: { nivel: 'aprovar_desenho', tipo: 'ajuste', escopo: 'só o formulário' },
    })
    expect(
      efeitoDoCartao(pedido, {
        acao: 'destino',
        destino: 'urgente',
        nivel: 'vai_sozinho',
        tipoDeDemanda: null,
        escopo: null,
        resposta: null,
      }),
    ).toEqual({
      tipo: 'decidir_destino',
      demandaId: 'd1',
      destino: 'urgente',
      extras: { nivel: 'vai_sozinho' },
    })
    expect(efeitoDoCartao(pedido, { acao: 'guardar' })).toEqual({ tipo: 'guardar' })
    expect(efeitoDoCartao(pedido, { acao: 'recusar', resposta: null })).toEqual({
      tipo: 'encerrar_demanda',
      demandaId: 'd1',
    })
    expect(efeitoDoCartao(itemDeDemanda('trava'), { acao: 'encerrar' })).toEqual({
      tipo: 'encerrar_demanda',
      demandaId: 'd1',
    })
    expect(efeitoDoCartao(itemDeDemanda('trava'), { acao: 'retomar', resposta: 'siga' })).toEqual({
      tipo: 'retomar',
      demandaId: 'd1',
      resposta: 'siga',
    })
    expect(efeitoDoCartao(itemDeDemanda('trava'), { acao: 'retomar', resposta: null })).toEqual({
      tipo: 'retomar',
      demandaId: 'd1',
    })
    const desenho = itemDeDemanda('desenho')
    expect(efeitoDoCartao(desenho, { acao: 'aprovar_desenho', versao: 3 })).toEqual({
      tipo: 'aprovar_desenho',
      demandaId: 'd1',
      versao: 3,
    })
    expect(efeitoDoCartao(desenho, { acao: 'ajustar_desenho', versao: 3, texto: 'menor' })).toEqual(
      { tipo: 'pedir_ajuste', demandaId: 'd1', versao: 3, texto: 'menor' },
    )
    expect(
      efeitoDoCartao(itemDeDemanda('concluir_etapa'), { acao: 'concluir', etapa: 'homologacao' }),
    ).toEqual({ tipo: 'concluir_etapa', demandaId: 'd1', chave: 'homologacao' })
  })

  it('pedir_mudanca → responder_issue com o número da issue; aprovar_e_mergear → mergear_pr', () => {
    const fim = itemDeIssue('fim_de_fase')
    expect(efeitoDoCartao(fim, { acao: 'pedir_mudanca', texto: 'refaça' })).toEqual({
      tipo: 'responder_issue',
      repositorio: 'kustertech-exemplo/alfa',
      numero: 41,
      comentario: 'refaça\n\n— Resposta do Paulo pelo Flow.',
    })
    expect(
      efeitoDoCartao(fim, {
        acao: 'aprovar_e_mergear',
        pr: PR_URL,
        numero: 412,
        head: HEAD,
        protegidos: ['src/a.ts'],
      }),
    ).toEqual({
      tipo: 'mergear_pr',
      repositorio: 'kustertech-exemplo/alfa',
      feature: 'cadastro',
      numero: 412,
      head: HEAD,
      protegidos: ['src/a.ts'],
    })
    expect(
      efeitoDoCartao(itemDeIssue('decisao_da_fabrica'), {
        acao: 'responder',
        texto: '<!-- fabrica:despachante --> sim',
      }),
    ).toMatchObject({ tipo: 'responder_issue', numero: 41 })
  })

  it('cartão fora do tipo do item → ErroDeDominio', () => {
    const cartao: Cartao = { acao: 'encerrar' }
    expect(() => efeitoDoCartao(itemDeIssue('fim_de_fase'), cartao)).toThrow(NAO_VALE)
  })
})

describe('comentarioSeguro', () => {
  it('neutraliza os marcadores do kit e assina', () => {
    const c = comentarioSeguro('  <!-- fabrica:despachante --> ok  ')
    expect(c).not.toContain('<!--')
    expect(c.startsWith('&lt;!-- fabrica:despachante --> ok')).toBe(true)
    expect(c.endsWith('— Resposta do Paulo pelo Flow.')).toBe(true)
    const nonce = comentarioSeguro('a\n<!-- fabrica:nonce=' + 'f'.repeat(32) + ' -->\n<!--x')
    expect(nonce).not.toContain('<!--')
    expect(nonce).not.toContain('<!-- fabrica:nonce=')
  })
})

describe('arquivosForaDoPermitido', () => {
  it('deixa de fora só o que o orquestrador pode tocar, sem repetição e na ordem', () => {
    expect(
      arquivosForaDoPermitido(
        [
          '.fabrica/planos/cadastro.json',
          '.fabrica/pergunta.md',
          '.fabrica/planejamento/x/pacote.json',
          '.seeds/issues.jsonl',
          '.fabrica/config.json',
          'src/a.ts',
          '.fabrica/planos/Plano.json',
          'src/a.ts',
        ],
        'cadastro',
      ),
    ).toEqual(['.fabrica/config.json', 'src/a.ts', '.fabrica/planos/Plano.json'])
  })

  it('só o plano do próprio item: outro plano, o legado e plano de feature inválida ficam de fora', () => {
    expect(
      arquivosForaDoPermitido(
        [
          '.fabrica/planos/cadastro.json',
          '.fabrica/planos/outra-feature.json',
          '.fabrica/plano.json',
          '.fabrica/planos/plano.json',
        ],
        'cadastro',
      ),
    ).toEqual([
      '.fabrica/planos/outra-feature.json',
      '.fabrica/plano.json',
      '.fabrica/planos/plano.json',
    ])
    // O plano legado tem a feature `plano`; `.fabrica/planos/plano.json` nunca vale.
    expect(
      arquivosForaDoPermitido(['.fabrica/plano.json', '.fabrica/planos/plano.json'], 'plano'),
    ).toEqual(['.fabrica/planos/plano.json'])
    // Feature fora do formato (ou longa demais) não autoriza plano nenhum.
    expect(
      arquivosForaDoPermitido(
        ['.fabrica/planos/Cadastro.json', '.fabrica/planos/a.json'],
        'Cadastro',
      ),
    ).toEqual(['.fabrica/planos/Cadastro.json', '.fabrica/planos/a.json'])
    const longa = 'a'.repeat(42)
    expect(arquivosForaDoPermitido([`.fabrica/planos/${longa}.json`], longa)).toEqual([
      `.fabrica/planos/${longa}.json`,
    ])
    expect(
      arquivosForaDoPermitido([`.fabrica/planos/${'a'.repeat(41)}.json`], 'a'.repeat(41)),
    ).toEqual([])
  })

  it('caminho com ".." ou "." nunca é permitido', () => {
    expect(
      arquivosForaDoPermitido(
        [
          '.fabrica/planejamento/../../src/a.ts',
          '.seeds/../package.json',
          '.seeds/./x',
          '.fabrica/planos/a-b-2.json',
        ],
        'a-b-2',
      ),
    ).toEqual(['.fabrica/planejamento/../../src/a.ts', '.seeds/../package.json', '.seeds/./x'])
  })
})

describe('estadoDoCi', () => {
  it('falho, pendente, ausente e verde', () => {
    expect(estadoDoCi('SEM_CHECKS', null)).toBe('ausente')
    expect(estadoDoCi('SUCESSO', 'pending')).toBe('pendente')
    expect(estadoDoCi('PENDENTE', 'success')).toBe('pendente')
    expect(estadoDoCi('SEM_CHECKS', 'failure')).toBe('vermelho')
    expect(estadoDoCi('PENDENTE', 'error')).toBe('vermelho')
    expect(estadoDoCi('FALHA', null)).toBe('vermelho')
    expect(estadoDoCi('SUCESSO', 'success')).toBe('verde')
    expect(estadoDoCi('SEM_CHECKS', 'success')).toBe('verde')
    expect(estadoDoCi('SUCESSO', null)).toBe('verde')
  })
})

describe('avaliarMerge', () => {
  const base = {
    repositorio: 'kustertech-exemplo/alfa',
    pr: {
      repositorio: 'kustertech-exemplo/alfa',
      estado: 'ABERTO' as const,
      head: HEAD,
      arquivos: ['.fabrica/planos/cadastro.json', '.seeds/issues.jsonl'],
    },
    ci: 'verde' as const,
    cartao: { head: HEAD, protegidos: [] as string[] },
    feature: 'cadastro',
  }

  it('Review Focus 1: head diferente → motivo com os 7 primeiros do novo e headNovo', () => {
    expect(avaliarMerge({ ...base, pr: { ...base.pr, head: HEAD_NOVO } })).toEqual({
      ok: false,
      motivo: 'O PR mudou desde a conferência (head b52d0f3). Confira de novo.',
      headNovo: HEAD_NOVO,
    })
  })

  it('repositório, estado e CI', () => {
    expect(avaliarMerge(base)).toEqual({ ok: true, jaMergeado: false })
    expect(
      avaliarMerge({ ...base, pr: { ...base.pr, repositorio: 'kustertech-exemplo/beta' } }),
    ).toEqual({ ok: false, motivo: 'O PR é de outro repositório.' })
    expect(
      avaliarMerge({ ...base, pr: { ...base.pr, estado: 'MERGEADO' }, ci: 'vermelho' }),
    ).toEqual({ ok: true, jaMergeado: true })
    expect(
      avaliarMerge({ ...base, pr: { ...base.pr, estado: 'MERGEADO', head: HEAD_NOVO } }),
    ).toEqual({ ok: false, motivo: 'O PR não está mais aberto.' })
    expect(avaliarMerge({ ...base, pr: { ...base.pr, estado: 'FECHADO' } })).toEqual({
      ok: false,
      motivo: 'O PR não está mais aberto.',
    })
    expect(avaliarMerge({ ...base, ci: 'pendente' })).toEqual({
      ok: false,
      motivo: 'O CI ainda está rodando no head a41c9e2.',
    })
    expect(avaliarMerge({ ...base, ci: 'vermelho' })).toEqual({
      ok: false,
      motivo: 'O CI falhou no head a41c9e2.',
    })
    expect(avaliarMerge({ ...base, ci: 'ausente' })).toEqual({ ok: true, jaMergeado: false })
  })

  it('caminhos protegidos só com a lista no cartão', () => {
    const pr = { ...base.pr, arquivos: [...base.pr.arquivos, 'src/a.ts'] }
    expect(avaliarMerge({ ...base, pr, cartao: { head: HEAD, protegidos: ['src/a.ts'] } })).toEqual(
      { ok: true, jaMergeado: false },
    )
    expect(avaliarMerge({ ...base, pr })).toEqual({
      ok: false,
      motivo: 'O PR mexe em src/a.ts e o cartão não disse.',
    })
    const muitos = { ...base.pr, arquivos: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }
    expect(
      avaliarMerge({ ...base, pr: muitos, cartao: { head: HEAD, protegidos: ['a'] } }),
    ).toEqual({ ok: false, motivo: 'O PR mexe em b, c, d, e, f e o cartão não disse.' })
  })

  it('outro plano é caminho protegido: só passa com o cartão dizendo', () => {
    const pr = { ...base.pr, arquivos: [...base.pr.arquivos, '.fabrica/planos/outra-feature.json'] }
    expect(avaliarMerge({ ...base, pr })).toEqual({
      ok: false,
      motivo: 'O PR mexe em .fabrica/planos/outra-feature.json e o cartão não disse.',
    })
    expect(
      avaliarMerge({
        ...base,
        pr,
        cartao: { head: HEAD, protegidos: ['.fabrica/planos/outra-feature.json'] },
      }),
    ).toEqual({ ok: true, jaMergeado: false })
  })
})

describe('casaGlob (como globs.casa_glob da Fábrica)', () => {
  it.each([
    ['src/a/b.ts', 'src/**', true],
    ['src/a/b.ts', 'src/*.ts', false],
    ['src/b.ts', 'src/*.ts', true],
    ['src/a/b.ts', 'src/a/', true],
    ['src/ab/b.ts', 'src/a/', false],
    ['.env.local', '.env*', true],
    ['a.ts', '?.ts', true],
    ['ab.ts', '?.ts', false],
    ['a/b', 'a?b', false],
    ['a.ts', 'a.ts', true],
    ['axts', 'a.ts', false],
    ['src/a.tsx', 'src/*.ts', false],
    ['xsrc/a.ts', 'src/*.ts', false],
    ['a.ts.bak', 'a.ts', false],
    ['xsrc/a/b.ts', 'src/a/', false],
    ['src/a/x.ts', 'src/*/', true],
    ['src/a/b/x.ts', 'src/*/', true],
    ['src/x.ts', 'src/*/', false],
    ['src/clientes/x.ts', '**/clientes/', true],
    ['a/b/clientes/x.ts', '**/clientes/', true],
    ['a(b)+c.ts', 'a(b)+c.ts', true],
  ])('%s em %s → %s', (caminho, glob, esperado) => {
    expect(casaGlob(caminho, glob)).toBe(esperado)
  })
})

describe('protegidos do repositório no PR da trava', () => {
  it('arquivosForaDoPermitido soma os fixos da Fábrica e os da config do repositório', () => {
    expect(
      arquivosForaDoPermitido(['front/a.ts', 'infra/deploy.sh', '.env', '.claude/x.md'], null, [
        'infra/',
      ]),
    ).toEqual(['infra/deploy.sh', '.env'])
  })

  it('avaliarMerge cobra o protegido da config que o cartão não disse', () => {
    const base = {
      repositorio: 'kustertech-exemplo/alfa',
      pr: {
        repositorio: 'kustertech-exemplo/alfa',
        estado: 'ABERTO' as const,
        head: HEAD,
        arquivos: ['front/a.ts', 'infra/deploy.sh'],
      },
      ci: 'ausente' as const,
      cartao: { head: HEAD, protegidos: [] as string[] },
      feature: null,
      protegidosDoRepo: ['infra/**'],
    }
    expect(avaliarMerge(base)).toEqual({
      ok: false,
      motivo: 'O PR mexe em infra/deploy.sh e o cartão não disse.',
    })
    expect(
      avaliarMerge({ ...base, cartao: { head: HEAD, protegidos: ['infra/deploy.sh'] } }),
    ).toEqual({ ok: true, jaMergeado: false })
  })
})

describe('protegidosDaConfig (como config_do_repo da Fábrica)', () => {
  it('ausente: nenhum extra; válida: a lista; ilegível: null', () => {
    expect(protegidosDaConfig(null)).toEqual([])
    expect(protegidosDaConfig('{}')).toEqual([])
    expect(protegidosDaConfig('{"protegidos": ["infra/", "*.sql"]}')).toEqual(['infra/', '*.sql'])
    expect(protegidosDaConfig('{')).toBeNull()
    expect(protegidosDaConfig('[]')).toBeNull()
    expect(protegidosDaConfig('{"protegidos": "infra/"}')).toBeNull()
    expect(protegidosDaConfig('{"protegidos": ["", "a"]}')).toBeNull()
  })
})

describe('ações do cartão da trava v2 (D5, D6, D7)', () => {
  const comCartao = (): ItemDaPilha => ({
    ...itemDeDemanda('trava', { espera: 'travada' }),
    trava: {
      pergunta: 'p',
      recomendacao: null,
      acoes: [
        { chave: 'retomar_mais_forte', rotulo: 'Tentar com o Opus' },
        { chave: 'retomar_com_instrucao', rotulo: 'Tentar de novo com uma instrução' },
        { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
      ],
      prUrl: null,
      fatos: { oQueE: 'a', oQueAconteceu: 'b', oQueJaTentei: [] },
      tecnico: 'b',
    },
  })
  const SEM_PR: ContextoDoItem = { pr: null }

  it('"com uma instrução" pede o texto e monta o cartão de retomar', () => {
    expect(cartaoDaRespostaRapida(comCartao(), SEM_PR, 'retomar_com_instrucao')).toEqual({
      faltam: ['resposta'],
      base: { acao: 'retomar' },
    })
    const r = validarCartao(comCartao(), SEM_PR, { acao: 'retomar', resposta: ' use X ' })
    expect(r).toEqual({ ok: true, cartao: { acao: 'retomar', resposta: 'use X' } })
  })

  it('"modelo mais forte" vira a retomada que força o modelo', () => {
    const r = cartaoDaRespostaRapida(comCartao(), SEM_PR, 'retomar_mais_forte')
    expect(r).toEqual({ cartao: { acao: 'retomar_mais_forte', resposta: null } })
    expect(
      efeitoDoCartao(comCartao(), { acao: 'retomar_mais_forte', resposta: 'cuidado com Y' }),
    ).toEqual({ tipo: 'retomar', demandaId: 'd1', resposta: 'cuidado com Y', maisForte: true })
  })

  it('o mais forte só vale onde o cartão o oferece', () => {
    const legado = itemDeDemanda('trava', { espera: 'travada' })
    expect(validarCartao(legado, SEM_PR, { acao: 'retomar_mais_forte' }).ok).toBe(false)
    const semForte = comCartao()
    semForte.trava!.acoes = semForte.trava!.acoes.filter((a) => a.chave !== 'retomar_mais_forte')
    expect(validarCartao(semForte, SEM_PR, { acao: 'retomar_mais_forte' }).ok).toBe(false)
    expect(() => efeitoDoCartao(semForte, { acao: 'retomar_mais_forte', resposta: null })).toThrow(
      ErroDeDominio,
    )
  })
})

describe('ações do cartão do PR de sessão (F2b)', () => {
  const sessao = (): ItemDaPilha => ({
    ...itemDeDemanda('trava', { espera: 'travada', prDaTrava: 7 }),
    trava: {
      pergunta: 'p',
      recomendacao: null,
      acoes: [
        { chave: 'aprovar_e_mergear', rotulo: 'Aprovar e mergear' },
        { chave: 'recusar_sessao', rotulo: 'Recusar' },
      ],
      prUrl: 'https://github.com/o/r/pull/7',
      fatos: { oQueE: 'a', oQueAconteceu: 'b', oQueJaTentei: [] },
      tecnico: 'b',
    },
  })
  const COM_PR: ContextoDoItem = {
    pr: {
      url: 'https://github.com/o/r/pull/7',
      numero: 7,
      head: 'a'.repeat(40),
      fora: [],
      ci: 'ausente',
    },
  }

  it('aprovar e mergear monta o merge do PR lido', () => {
    expect(cartaoDaRespostaRapida(sessao(), COM_PR, 'aprovar_e_mergear')).toEqual({
      cartao: {
        acao: 'aprovar_e_mergear',
        pr: 'https://github.com/o/r/pull/7',
        numero: 7,
        head: 'a'.repeat(40),
        protegidos: [],
      },
    })
  })

  it('recusar vira a retomada com a recusa do dono', () => {
    expect(cartaoDaRespostaRapida(sessao(), COM_PR, 'recusar_sessao')).toEqual({
      cartao: { acao: 'retomar', resposta: RESPOSTA_DA_RECUSA_DA_SESSAO },
    })
  })

  it('o mais forte, dividir e explicar não valem', () => {
    for (const acao of ['retomar_mais_forte', 'dividir', 'explicar']) {
      expect(validarCartao(sessao(), COM_PR, { acao, texto: 'x' }).ok, acao).toBe(false)
    }
  })
})

describe('ações do cartão "Esta parte não sai" (F3)', () => {
  const parte = (): ItemDaPilha => ({
    ...itemDeDemanda('trava', { espera: 'travada' }),
    trava: {
      pergunta: 'Esta parte não sai. Como seguimos?',
      recomendacao: 'Recomendo: dividir em partes menores.',
      acoes: [
        { chave: 'dividir', rotulo: 'Dividir mais' },
        { chave: 'adiar', rotulo: 'Adiar' },
        { chave: 'descartar', rotulo: 'Descartar' },
      ],
      prUrl: null,
      fatos: { oQueE: 'a', oQueAconteceu: 'b', oQueJaTentei: [] },
      tecnico: 'b',
    },
  })

  it('"Dividir mais" pede o texto opcional e vira o pedido ao planejador', () => {
    expect(cartaoDaRespostaRapida(parte(), SEM_PR, 'dividir')).toEqual({
      faltam: ['resposta'],
      base: { acao: 'dividir' },
    })
    expect(validarCartao(parte(), SEM_PR, { acao: 'dividir', resposta: '  ' })).toEqual({
      ok: true,
      cartao: { acao: 'dividir', resposta: null },
    })
    expect(efeitoDoCartao(parte(), { acao: 'dividir', resposta: 'tela antes' })).toEqual({
      tipo: 'dividir_parte',
      demandaId: 'd1',
      resposta: 'tela antes',
    })
    expect(efeitoDoCartao(parte(), { acao: 'dividir', resposta: null })).toEqual({
      tipo: 'dividir_parte',
      demandaId: 'd1',
    })
  })

  it('"Descartar" vira o descarte da parte', () => {
    expect(cartaoDaRespostaRapida(parte(), SEM_PR, 'descartar')).toEqual({
      cartao: { acao: 'descartar' },
    })
    expect(efeitoDoCartao(parte(), { acao: 'descartar' })).toEqual({
      tipo: 'descartar_parte',
      demandaId: 'd1',
    })
  })

  it('dividir e descartar só valem onde o cartão os oferece; o agente legado não os propõe', () => {
    const legado = itemDeDemanda('trava', { espera: 'travada' })
    expect(validarCartao(legado, SEM_PR, { acao: 'dividir' }).ok).toBe(false)
    expect(validarCartao(legado, SEM_PR, { acao: 'descartar' }).ok).toBe(false)
    expect(() => efeitoDoCartao(legado, { acao: 'descartar' })).toThrow(ErroDeDominio)
    expect(acoesDoItem('trava', SEM_PR, 'travada')).not.toContain('dividir')
    expect(acoesDoItem('trava', SEM_PR, 'travada')).not.toContain('descartar')
  })
})

describe('"Explicar de novo" na trava da demanda inteira', () => {
  const SEM_PR: ContextoDoItem = { pr: null }
  const travada = (): ItemDaPilha => ({
    ...itemDeDemanda('trava', { espera: 'travada' }),
    trava: {
      pergunta: 'A Fábrica terminou o plano sem mudar código. O pedido já está atendido?',
      recomendacao: null,
      acoes: [
        { chave: 'explicar', rotulo: 'Explicar de novo' },
        { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
      ],
      prUrl: null,
      fatos: { oQueE: 'a', oQueAconteceu: 'b', oQueJaTentei: [] },
      tecnico: 'b',
    },
  })

  it('pede o texto, que é obrigatório, e vira a mensagem do dono no planejamento', () => {
    expect(cartaoDaRespostaRapida(travada(), SEM_PR, 'explicar')).toEqual({
      faltam: ['texto'],
      base: { acao: 'explicar' },
    })
    expect(validarCartao(travada(), SEM_PR, { acao: 'explicar', texto: ' falta a tela ' })).toEqual(
      { ok: true, cartao: { acao: 'explicar', texto: 'falta a tela' } },
    )
    expect(efeitoDoCartao(travada(), { acao: 'explicar', texto: 'falta a tela' })).toEqual({
      tipo: 'explicar_de_novo',
      demandaId: 'd1',
      texto: 'falta a tela',
    })
  })

  it('texto vazio é recusado com um motivo claro', () => {
    expect(validarCartao(travada(), SEM_PR, { acao: 'explicar', texto: '   ' })).toEqual({
      ok: false,
      motivo: 'Escreva o que a Fábrica deve fazer.',
    })
    expect(validarCartao(travada(), SEM_PR, { acao: 'explicar' }).ok).toBe(false)
  })

  it('só vale onde o cartão o oferece; o agente legado não o propõe', () => {
    const legado = itemDeDemanda('trava', { espera: 'travada' })
    expect(validarCartao(legado, SEM_PR, { acao: 'explicar', texto: 'x' }).ok).toBe(false)
    expect(acoesDoItem('trava', SEM_PR, 'travada')).not.toContain('explicar')
  })
})

describe('pedido de usuário em triagem (F4)', () => {
  const triagem = () => ({
    ...itemDeDemanda('triagem', { espera: 'triagem' }),
    analiseDoPedido: {
      analise: 'a',
      falhou: false,
      recomendacao: 'Recomendo aceitar o pedido como veio.',
      acoes: [
        { chave: 'aceitar_pedido' as const, rotulo: 'Aceitar' },
        { chave: 'ajustar_pedido' as const, rotulo: 'Ajustar e aceitar' },
        { chave: 'recusar_pedido' as const, rotulo: 'Recusar' },
      ],
      textoAjustado: null,
      respostaAoUsuario: 'Já existe.',
    },
  })

  it('aceitar fecha direto; ajustar pede o texto; recusar pede a resposta (editável)', () => {
    expect(cartaoDaRespostaRapida(triagem(), SEM_PR, 'aceitar_pedido')).toEqual({
      cartao: { acao: 'aceitar_pedido' },
    })
    expect(cartaoDaRespostaRapida(triagem(), SEM_PR, 'ajustar_pedido')).toEqual({
      faltam: ['texto'],
      base: { acao: 'ajustar_pedido' },
    })
    expect(cartaoDaRespostaRapida(triagem(), SEM_PR, 'recusar_pedido')).toEqual({
      faltam: ['resposta'],
      base: { acao: 'recusar_pedido' },
    })
  })

  it('ajustar com texto vazio é recusado com a mensagem clara', () => {
    for (const texto of [undefined, '', '   ']) {
      expect(validarCartao(triagem(), SEM_PR, { acao: 'ajustar_pedido', texto })).toEqual({
        ok: false,
        motivo: 'Escreva o texto ajustado do pedido.',
      })
    }
    expect(
      validarCartao(triagem(), SEM_PR, { acao: 'ajustar_pedido', texto: 'a'.repeat(4001) }),
    ).toEqual({ ok: false, motivo: LIMITE })
  })

  it('os efeitos: aceitar, aceitar com a descrição nova e recusar com a resposta', () => {
    const item = triagem()
    expect(efeitoDoCartao(item, { acao: 'aceitar_pedido' })).toEqual({
      tipo: 'aceitar_pedido',
      demandaId: 'd1',
    })
    expect(efeitoDoCartao(item, { acao: 'ajustar_pedido', texto: 'CSV' })).toEqual({
      tipo: 'aceitar_pedido',
      demandaId: 'd1',
      descricao: 'CSV',
    })
    expect(efeitoDoCartao(item, { acao: 'recusar_pedido', resposta: 'Já existe.' })).toEqual({
      tipo: 'recusar_pedido',
      demandaId: 'd1',
      resposta: 'Já existe.',
    })
    expect(efeitoDoCartao(item, { acao: 'recusar_pedido', resposta: null })).toEqual({
      tipo: 'recusar_pedido',
      demandaId: 'd1',
    })
    // as ações da triagem não valem em outro item
    expect(validarCartao(itemDeDemanda('pedido'), SEM_PR, { acao: 'aceitar_pedido' })).toEqual({
      ok: false,
      motivo: NAO_VALE,
    })
  })
})
