import { afterEach, describe, expect, test, vi } from 'vitest'
import { ErroDeModoConsulta } from '@/lib/modo-consulta'
import {
  ACOES_COM_CLIENTE_OBRIGATORIO,
  autorizar,
  ErroDeAutorizacao,
  exigirPermissao,
  exigirPermissaoParaVer,
  PERMISSOES,
  TODAS_AS_ACOES,
  type Acao,
  type Escopo,
  type Papel,
  type PapelAtribuido,
  type Sujeito,
} from './autorizar'

const admin: Sujeito = {
  usuarioId: 'u1',
  papeis: [{ papel: 'ADMIN', clienteId: null }],
}
const aprovadorAcme: Sujeito = {
  usuarioId: 'u2',
  papeis: [{ papel: 'APROVADOR', clienteId: 'acme' }],
}
const testadorGlobal: Sujeito = {
  usuarioId: 'u3',
  papeis: [{ papel: 'TESTADOR', clienteId: null }],
}

describe('autorizar', () => {
  test('admin passa em toda ação, com e sem escopo', () => {
    for (const acao of TODAS_AS_ACOES) {
      expect(autorizar(admin, acao)).toBe(true)
      expect(autorizar(admin, acao, { clienteId: 'acme' })).toBe(true)
    }
  })

  test('aprovador aprova só no cliente do seu papel', () => {
    expect(autorizar(aprovadorAcme, 'homologacao.aprovar', { clienteId: 'acme' })).toBe(true)
    expect(autorizar(aprovadorAcme, 'homologacao.aprovar', { clienteId: 'beta' })).toBe(false)
  })

  test('ação de homologação sem cliente explícito é negada a não-admin (D63)', () => {
    expect(autorizar(aprovadorAcme, 'homologacao.aprovar')).toBe(false)
    expect(autorizar(testadorGlobal, 'homologacao.comentar')).toBe(false)
    for (const acao of ACOES_COM_CLIENTE_OBRIGATORIO) {
      expect(autorizar(aprovadorAcme, acao)).toBe(false)
      expect(autorizar(aprovadorAcme, acao, {})).toBe(false)
    }
  })

  test('papel com clienteId null vale para qualquer cliente', () => {
    expect(autorizar(testadorGlobal, 'homologacao.comentar', { clienteId: 'qualquer' })).toBe(true)
  })

  test('escopo de cliente vale para qualquer ação', () => {
    expect(autorizar(aprovadorAcme, 'clientes.ler', { clienteId: 'beta' })).toBe(false)
    expect(autorizar(aprovadorAcme, 'clientes.ler')).toBe(true)
  })

  test('testador não aprova; só admin autoriza PROD (D31)', () => {
    expect(autorizar(testadorGlobal, 'homologacao.aprovar', { clienteId: 'acme' })).toBe(false)
    expect(autorizar(aprovadorAcme, 'publicacao.autorizar', { clienteId: 'acme' })).toBe(false)
    expect(PERMISSOES.ADMIN).toEqual(TODAS_AS_ACOES)
  })

  test('exigirPermissao lança ErroDeAutorizacao quando negado', () => {
    expect(() => exigirPermissao(testadorGlobal, 'usuarios.gerenciar')).toThrow(ErroDeAutorizacao)
  })

  test('exigirPermissao não lança quando autorizado', () => {
    const papelExtra: Papel = 'APROVADOR'
    const atribuicao: PapelAtribuido = { papel: papelExtra, clienteId: 'acme' }
    const escopo: Escopo = { clienteId: 'acme' }
    const acao: Acao = 'homologacao.aprovar'
    expect(() =>
      exigirPermissao({ usuarioId: 'u4', papeis: [atribuicao] }, acao, escopo),
    ).not.toThrow()
    expect(() => exigirPermissao(admin, 'usuarios.gerenciar')).not.toThrow()
  })

  test('sujeito com múltiplos papéis exige ação e cliente no mesmo papel', () => {
    const multiPapel: Sujeito = {
      usuarioId: 'u5',
      papeis: [
        { papel: 'TESTADOR', clienteId: null },
        { papel: 'APROVADOR', clienteId: 'acme' },
      ],
    }

    expect(autorizar(multiPapel, 'homologacao.aprovar', { clienteId: 'beta' })).toBe(false)
    expect(autorizar(multiPapel, 'homologacao.aprovar', { clienteId: 'acme' })).toBe(true)
    expect(autorizar(multiPapel, 'homologacao.comentar', { clienteId: 'beta' })).toBe(true)
    expect(autorizar(multiPapel, 'publicacao.autorizar', { clienteId: 'acme' })).toBe(false)
  })

  test('admin com clienteId não nulo autoriza qualquer ação com ou sem escopo', () => {
    const adminRestrito: Sujeito = {
      usuarioId: 'u6',
      papeis: [{ papel: 'ADMIN', clienteId: 'acme' }],
    }

    expect(autorizar(adminRestrito, 'homologacao.aprovar', { clienteId: 'beta' })).toBe(true)
    expect(autorizar(adminRestrito, 'usuarios.gerenciar')).toBe(true)
  })
  test('homologacao.disponibilizar: ADMIN permitido com cliente; APROVADOR e TESTADOR do mesmo cliente negados; está em ACOES_COM_CLIENTE_OBRIGATORIO', () => {
    const admin: Sujeito = {
      usuarioId: 'u-admin',
      papeis: [{ papel: 'ADMIN', clienteId: null }],
    }
    const aprovador: Sujeito = {
      usuarioId: 'u-aprovador',
      papeis: [{ papel: 'APROVADOR', clienteId: 'acme' }],
    }
    const testador: Sujeito = {
      usuarioId: 'u-testador',
      papeis: [{ papel: 'TESTADOR', clienteId: 'acme' }],
    }
    expect(autorizar(admin, 'homologacao.disponibilizar', { clienteId: 'acme' })).toBe(true)
    expect(autorizar(aprovador, 'homologacao.disponibilizar', { clienteId: 'acme' })).toBe(false)
    expect(autorizar(testador, 'homologacao.disponibilizar', { clienteId: 'acme' })).toBe(false)
    expect(ACOES_COM_CLIENTE_OBRIGATORIO).toContain('homologacao.disponibilizar')
  })

  test('autorizar: homologacao.triar só para ADMIN; APROVADOR e TESTADOR com ou sem cliente → false; sem clienteId continua true para ADMIN', () => {
    const admin: Sujeito = { usuarioId: 'u-admin', papeis: [{ papel: 'ADMIN', clienteId: null }] }
    const aprovador: Sujeito = {
      usuarioId: 'u-aprovador',
      papeis: [{ papel: 'APROVADOR', clienteId: 'acme' }],
    }
    const testador: Sujeito = {
      usuarioId: 'u-testador',
      papeis: [{ papel: 'TESTADOR', clienteId: null }],
    }
    expect(autorizar(admin, 'homologacao.triar')).toBe(true)
    expect(autorizar(admin, 'homologacao.triar', { clienteId: 'acme' })).toBe(true)
    for (const s of [aprovador, testador]) {
      expect(autorizar(s, 'homologacao.triar')).toBe(false)
      expect(autorizar(s, 'homologacao.triar', { clienteId: 'acme' })).toBe(false)
    }
    expect(TODAS_AS_ACOES).toContain('homologacao.triar')
    expect(ACOES_COM_CLIENTE_OBRIGATORIO).not.toContain('homologacao.triar')
  })

  test('infraestrutura.ler e infraestrutura.gerenciar: só ADMIN; APROVADOR e TESTADOR, escopados ou com clienteId null, recusados com e sem cliente', () => {
    const aprovadorGlobal: Sujeito = {
      usuarioId: 'u-aprovador-global',
      papeis: [{ papel: 'APROVADOR', clienteId: null }],
    }
    expect(autorizar(admin, 'infraestrutura.ler')).toBe(true)
    expect(autorizar(admin, 'infraestrutura.gerenciar')).toBe(true)
    expect(autorizar(aprovadorAcme, 'infraestrutura.ler')).toBe(false)
    expect(autorizar(testadorGlobal, 'infraestrutura.gerenciar')).toBe(false)
    expect(autorizar(testadorGlobal, 'infraestrutura.ler', { clienteId: 'acme' })).toBe(false)
    for (const s of [aprovadorAcme, aprovadorGlobal, testadorGlobal]) {
      for (const acao of ['infraestrutura.ler', 'infraestrutura.gerenciar'] as const) {
        expect(autorizar(s, acao)).toBe(false)
        expect(autorizar(s, acao, { clienteId: 'acme' })).toBe(false)
      }
    }
    for (const acao of ['infraestrutura.ler', 'infraestrutura.gerenciar'] as const) {
      expect(TODAS_AS_ACOES).toContain(acao)
      expect(ACOES_COM_CLIENTE_OBRIGATORIO).not.toContain(acao)
    }
  })
  test('desenvolvimento.ler: ADMIN sim; APROVADOR global e TESTADOR escopado não; não exige cliente', () => {
    const aprovadorGlobal: Sujeito = {
      usuarioId: 'u-aprovador-global',
      papeis: [{ papel: 'APROVADOR', clienteId: null }],
    }
    const testadorAcme: Sujeito = {
      usuarioId: 'u-testador-acme',
      papeis: [{ papel: 'TESTADOR', clienteId: 'acme' }],
    }
    expect(autorizar(admin, 'desenvolvimento.ler')).toBe(true)
    expect(autorizar(admin, 'desenvolvimento.ler', { clienteId: 'acme' })).toBe(true)
    for (const s of [aprovadorGlobal, testadorAcme, aprovadorAcme, testadorGlobal]) {
      expect(autorizar(s, 'desenvolvimento.ler')).toBe(false)
      expect(autorizar(s, 'desenvolvimento.ler', { clienteId: 'acme' })).toBe(false)
    }
    expect(TODAS_AS_ACOES).toContain('desenvolvimento.ler')
    expect(PERMISSOES.APROVADOR).not.toContain('desenvolvimento.ler')
    expect(PERMISSOES.TESTADOR).not.toContain('desenvolvimento.ler')
    expect(ACOES_COM_CLIENTE_OBRIGATORIO).not.toContain('desenvolvimento.ler')
  })

  test('conhecimento: admin tudo; aprovador e testador só ler, no próprio cliente; leitor nada', () => {
    for (const acao of [
      'conhecimento.ler',
      'conhecimento.curar',
      'conhecimento.importar',
    ] as const) {
      expect(autorizar(admin, acao)).toBe(true)
      expect(PERMISSOES.LEITOR).not.toContain(acao)
    }
    expect(autorizar(aprovadorAcme, 'conhecimento.ler', { clienteId: 'acme' })).toBe(true)
    expect(autorizar(aprovadorAcme, 'conhecimento.ler', { clienteId: 'outro' })).toBe(false)
    expect(autorizar(aprovadorAcme, 'conhecimento.ler')).toBe(true)
    expect(autorizar(aprovadorAcme, 'conhecimento.curar', { clienteId: 'acme' })).toBe(false)
    expect(autorizar(testadorGlobal, 'conhecimento.ler')).toBe(true)
    expect(autorizar(testadorGlobal, 'conhecimento.importar')).toBe(false)
  })
})

describe('modo consulta (D101)', () => {
  afterEach(() => vi.unstubAllEnvs())

  const passa = (acao: Acao) => {
    try {
      exigirPermissao(admin, acao)
      return true
    } catch (erro) {
      expect(erro).toBeInstanceOf(ErroDeModoConsulta)
      return false
    }
  }

  test('ligado, só passam as leituras e os sistemas conectados', () => {
    vi.stubEnv('FLOW_MODO_CONSULTA', '1')
    expect(TODAS_AS_ACOES.filter(passa)).toEqual([
      'sistemas.gerenciar',
      ...TODAS_AS_ACOES.filter((a) => a.endsWith('.ler')),
    ])
  })

  test('desligado, tudo passa como antes', () => {
    vi.stubEnv('FLOW_MODO_CONSULTA', '')
    expect(TODAS_AS_ACOES.every(passa)).toBe(true)
  })

  test('ligado, quem gerencia ainda vê, e quem não pode continua sem poder', () => {
    vi.stubEnv('FLOW_MODO_CONSULTA', '1')
    expect(() => exigirPermissaoParaVer(admin, 'usuarios.gerenciar')).not.toThrow()
    expect(() => exigirPermissaoParaVer(testadorGlobal, 'usuarios.gerenciar')).toThrow(
      ErroDeAutorizacao,
    )
    expect(() => exigirPermissao(testadorGlobal, 'usuarios.gerenciar')).toThrow(ErroDeAutorizacao)
  })
})
