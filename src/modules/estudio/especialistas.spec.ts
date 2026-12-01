import { describe, expect, it } from 'vitest'
import type { ContaLigada } from '@/modules/fabrica-operacao/roteamento'
import {
  MAX_PEDIDOS_ABERTOS_POR_IDEIA,
  MODELO_PADRAO_DO_ESPECIALISTA,
  PAPEIS,
  PAPEIS_DO_CHIP,
  ROTULO_DO_PAPEL,
  lerModeloDoEspecialista,
  mascararSegredos,
  mascararTextos,
  modeloDoCritico,
  modeloDoCriticoDoPlano,
  nomeDoModelo,
  modelosDaFolha,
  origemNoPainel,
  papeisDaFolha,
  rotuloDaFala,
  valorDoModelo,
  vezDoEspecialista,
} from './especialistas'

const AGORA = new Date('2026-12-01T12:00:00.000Z')
const antes = (min: number) => new Date(AGORA.getTime() - min * 60_000)
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

const conta = (o: Partial<ContaLigada> = {}): ContaLigada => ({
  chave: 'fabrica',
  executor: 'claude',
  tipo: 'assinatura',
  ordem: 0,
  modeloPadrao: 'sonnet',
  modelos: ['opus', 'sonnet'],
  ...o,
})

describe('papéis', () => {
  it('o chip tem os quatro papéis; crítico e auditoria ficam fora', () => {
    expect(PAPEIS_DO_CHIP).toEqual(['seguranca', 'dados', 'interface', 'segunda_opiniao'])
    expect(PAPEIS).toContain('critico')
    expect(PAPEIS).toContain('auditoria')
  })
  it('cada papel tem rótulo', () => {
    expect(ROTULO_DO_PAPEL.seguranca).toBe('Especialista em segurança')
    expect(ROTULO_DO_PAPEL.segunda_opiniao).toBe('Segunda opinião')
    expect(ROTULO_DO_PAPEL.critico).toBe('Crítico')
    expect(ROTULO_DO_PAPEL.auditoria).toBe('Auditoria de segurança')
  })
  it('padrões', () => {
    expect(MODELO_PADRAO_DO_ESPECIALISTA).toBe('claude:sonnet')
    expect(MAX_PEDIDOS_ABERTOS_POR_IDEIA).toBe(3)
  })
})

describe('modeloDoCritico', () => {
  it('o outro modelo Claude do parceiro', () => {
    expect(modeloDoCritico('claude:opus')).toBe('claude:sonnet')
    expect(modeloDoCritico('claude:sonnet')).toBe('claude:opus')
  })
  it('parceiro fora do Claude → Sonnet', () => {
    expect(modeloDoCritico('codex:gpt-6.2-sol')).toBe('claude:sonnet')
    expect(modeloDoCritico('')).toBe('claude:sonnet')
  })
})

describe('modeloDoCriticoDoPlano', () => {
  it('o outro modelo do planejador que fez a revisão, não o parceiro de agora', () => {
    expect(modeloDoCriticoDoPlano('claude:sonnet', 'opus')).toBe('claude:sonnet')
    expect(modeloDoCriticoDoPlano('claude:opus', 'sonnet')).toBe('claude:opus')
    expect(modeloDoCriticoDoPlano('claude:opus', 'claude:sonnet')).toBe('claude:opus')
  })
  it('crítico de parceiro Codex ou Antigravity é Claude Sonnet (outro executor)', () => {
    expect(modeloDoCriticoDoPlano('codex:gpt-6.2-sol', 'gpt-6.2-sol')).toBe('claude:sonnet')
    expect(modeloDoCriticoDoPlano('agy:gemini-4-neon-high', 'gemini-4-neon-high')).toBe(
      'claude:sonnet',
    )
    expect(modeloDoCriticoDoPlano('codex:gpt-6.2-sol', null)).toBe('claude:sonnet')
    expect(modeloDoCritico('agy:gemini-4-neon-high')).toBe('claude:sonnet')
  })
  it('o executor do planejador vem da conta do turno (revisão do #384)', () => {
    expect(modeloDoCriticoDoPlano('claude:opus', 'gpt-6.2-sol', 'codex')).toBe('claude:sonnet')
    expect(modeloDoCriticoDoPlano('codex:gpt-6.2-sol', 'sonnet', 'claude')).toBe('claude:opus')
    expect(modeloDoCriticoDoPlano('codex:gpt-6.2-sol', 'opus', null)).toBe('claude:sonnet')
  })
  it('sem o modelo do planejador, pelo parceiro', () => {
    expect(modeloDoCriticoDoPlano('claude:sonnet', null)).toBe('claude:opus')
    expect(modeloDoCriticoDoPlano('claude:opus', '')).toBe('claude:sonnet')
  })
})

describe('lerModeloDoEspecialista', () => {
  it('Claude com conta ligada → escolha', () => {
    expect(lerModeloDoEspecialista('claude:sonnet', [conta()])).toEqual({
      executor: 'claude',
      conta: 'fabrica',
      modelo: 'sonnet',
    })
  })
  it('codex ligado → escolha do Codex (E22)', () => {
    const codex = conta({ chave: 'fabrica-codex', executor: 'codex', modelos: ['gpt-6.2-sol'] })
    expect(lerModeloDoEspecialista('codex:gpt-6.2-sol', [codex, conta()])).toEqual({
      executor: 'codex',
      conta: 'fabrica-codex',
      modelo: 'gpt-6.2-sol',
    })
  })
  it('especialista agy:gemini-4-neon-high aceito com a conta ligada', () => {
    const agy = conta({ chave: 'fabrica-agy', executor: 'agy', modelos: ['gemini-4-neon-high'] })
    expect(lerModeloDoEspecialista('agy:gemini-4-neon-high', [conta(), agy])).toEqual({
      executor: 'agy',
      conta: 'fabrica-agy',
      modelo: 'gemini-4-neon-high',
    })
    expect(lerModeloDoEspecialista('agy:gemini-4-neon-high', [conta()])).toBeNull()
  })
  it('sem conta Claude ligada → null', () => {
    expect(lerModeloDoEspecialista('claude:sonnet', [])).toBeNull()
  })
  it('haiku só com a conta que o tem', () => {
    expect(lerModeloDoEspecialista('claude:haiku', [conta()])).toBeNull()
    const comHaiku = conta({ chave: 'fabrica-2', ordem: 1, modelos: ['haiku'] })
    expect(lerModeloDoEspecialista('claude:haiku', [conta(), comHaiku])).toEqual({
      executor: 'claude',
      conta: 'fabrica-2',
      modelo: 'haiku',
    })
  })
  it('formato inválido → null', () => {
    expect(lerModeloDoEspecialista('sonnet', [conta()])).toBeNull()
  })
})

describe('valorDoModelo', () => {
  it('modelo curto do turno ganha o executor da conta; sem executor, Claude', () => {
    expect(valorDoModelo('gpt-6.2-sol', 'codex')).toBe('codex:gpt-6.2-sol')
    expect(valorDoModelo('opus', null)).toBe('claude:opus')
    expect(valorDoModelo('claude:sonnet', 'codex')).toBe('claude:sonnet')
    expect(valorDoModelo(null, 'codex')).toBeNull()
  })
  it('nomeDoModelo para o "quem" da conversa', () => {
    expect(nomeDoModelo('codex:gpt-6.2-sol')).toBe('Codex GPT-6.2 Sol')
    expect(nomeDoModelo('claude:opus')).toBe('Claude Opus')
    expect(nomeDoModelo('lixo')).toBeNull()
  })
})

describe('rotuloDaFala', () => {
  it('segurança com Sonnet', () => {
    expect(rotuloDaFala({ papel: 'seguranca', modelo: 'claude:sonnet', contaTrocada: false })).toBe(
      'Especialista em segurança · Claude Sonnet · segunda opinião',
    )
  })
  it('modelo curto do turno vale como Claude', () => {
    expect(rotuloDaFala({ papel: 'dados', modelo: 'opus', contaTrocada: false })).toBe(
      'Especialista em dados · Claude Opus · segunda opinião',
    )
  })
  it('conta trocada avisa', () => {
    expect(rotuloDaFala({ papel: 'seguranca', modelo: 'sonnet', contaTrocada: true })).toBe(
      'Especialista em segurança · Claude Sonnet · segunda opinião · outra conta',
    )
  })
  it('segunda opinião e crítico não repetem "segunda opinião"', () => {
    expect(rotuloDaFala({ papel: 'segunda_opiniao', modelo: 'opus', contaTrocada: false })).toBe(
      'Segunda opinião · Claude Opus',
    )
    expect(rotuloDaFala({ papel: 'critico', modelo: 'sonnet', contaTrocada: false })).toBe(
      'Crítico · Claude Sonnet',
    )
  })
  it('rotuloDaFala do Codex e do Antigravity', () => {
    expect(
      rotuloDaFala({ papel: 'seguranca', modelo: 'codex:gpt-6.2-sol', contaTrocada: false }),
    ).toBe('Especialista em segurança · Codex GPT-6.2 Sol · segunda opinião')
    expect(
      rotuloDaFala({ papel: 'critico', modelo: 'agy:gemini-4-neon-high', contaTrocada: true }),
    ).toBe('Crítico · Antigravity Gemini 4 Neon · outra conta')
  })
  it('sem modelo, só o papel', () => {
    expect(rotuloDaFala({ papel: 'interface', modelo: null, contaTrocada: false })).toBe(
      'Especialista em interface · segunda opinião',
    )
  })
})

describe('vezDoEspecialista', () => {
  const pedido = { id: 'p1', criadoEm: antes(5) }
  const f = (o: Partial<Parameters<typeof vezDoEspecialista>[0]> = {}) => ({
    ideiaExplorando: true,
    turnoEmCurso: false,
    pedidoAberto: pedido,
    ultimoTurno: null,
    falhasSeguidas: 0,
    ...o,
  })
  it('pedido aberto → especialista', () => {
    expect(vezDoEspecialista(f(), AGORA)).toEqual({ tipo: 'especialista', pedidoId: 'p1' })
  })
  it('sem pedido → null', () => {
    expect(vezDoEspecialista(f({ pedidoAberto: null }), AGORA)).toBeNull()
  })
  it('turno em curso → null', () => {
    expect(vezDoEspecialista(f({ turnoEmCurso: true }), AGORA)).toBeNull()
  })
  it('ideia fora de explorando → null', () => {
    expect(vezDoEspecialista(f({ ideiaExplorando: false }), AGORA)).toBeNull()
  })
  it('falha recente espera o recuo', () => {
    const ultimoTurno = { falhou: true, em: antes(1), tentarDepoisDe: depois(4) }
    expect(vezDoEspecialista(f({ ultimoTurno, falhasSeguidas: 1 }), AGORA)).toBeNull()
    const passou = { falhou: true, em: antes(10), tentarDepoisDe: antes(1) }
    expect(vezDoEspecialista(f({ ultimoTurno: passou, falhasSeguidas: 1 }), AGORA)).toEqual({
      tipo: 'especialista',
      pedidoId: 'p1',
    })
  })
  it('3 falhas seguidas → null', () => {
    expect(vezDoEspecialista(f({ falhasSeguidas: 3 }), AGORA)).toBeNull()
  })
})

describe('mascararSegredos (auditoria, E17)', () => {
  const M = '[segredo omitido]'

  it('mascara chaves com prefixo conhecido', () => {
    for (const s of [
      'sk-abcdEFGH12345678',
      'ghp_0123456789abcdefABCDEF0123456789abcd',
      'dpk_exemplo12345678',
      'fw_exemplo12345678',
      'fd_exemplo12345678',
    ]) {
      expect(mascararSegredos(`a chave ${s} está no código`)).toBe(`a chave ${M} está no código`)
    }
  })

  it('mascara bloco PEM inteiro, mesmo sem o fim', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEexemplo\n-----END PRIVATE KEY-----'
    expect(mascararSegredos(`veja: ${pem} ok`)).toBe(`veja: ${M} ok`)
    expect(mascararSegredos('-----BEGIN RSA PRIVATE KEY-----\nMIIE')).toBe(M)
  })

  it('mascara token longo com letras e números', () => {
    const token = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7'
    expect(mascararSegredos(`TOKEN=${token}`)).toBe(`TOKEN=${M}`)
  })

  it('não mexe em ids (uuid) nem em refs de projeto', () => {
    const t =
      'projeto:6f1c2a3b-1111-4222-8333-944455556666:README.md e fonte:6f1c2a3b-2222-4222-8333-944455556666#780'
    expect(mascararSegredos(t)).toBe(t)
  })

  it('não mexe em arquivo:linha, palavras longas nem texto comum', () => {
    const t =
      'src/modules/estudio/especialista-service.ts:42 não confere o dono; ' +
      'responsabilidadesDoAgendamentoOnline segue igual.'
    expect(mascararSegredos(t)).toBe(t)
  })
})

describe('mascararTextos (revisão do #384: toda resposta do Estúdio)', () => {
  const TOKEN = 'ghp_' + 'ficticio0'.repeat(4)
  it('mascara textos livres em qualquer nível e mantém a forma', () => {
    expect(
      mascararTextos({
        mensagem: `use ${TOKEN}`,
        propostas: { decisoes: [{ texto: `chave ${TOKEN}`, ref: 'item:x' }] },
        continuar: true,
      }),
    ).toEqual({
      mensagem: 'use [segredo omitido]',
      propostas: { decisoes: [{ texto: 'chave [segredo omitido]', ref: 'item:x' }] },
      continuar: true,
    })
  })
  it('html, arquivo, refs, ids e caminhos ficam como vieram', () => {
    const base64 =
      'data:image/png;base64,' + 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk'.repeat(3)
    const v = {
      html: `<img src="${base64}">`,
      arquivo: 'saida/telas/agenda-1.html',
      ref: TOKEN,
      caminhos: [TOKEN],
      id: '3f1c2a9e-0000-4000-8000-000000000001',
    }
    expect(mascararTextos(v)).toEqual(v)
  })
})

describe('folha do especialista (E12, desenho 9 A)', () => {
  it('papéis do chip com a ajuda; auditoria só quando pode', () => {
    expect(papeisDaFolha(false)).toEqual([
      { valor: 'seguranca', rotulo: 'Segurança', ajuda: 'Dados, acesso, riscos' },
      { valor: 'dados', rotulo: 'Dados', ajuda: 'Banco, relatórios' },
      { valor: 'interface', rotulo: 'Interface', ajuda: 'Telas, uso no celular' },
      { valor: 'segunda_opiniao', rotulo: 'Segunda opinião', ajuda: 'Revê a proposta toda' },
    ])
    expect(papeisDaFolha(true).map((p) => p.valor)).toContain('auditoria')
  })

  it('Sonnet vem marcado; Codex e Antigravity sem conta ficam desligados', () => {
    const f = modelosDaFolha([conta()])
    expect(f.padrao).toBe('claude:sonnet')
    expect(f.opcoes).toEqual([
      { valor: 'claude:sonnet', rotulo: 'Claude · Sonnet', nota: 'Padrão', ligado: true },
      { valor: 'claude:opus', rotulo: 'Claude · Opus', nota: 'Mais cuidadoso', ligado: true },
      { valor: 'codex', rotulo: 'Codex · GPT', nota: 'Conta desligada', ligado: false },
      { valor: 'agy', rotulo: 'Antigravity · Gemini', nota: 'Conta desligada', ligado: false },
    ])
  })

  it('conta do Codex ligada traz os modelos dela', () => {
    const f = modelosDaFolha([
      conta(),
      conta({ chave: 'fabrica-codex', executor: 'codex', ordem: 1, modelos: ['gpt-6.2-sol'] }),
    ])
    expect(f.opcoes).toContainEqual({
      valor: 'codex:gpt-6.2-sol',
      rotulo: 'Codex · GPT-6.2 Sol',
      nota: 'O de sempre',
      ligado: true,
    })
    expect(f.opcoes.find((o) => o.valor === 'codex')).toBeUndefined()
  })

  it('sem Claude ligado, o padrão é o primeiro ligado; sem nenhum, nenhum', () => {
    expect(
      modelosDaFolha([conta({ executor: 'codex', chave: 'c', modelos: ['gpt-6-luna'] })]).padrao,
    ).toBe('codex:gpt-6-luna')
    expect(modelosDaFolha([]).padrao).toBeNull()
  })

  it('origem no painel: "especialista em segurança", "segunda opinião", "crítico"', () => {
    expect(origemNoPainel({ especialista: 'seguranca' })).toBe('especialista em segurança')
    expect(origemNoPainel({ especialista: 'segunda_opiniao' })).toBe('segunda opinião')
    expect(origemNoPainel({ especialista: 'critico' })).toBe('crítico')
    expect(origemNoPainel({ ref: 'x' })).toBeNull()
  })
})
