import { describe, expect, it } from 'vitest'
import type { ContaLigada } from '@/modules/fabrica-operacao/roteamento'
import {
  atendenteNoAr,
  ideiaNaSessao,
  podeContinuarNaSessao,
  siteParaAbrir,
  configuracaoAberta,
  contasDoTurno,
  descricaoDaIdeia,
  ehOrigemExterna,
  ehPedidoDoCliente,
  escopoPadrao,
  escopoPermitido,
  esperaDaConversa,
  podeVerIdeia,
  lerEscopo,
  executorDoParceiro,
  lerParceiro,
  limitesDoExecutor,
  rotuloDoParceiro,
  nivelDaTela,
  nivelDoBanco,
  parceirosDaTela,
  podeLerOEscopoMarcado,
  podeConsolidar,
  podeLevarAoEstudio,
  textoDaIdeiaDaDemanda,
  projetoServeAoEscopo,
  resumoDaIdeia,
  vezDoDesenho,
  vezDoTurnoDoEstudio,
  type EscopoDaIdeia,
  type FotoDaIdeia,
  type PedidoDeLeitura,
} from './model'

const AGORA = new Date('2026-11-30T12:00:00.000Z')
const antes = (min: number) => new Date(AGORA.getTime() - min * 60_000)
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

const CLAUDE: ContaLigada = {
  chave: 'fabrica',
  executor: 'claude',
  tipo: 'assinatura',
  ordem: 1,
  modeloPadrao: 'sonnet',
  modelos: ['opus', 'sonnet', 'haiku'],
}
const CODEX: ContaLigada = {
  chave: 'fabrica-codex',
  executor: 'codex',
  tipo: 'assinatura',
  ordem: 3,
  modeloPadrao: 'gpt-6.2-sol',
  modelos: ['gpt-6.2-sol', 'gpt-6.2-astra'],
}
const AGY: ContaLigada = {
  chave: 'fabrica-agy',
  executor: 'agy',
  tipo: 'assinatura',
  ordem: 4,
  modeloPadrao: 'gemini-4-neon-high',
  modelos: ['gemini-4-neon-high'],
}

describe('lerParceiro', () => {
  it('claude:opus e claude:sonnet são da primeira conta Claude ligada', () => {
    expect(lerParceiro('claude:opus', [CLAUDE])).toEqual({
      executor: 'claude',
      conta: 'fabrica',
      modelo: 'opus',
    })
    expect(lerParceiro('claude:sonnet', [CLAUDE])).toEqual({
      executor: 'claude',
      conta: 'fabrica',
      modelo: 'sonnet',
    })
  })
  it('lerParceiro aceita codex:gpt-6.2-sol com a conta ligada', () => {
    expect(lerParceiro('codex:gpt-6.2-sol', [CLAUDE, CODEX])).toEqual({
      executor: 'codex',
      conta: 'fabrica-codex',
      modelo: 'gpt-6.2-sol',
    })
  })
  it('lerParceiro recusa agy sem conta ligada', () => {
    expect(lerParceiro('agy:gemini-4-neon-high', [CLAUDE, CODEX])).toBeNull()
    expect(lerParceiro('agy:gemini-4-neon-high', [CLAUDE, AGY])).not.toBeNull()
  })
  it('valor fora do formato ou modelo fora da conta → null', () => {
    expect(lerParceiro('codex:gpt', [CODEX])).toBeNull()
    expect(lerParceiro('antigravity:gemini', [AGY])).toBeNull()
    expect(lerParceiro('claude:opus', [])).toBeNull()
    expect(lerParceiro('', [CLAUDE])).toBeNull()
  })
})

describe('contasDoTurno (fila de contas)', () => {
  // a chave de API com ordem menor que a da assinatura: sem fila, nunca a conta prevista
  const API: ContaLigada = { ...CLAUDE, chave: 'fabrica-api', tipo: 'api', ordem: 0 }
  const ligadas = [API, CLAUDE, CODEX]
  const ideia = (o: { filaDeContas?: string[]; modeloEscolhido?: string | null } = {}) => ({
    filaDeContas: [],
    modeloEscolhido: null,
    parceiro: 'claude:opus',
    ...o,
  })

  it('sem fila: só as contas de assinatura; a prevista do parceiro é a assinatura', () => {
    const r = contasDoTurno('claude:opus', ideia(), ligadas)
    expect(r).toEqual({ contas: [CLAUDE, CODEX], pelaFila: false })
    expect(lerParceiro('claude:opus', r.contas)?.conta).toBe('fabrica')
  })

  it('fila do executor do turno: todas as ligadas e a fila vale', () => {
    expect(
      contasDoTurno('claude:opus', ideia({ filaDeContas: ['fabrica', 'fabrica-api'] }), ligadas),
    ).toEqual({ contas: ligadas, pelaFila: true })
  })

  it('a fila é do executor de modeloEscolhido; sem ele, do parceiro', () => {
    const fila = { filaDeContas: ['fabrica-codex'], modeloEscolhido: 'codex:gpt-6.2-sol' }
    // o parceiro Claude conversa fora da fila do Codex
    expect(contasDoTurno('claude:opus', ideia(fila), ligadas)).toEqual({
      contas: [CLAUDE, CODEX],
      pelaFila: false,
    })
    // o especialista do Codex usa a fila
    expect(contasDoTurno('codex:gpt-6.2-astra', ideia(fila), ligadas).pelaFila).toBe(true)
    // especialista de outro executor que o parceiro (sem modeloEscolhido): fora da fila
    expect(
      contasDoTurno('codex:gpt-6.2-sol', ideia({ filaDeContas: ['fabrica'] }), ligadas).pelaFila,
    ).toBe(false)
  })
})

describe('limitesDoExecutor', () => {
  it('web só com Claude; desenho com Claude e Codex', () => {
    expect(limitesDoExecutor('claude')).toEqual({ web: true, desenho: true })
    expect(limitesDoExecutor('codex')).toEqual({ web: false, desenho: true })
    expect(limitesDoExecutor('agy')).toEqual({ web: false, desenho: false })
  })
  it('executor do valor guardado na ideia', () => {
    expect(executorDoParceiro('codex:gpt-6.2-sol')).toBe('codex')
    expect(executorDoParceiro('agy:gemini-4-neon-high')).toBe('agy')
    expect(executorDoParceiro('claude:opus')).toBe('claude')
    expect(executorDoParceiro('lixo')).toBeNull()
  })
})

describe('rotuloDoParceiro', () => {
  it('Claude, Codex e Antigravity pelo nome do modelo; valor estranho como veio', () => {
    expect(rotuloDoParceiro('claude:opus')).toBe('Claude · Opus')
    expect(rotuloDoParceiro('codex:gpt-6.2-sol')).toBe('Codex · GPT-6.2 Sol')
    expect(rotuloDoParceiro('agy:gemini-4-neon-high')).toBe('Antigravity · Gemini 4 Neon')
    expect(rotuloDoParceiro('xyz')).toBe('xyz')
  })
})

describe('escopoPadrao', () => {
  it('marca o cliente e o projeto informados, sem padrões', () => {
    expect(escopoPadrao({ clienteId: 'c1', projetoId: 'p1' })).toEqual({
      conversa: true,
      clientes: ['c1'],
      projetos: ['p1'],
      padroes: false,
    })
    expect(escopoPadrao({ clienteId: null, projetoId: null })).toEqual({
      conversa: true,
      clientes: [],
      projetos: [],
      padroes: false,
    })
  })
})

describe('escopoPermitido', () => {
  const escopo = (e: Partial<EscopoDaIdeia> = {}): EscopoDaIdeia => ({
    conversa: true,
    clientes: ['c1'],
    projetos: ['p1'],
    padroes: false,
    ...e,
  })
  const ideia = (e: Partial<EscopoDaIdeia> = {}) => ({ id: 'i1', escopo: escopo(e) })
  const item = (
    e: Partial<Extract<PedidoDeLeitura, { tipo: 'conhecimento' }>> = {},
  ): PedidoDeLeitura => ({
    tipo: 'conhecimento',
    ideiaId: null,
    clienteId: null,
    projetoId: null,
    clientesDoProjeto: [],
    ...e,
  })

  it('fonte de outra ideia → false', () => {
    expect(escopoPermitido(ideia(), item({ ideiaId: 'i2' }))).toBe(false)
  })
  it('fonte da própria ideia → true', () => {
    expect(escopoPermitido(ideia(), item({ ideiaId: 'i1' }))).toBe(true)
  })
  it('item da empresa sem padrões → false; com padrões → true', () => {
    expect(escopoPermitido(ideia(), item())).toBe(false)
    expect(escopoPermitido(ideia({ padroes: true }), item())).toBe(true)
  })
  it('item do cliente marcado → true', () => {
    expect(escopoPermitido(ideia(), item({ clienteId: 'c1' }))).toBe(true)
  })
  it('item de cliente não marcado → false', () => {
    expect(escopoPermitido(ideia(), item({ clienteId: 'c2' }))).toBe(false)
  })
  it('item de projeto marcado → true', () => {
    expect(escopoPermitido(ideia(), item({ projetoId: 'p1', clientesDoProjeto: ['c9'] }))).toBe(
      true,
    )
  })
  it('item de projeto marcado com clienteId de cliente não marcado → true (o projeto marcado libera)', () => {
    expect(
      escopoPermitido(
        ideia(),
        item({ clienteId: 'c2', projetoId: 'p1', clientesDoProjeto: ['c2'] }),
      ),
    ).toBe(true)
  })
  it('item de projeto não marcado cujo único cliente está marcado → true', () => {
    expect(escopoPermitido(ideia(), item({ projetoId: 'p2', clientesDoProjeto: ['c1'] }))).toBe(
      true,
    )
  })
  it('item de projeto com dois clientes e só um marcado → false', () => {
    expect(
      escopoPermitido(ideia(), item({ projetoId: 'p2', clientesDoProjeto: ['c1', 'c2'] })),
    ).toBe(false)
  })
  it('item de projeto não marcado e sem cliente → false', () => {
    expect(escopoPermitido(ideia(), item({ projetoId: 'p2', clientesDoProjeto: [] }))).toBe(false)
  })
  it('item com cliente marcado e projeto de outro cliente → false', () => {
    expect(
      escopoPermitido(
        ideia(),
        item({ clienteId: 'c1', projetoId: 'p2', clientesDoProjeto: ['c2'] }),
      ),
    ).toBe(false)
  })
  it('demanda de projeto não marcado → false, mesmo com o cliente marcado', () => {
    expect(escopoPermitido(ideia(), { tipo: 'demanda', projetoId: 'p2' })).toBe(false)
  })
  it('demanda de projeto marcado → true', () => {
    expect(escopoPermitido(ideia(), { tipo: 'demanda', projetoId: 'p1' })).toBe(true)
  })
  it('projeto marcado → true; não marcado → false', () => {
    expect(escopoPermitido(ideia(), { tipo: 'projeto', projetoId: 'p1' })).toBe(true)
    expect(escopoPermitido(ideia(), { tipo: 'projeto', projetoId: 'p2' })).toBe(false)
  })
})

describe('vezDoTurnoDoEstudio', () => {
  const foto = (f: Partial<FotoDaIdeia> = {}): FotoDaIdeia => ({
    estado: 'explorando',
    autonomia: 'assistido',
    turnoEmCurso: false,
    donoNaoLido: false,
    aguardandoTranscricao: false,
    transcricaoChegou: false,
    perguntaAberta: false,
    ultimaRespostaPediuContinuar: false,
    turnosSemODono: 0,
    ultimoTurno: null,
    falhasSeguidas: 0,
    ultimoAvisoEm: null,
    naSessao: false,
    ...f,
  })

  it('ideia na sessão ao vivo → null (o atendente responde; a fila fica de reserva)', () => {
    expect(vezDoTurnoDoEstudio(foto({ naSessao: true, donoNaoLido: true }), AGORA)).toBeNull()
    expect(
      vezDoTurnoDoEstudio(
        foto({ naSessao: true, ultimaRespostaPediuContinuar: true, autonomia: 'autonomo' }),
        AGORA,
      ),
    ).toBeNull()
  })

  it('rascunho → null', () => {
    expect(vezDoTurnoDoEstudio(foto({ estado: 'rascunho', donoNaoLido: true }), AGORA)).toBeNull()
  })
  it('consolidada ou arquivada → null', () => {
    expect(
      vezDoTurnoDoEstudio(foto({ estado: 'consolidada', donoNaoLido: true }), AGORA),
    ).toBeNull()
    expect(vezDoTurnoDoEstudio(foto({ estado: 'arquivada', donoNaoLido: true }), AGORA)).toBeNull()
  })
  it('turno em curso → null', () => {
    expect(vezDoTurnoDoEstudio(foto({ turnoEmCurso: true, donoNaoLido: true }), AGORA)).toBeNull()
  })
  it('3 falhas seguidas → avisar_dono uma vez', () => {
    const ultimoTurno = { falhou: true, em: antes(5), tentarDepoisDe: antes(1) }
    expect(
      vezDoTurnoDoEstudio(foto({ falhasSeguidas: 3, ultimoTurno, donoNaoLido: true }), AGORA),
    ).toEqual({
      tipo: 'avisar_dono',
      texto:
        'Não consegui continuar: o parceiro falhou três vezes seguidas. Escreva aqui para eu tentar de novo.',
    })
    expect(
      vezDoTurnoDoEstudio(
        foto({ falhasSeguidas: 3, ultimoTurno, donoNaoLido: true, ultimoAvisoEm: antes(4) }),
        AGORA,
      ),
    ).toBeNull()
  })
  it('falhou com tentarDepoisDe no futuro → null', () => {
    expect(
      vezDoTurnoDoEstudio(
        foto({
          donoNaoLido: true,
          falhasSeguidas: 1,
          ultimoTurno: { falhou: true, em: antes(1), tentarDepoisDe: depois(2) },
        }),
        AGORA,
      ),
    ).toBeNull()
  })
  it('falhou com tentarDepoisDe no passado volta a conversar', () => {
    expect(
      vezDoTurnoDoEstudio(
        foto({
          donoNaoLido: true,
          falhasSeguidas: 1,
          ultimoTurno: { falhou: true, em: antes(5), tentarDepoisDe: antes(1) },
        }),
        AGORA,
      ),
    ).toEqual({ tipo: 'conversar', motivo: 'mensagem' })
  })
  it('mensagem do dono não lida → conversar/mensagem', () => {
    expect(vezDoTurnoDoEstudio(foto({ donoNaoLido: true }), AGORA)).toEqual({
      tipo: 'conversar',
      motivo: 'mensagem',
    })
  })
  it('não lida esperando transcrição → null', () => {
    expect(
      vezDoTurnoDoEstudio(foto({ donoNaoLido: true, aguardandoTranscricao: true }), AGORA),
    ).toBeNull()
  })
  it('transcrição de áudio longo que chegou depois do último turno → continuar, em qualquer autonomia', () => {
    for (const autonomia of ['colaborativo', 'assistido', 'autonomo'] as const) {
      expect(
        vezDoTurnoDoEstudio(
          foto({ autonomia, transcricaoChegou: true, perguntaAberta: true }),
          AGORA,
        ),
      ).toEqual({ tipo: 'conversar', motivo: 'continuar' })
    }
  })
  it('transcrição chegou mas há turno em curso → null', () => {
    expect(
      vezDoTurnoDoEstudio(foto({ transcricaoChegou: true, turnoEmCurso: true }), AGORA),
    ).toBeNull()
  })
  it('pergunta aberta sem resposta → null', () => {
    expect(
      vezDoTurnoDoEstudio(
        foto({ perguntaAberta: true, ultimaRespostaPediuContinuar: true }),
        AGORA,
      ),
    ).toBeNull()
  })
  it('colaborativo com continuar → null', () => {
    expect(
      vezDoTurnoDoEstudio(
        foto({ autonomia: 'colaborativo', ultimaRespostaPediuContinuar: true }),
        AGORA,
      ),
    ).toBeNull()
  })
  it('assistido com continuar e 1 sem o dono → conversar/continuar; com 2 → null', () => {
    expect(
      vezDoTurnoDoEstudio(foto({ ultimaRespostaPediuContinuar: true, turnosSemODono: 1 }), AGORA),
    ).toEqual({ tipo: 'conversar', motivo: 'continuar' })
    expect(
      vezDoTurnoDoEstudio(foto({ ultimaRespostaPediuContinuar: true, turnosSemODono: 2 }), AGORA),
    ).toBeNull()
  })
  it('autônomo com 5 → continuar; com 6 → null', () => {
    const autonomo = { autonomia: 'autonomo' as const, ultimaRespostaPediuContinuar: true }
    expect(vezDoTurnoDoEstudio(foto({ ...autonomo, turnosSemODono: 5 }), AGORA)).toEqual({
      tipo: 'conversar',
      motivo: 'continuar',
    })
    expect(vezDoTurnoDoEstudio(foto({ ...autonomo, turnosSemODono: 6 }), AGORA)).toBeNull()
  })
  it('autônomo com pergunta aberta e continuar → null (para na dúvida de produto)', () => {
    expect(
      vezDoTurnoDoEstudio(
        foto({
          autonomia: 'autonomo',
          ultimaRespostaPediuContinuar: true,
          perguntaAberta: true,
          turnosSemODono: 0,
        }),
        AGORA,
      ),
    ).toBeNull()
  })
  it('sem nada para fazer → null', () => {
    expect(vezDoTurnoDoEstudio(foto(), AGORA)).toBeNull()
  })
})

describe('vezDoDesenho', () => {
  const pedido = { id: 'p1', criadoEm: antes(5) }
  const f = (o: Partial<Parameters<typeof vezDoDesenho>[0]> = {}) => ({
    ideiaExplorando: true,
    turnoEmCurso: false,
    pedidoAberto: pedido,
    ultimoTurno: null,
    falhasSeguidas: 0,
    ...o,
  })
  it('pedido aberto e nada em curso → desenhar', () => {
    expect(vezDoDesenho(f(), AGORA)).toEqual({ tipo: 'desenhar', pedidoId: 'p1' })
  })
  it('sem pedido aberto → null', () => {
    expect(vezDoDesenho(f({ pedidoAberto: null }), AGORA)).toBeNull()
  })
  it('turno em curso → null', () => {
    expect(vezDoDesenho(f({ turnoEmCurso: true }), AGORA)).toBeNull()
  })
  it('ideia fora de explorando → null', () => {
    expect(vezDoDesenho(f({ ideiaExplorando: false }), AGORA)).toBeNull()
  })
  it('3 falhas seguidas → null (o aviso é o do conversar)', () => {
    expect(vezDoDesenho(f({ falhasSeguidas: 3 }), AGORA)).toBeNull()
  })
  it('falha recente espera o recuo; depois do recuo tenta de novo', () => {
    const ultimoTurno = { falhou: true, em: antes(1), tentarDepoisDe: depois(2) }
    expect(vezDoDesenho(f({ ultimoTurno, falhasSeguidas: 1 }), AGORA)).toBeNull()
    expect(vezDoDesenho(f({ ultimoTurno, falhasSeguidas: 1 }), depois(3))).toEqual({
      tipo: 'desenhar',
      pedidoId: 'p1',
    })
  })
})

describe('podeConsolidar', () => {
  const base = {
    estado: 'explorando' as const,
    turnoEmCurso: false,
    mensagensDoDono: 3,
    pendenciasQueBloqueiam: 0,
    projeto: { motorPadrao: 'v2' },
  }
  it('explorando, projeto v2, sem bloqueio → ok', () => {
    expect(podeConsolidar(base)).toEqual({ ok: true })
  })
  it('sem projeto', () => {
    expect(podeConsolidar({ ...base, projeto: null })).toEqual({
      ok: false,
      motivo: 'Escolha o projeto onde a demanda vai nascer.',
    })
  })
  it('projeto legado', () => {
    expect(podeConsolidar({ ...base, projeto: { motorPadrao: 'legado' } })).toEqual({
      ok: false,
      motivo: 'Este projeto ainda usa o motor antigo; mude o motor do projeto para consolidar.',
    })
  })
  it('pendência que bloqueia', () => {
    expect(podeConsolidar({ ...base, pendenciasQueBloqueiam: 1 })).toEqual({
      ok: false,
      motivo: 'Responda o que está esperando você antes de consolidar.',
    })
  })
  it('turno em curso', () => {
    expect(podeConsolidar({ ...base, turnoEmCurso: true })).toEqual({
      ok: false,
      motivo: 'Espere o parceiro terminar a resposta.',
    })
  })
  it('nenhuma mensagem do dono', () => {
    expect(podeConsolidar({ ...base, mensagensDoDono: 0 })).toEqual({
      ok: false,
      motivo: 'Converse um pouco antes de consolidar.',
    })
  })
  it('consolidada', () => {
    expect(podeConsolidar({ ...base, estado: 'consolidada' })).toEqual({
      ok: false,
      motivo: 'Esta ideia já virou demanda.',
    })
  })
})

describe('resumoDaIdeia', () => {
  const base = {
    estado: 'explorando' as const,
    turnoEmCurso: false,
    perguntaAberta: false,
    pendenciasAbertas: 0,
    decisoesAprovadas: 0,
    atualizadaEm: antes(10),
  }
  it('pendências → selo "2 pendências" tom atencao', () => {
    expect(resumoDaIdeia({ ...base, pendenciasAbertas: 2 }, AGORA).selo).toEqual({
      texto: '2 pendências',
      tom: 'atencao',
    })
    expect(resumoDaIdeia({ ...base, pendenciasAbertas: 1 }, AGORA).selo.texto).toBe('1 pendência')
  })
  it('turno em curso → "Parceiro respondendo" execucao', () => {
    expect(
      resumoDaIdeia({ ...base, turnoEmCurso: true, pendenciasAbertas: 2 }, AGORA).selo,
    ).toEqual({ texto: 'Parceiro respondendo', tom: 'execucao' })
  })
  it('pergunta aberta → "Espera você" atencao', () => {
    expect(resumoDaIdeia({ ...base, perguntaAberta: true }, AGORA).selo).toEqual({
      texto: 'Espera você',
      tom: 'atencao',
    })
  })
  it('sem atividade há 3 dias → "Parada" neutro', () => {
    expect(resumoDaIdeia({ ...base, atualizadaEm: antes(3 * 24 * 60) }, AGORA).selo).toEqual({
      texto: 'Parada',
      tom: 'neutro',
    })
  })
  it('linha: "Só conversa, nada decidido" com 0 decisões, "4 decisões aprovadas" com 4', () => {
    expect(resumoDaIdeia(base, AGORA).linha).toBe('Só conversa, nada decidido')
    expect(resumoDaIdeia({ ...base, decisoesAprovadas: 4 }, AGORA).linha).toBe(
      '4 decisões aprovadas',
    )
    expect(resumoDaIdeia({ ...base, decisoesAprovadas: 1 }, AGORA).linha).toBe('1 decisão aprovada')
  })
})

describe('esperaDaConversa', () => {
  const ocupando = { rotulo: 'Etapa X', desde: antes(12) }
  it('turno em curso → "O parceiro está pensando…"', () => {
    expect(
      esperaDaConversa({ vezDoParceiro: true, turnoEmCurso: true, ocupando: null }, AGORA),
    ).toBe('O parceiro está pensando…')
  })
  it('vez do parceiro, Fábrica ocupada com previsão', () => {
    expect(
      esperaDaConversa(
        {
          vezDoParceiro: true,
          turnoEmCurso: false,
          ocupando: { ...ocupando, previsaoMs: 20 * 60_000 },
        },
        AGORA,
      ),
    ).toBe('Na fila: a Fábrica termina Etapa X em ~8 min.')
  })
  it('previsão estourada mostra há quanto tempo, não fica em ~1 min', () => {
    expect(
      esperaDaConversa(
        {
          vezDoParceiro: true,
          turnoEmCurso: false,
          ocupando: { ...ocupando, previsaoMs: 5 * 60_000 },
        },
        AGORA,
      ),
    ).toBe('Na fila: a Fábrica está em Etapa X há 12 min.')
  })
  it('vez do parceiro, Fábrica ocupada sem previsão', () => {
    expect(
      esperaDaConversa(
        { vezDoParceiro: true, turnoEmCurso: false, ocupando: { ...ocupando, previsaoMs: null } },
        AGORA,
      ),
    ).toBe('Na fila: a Fábrica está em Etapa X há 12 min.')
  })
  it('vez do parceiro e nada ocupando', () => {
    expect(
      esperaDaConversa({ vezDoParceiro: true, turnoEmCurso: false, ocupando: null }, AGORA),
    ).toBe('Na fila, começa em instantes.')
  })
  it('vez do dono → null', () => {
    expect(
      esperaDaConversa(
        {
          vezDoParceiro: false,
          turnoEmCurso: false,
          ocupando: { ...ocupando, previsaoMs: null },
        },
        AGORA,
      ),
    ).toBeNull()
  })
})

describe('descricaoDaIdeia', () => {
  it('começa por "Decisões aprovadas no Estúdio:" e lista o painel', () => {
    const d = descricaoDaIdeia({
      decisoes: ['Agenda por sala'],
      pendencias: ['Quantas salas?'],
      materiais: ['Agenda de exemplo'],
    })
    expect(d.startsWith('Decisões aprovadas no Estúdio:')).toBe(true)
    expect(d).toContain('- Agenda por sala')
    expect(d).toContain('- Quantas salas?')
    expect(d).toContain('- Agenda de exemplo')
  })
  it('corta em 4000', () => {
    const d = descricaoDaIdeia({
      decisoes: Array.from({ length: 100 }, (_, i) => `Decisão ${i} ${'x'.repeat(80)}`),
      pendencias: [],
      materiais: [],
    })
    expect(d.length).toBeLessThanOrEqual(4000)
    expect(d.startsWith('Decisões aprovadas no Estúdio:')).toBe(true)
  })
})

describe('podeVerIdeia', () => {
  const restrito = { global: false as const, clientes: ['c1'], projetos: ['p1'] }
  it('leitor global vê qualquer ideia, inclusive sem cliente nem projeto', () => {
    expect(podeVerIdeia({ clienteId: null, projetoId: null }, { global: true })).toBe(true)
    expect(podeVerIdeia({ clienteId: 'c2', projetoId: 'p2' }, { global: true })).toBe(true)
  })
  it('leitor restrito vê a ideia do seu cliente ou do projeto do seu cliente', () => {
    expect(podeVerIdeia({ clienteId: 'c1', projetoId: null }, restrito)).toBe(true)
    expect(podeVerIdeia({ clienteId: null, projetoId: 'p1' }, restrito)).toBe(true)
    expect(podeVerIdeia({ clienteId: 'c1', projetoId: 'p1' }, restrito)).toBe(true)
  })
  it('leitor restrito não vê ideia de outro cliente ou projeto', () => {
    expect(podeVerIdeia({ clienteId: 'c2', projetoId: null }, restrito)).toBe(false)
    expect(podeVerIdeia({ clienteId: null, projetoId: 'p2' }, restrito)).toBe(false)
    expect(podeVerIdeia({ clienteId: 'c1', projetoId: 'p2' }, restrito)).toBe(false)
  })
  it('leitor restrito não vê ideia sem cliente nem projeto', () => {
    expect(podeVerIdeia({ clienteId: null, projetoId: null }, restrito)).toBe(false)
  })
})

describe('parceirosDaTela', () => {
  it('só Claude ligado: Opus e Sonnet ligados; Codex e Antigravity desligados com o aviso de Contas e cotas', () => {
    expect(parceirosDaTela([CLAUDE])).toEqual([
      {
        valor: 'claude:opus',
        rotulo: 'Claude Code · Opus',
        ajuda: 'Assinatura principal. O mais cuidadoso.',
        ligado: true,
      },
      {
        valor: 'claude:sonnet',
        rotulo: 'Claude Code · Sonnet',
        ajuda: 'Mais rápido, gasta menos cota.',
        ligado: true,
      },
      {
        valor: 'codex',
        rotulo: 'Codex · GPT',
        ajuda: 'Conta desligada em Contas e cotas.',
        ligado: false,
      },
      {
        valor: 'agy',
        rotulo: 'Antigravity · Gemini',
        ajuda: 'Conta desligada em Contas e cotas.',
        ligado: false,
      },
    ])
  })
  it('parceirosDaTela não tem mais codex:gpt nem antigravity:gemini', () => {
    const valores = parceirosDaTela([CLAUDE, CODEX, AGY]).map((p) => p.valor)
    expect(valores).not.toContain('codex:gpt')
    expect(valores).not.toContain('antigravity:gemini')
  })
  it('com as contas ligadas, um cartão por modelo do Codex e do Antigravity, todos válidos', () => {
    const contas = [CLAUDE, CODEX, AGY]
    const tela = parceirosDaTela(contas)
    expect(tela.slice(2)).toEqual([
      {
        valor: 'codex:gpt-6.2-sol',
        rotulo: 'Codex · GPT-6.2 Sol',
        ajuda: 'O de sempre.',
        ligado: true,
      },
      {
        valor: 'codex:gpt-6.2-astra',
        rotulo: 'Codex · GPT-6.2 Astra',
        ajuda: 'Mais forte.',
        ligado: true,
      },
      {
        valor: 'agy:gemini-4-neon-high',
        rotulo: 'Antigravity · Gemini 4 Neon',
        ajuda: 'O de sempre.',
        ligado: true,
      },
    ])
    for (const p of tela) expect(lerParceiro(p.valor, contas)).not.toBeNull()
  })
  it('a chave de API não liga parceiro: só com ela, Opus e Sonnet aparecem desligados', () => {
    const api: ContaLigada = { ...CLAUDE, chave: 'fabrica-api', tipo: 'api' }
    const tela = parceirosDaTela([api, CODEX])
    expect(tela[0]).toMatchObject({ valor: 'claude:opus', ligado: false })
    expect(tela[1]).toMatchObject({ valor: 'claude:sonnet', ligado: false })
  })
  it('sem conta Claude ligada, Opus e Sonnet aparecem desligados', () => {
    const tela = parceirosDaTela([CODEX])
    expect(tela[0]).toMatchObject({ valor: 'claude:opus', ligado: false })
    expect(tela[0]!.ajuda).toBe('Conta desligada em Contas e cotas.')
  })
})

describe('lerEscopo e nível', () => {
  it('conversa é sempre true, ids repetidos e estranhos saem', () => {
    expect(
      lerEscopo({ conversa: false, clientes: ['a', 'a', 3], projetos: 'x', padroes: 'sim' }),
    ).toEqual({ conversa: true, clientes: ['a'], projetos: [], padroes: false })
    expect(lerEscopo(null)).toEqual({ conversa: true, clientes: [], projetos: [], padroes: false })
  })

  it('nível ida e volta entre a tela e o banco', () => {
    expect(nivelDoBanco('vai_sozinho')).toBe('VAI_SOZINHO')
    expect(nivelDoBanco('aprovar_desenho')).toBe('APROVAR_DESENHO')
    expect(nivelDaTela('VAI_SOZINHO')).toBe('vai_sozinho')
    expect(nivelDaTela('PLANEJAR_COMIGO')).toBe('aprovar_desenho')
  })
})

describe('podeLerOEscopoMarcado', () => {
  const restrito = { usuarioId: 'u', papeis: [{ papel: 'APROVADOR' as const, clienteId: 'c-1' }] }
  const global = { usuarioId: 'u', papeis: [{ papel: 'APROVADOR' as const, clienteId: null }] }
  const admin = { usuarioId: 'u', papeis: [{ papel: 'ADMIN' as const, clienteId: null }] }
  const semLeitura = { usuarioId: 'u', papeis: [{ papel: 'LEITOR' as const, clienteId: null }] }

  it('cliente marcado: só o que o papel lê', () => {
    expect(podeLerOEscopoMarcado(restrito, { clientes: ['c-1'], projetos: [] })).toBe(true)
    expect(podeLerOEscopoMarcado(restrito, { clientes: ['c-1', 'c-2'], projetos: [] })).toBe(false)
    expect(podeLerOEscopoMarcado(global, { clientes: ['c-2'], projetos: [] })).toBe(true)
  })

  it('projeto marcado: todos os clientes dele', () => {
    expect(
      podeLerOEscopoMarcado(restrito, { clientes: [], projetos: [{ clientes: ['c-1'] }] }),
    ).toBe(true)
    expect(
      podeLerOEscopoMarcado(restrito, { clientes: [], projetos: [{ clientes: ['c-1', 'c-2'] }] }),
    ).toBe(false)
  })

  it('projeto sem cliente: só o leitor global', () => {
    const semCliente = { clientes: [], projetos: [{ clientes: [] }] }
    expect(podeLerOEscopoMarcado(restrito, semCliente)).toBe(false)
    expect(podeLerOEscopoMarcado(global, semCliente)).toBe(true)
    expect(podeLerOEscopoMarcado(admin, semCliente)).toBe(true)
  })

  it('sem conhecimento.ler não lê nada marcado; escopo vazio passa', () => {
    expect(podeLerOEscopoMarcado(semLeitura, { clientes: ['c-1'], projetos: [] })).toBe(false)
    expect(podeLerOEscopoMarcado(semLeitura, { clientes: [], projetos: [{ clientes: [] }] })).toBe(
      false,
    )
    expect(podeLerOEscopoMarcado(restrito, { clientes: [], projetos: [] })).toBe(true)
  })
})

describe('configuracaoAberta', () => {
  it('só rascunho e explorando abrem "Como vamos trabalhar"', () => {
    expect(configuracaoAberta('rascunho')).toBe(true)
    expect(configuracaoAberta('explorando')).toBe(true)
    expect(configuracaoAberta('consolidada')).toBe(false)
    expect(configuracaoAberta('arquivada')).toBe(false)
  })
})

describe('projetoServeAoEscopo', () => {
  it('projeto serve só se for de todos os clientes que a conversa leu', () => {
    expect(projetoServeAoEscopo({ clientes: ['a'] }, ['a', 'b'])).toBe(true)
    expect(projetoServeAoEscopo({ clientes: ['a', 'b'] }, ['a'])).toBe(false)
    expect(projetoServeAoEscopo({ clientes: ['a'] }, ['b'])).toBe(false)
    expect(projetoServeAoEscopo({ clientes: [] }, ['b'])).toBe(true)
  })
})

describe('ehPedidoDoCliente (decisão 12, pergunta 1 resolvida)', () => {
  it('ideia sem cliente e sem a chave → false', () => {
    expect(ehPedidoDoCliente({ marcadaPeloDono: false, origemExterna: null })).toBe(false)
  })
  it('ideia de um projeto de cliente sem a chave continua do dono → false', () => {
    expect(ehPedidoDoCliente({ marcadaPeloDono: false })).toBe(false)
  })
  it('marcada pelo dono como pedido do cliente → true', () => {
    expect(ehPedidoDoCliente({ marcadaPeloDono: true })).toBe(true)
  })
  it('de relato → true', () => {
    expect(ehPedidoDoCliente({ marcadaPeloDono: false, origemExterna: 'relato' })).toBe(true)
  })
  it('de ticket → true', () => {
    expect(ehPedidoDoCliente({ marcadaPeloDono: false, origemExterna: 'ticket' })).toBe(true)
  })
})

describe('ehOrigemExterna', () => {
  it('relato e ticket valem; o resto não', () => {
    expect(ehOrigemExterna('relato')).toBe(true)
    expect(ehOrigemExterna('ticket')).toBe(true)
    expect(ehOrigemExterna('email')).toBe(false)
    expect(ehOrigemExterna(null)).toBe(false)
  })
})

describe('siteParaAbrir (chip Abrir site, E17)', () => {
  it('prefere produção e só aceita host público em http(s)', () => {
    expect(
      siteParaAbrir([
        { tipo: 'DEV', url: 'https://dev.agenda.exemplo.test' },
        { tipo: 'PROD', url: 'https://agenda.exemplo.test' },
        { tipo: 'QA', url: 'https://qa.agenda.exemplo.test' },
      ]),
    ).toBe('https://agenda.exemplo.test')
    expect(
      siteParaAbrir([
        { tipo: 'DEV', url: 'https://dev.agenda.exemplo.test' },
        { tipo: 'QA', url: 'https://qa.agenda.exemplo.test' },
      ]),
    ).toBe('https://qa.agenda.exemplo.test')
  })

  it('descarta endereço interno e esquema estranho', () => {
    for (const url of [
      'http://localhost:3000',
      'http://127.0.0.1:8080',
      'http://127.4.5.6',
      'http://10.0.0.5',
      'http://172.16.0.1',
      'http://172.31.255.1',
      'http://192.168.1.20',
      'http://[::1]:3000',
      'http://oficina.local',
      'http://painel.internal',
      'https://flow.tail1234.ts.net',
      'https://FLOW.TAIL1234.TS.NET.',
      'javascript:alert(1)',
      'ftp://agenda.exemplo.test',
      'https://user:senha@agenda.exemplo.test',
      'não é url',
    ]) {
      expect(siteParaAbrir([{ tipo: 'PROD', url }]), url).toBeNull()
    }
    expect(siteParaAbrir([{ tipo: 'PROD', url: 'http://172.32.0.1' }])).toBe('http://172.32.0.1')
    expect(siteParaAbrir([{ tipo: 'PROD', url: null }])).toBeNull()
  })
})

describe('textoDaIdeiaDaDemanda', () => {
  it('junta título, descrição, objetivo e entregas da última revisão do plano', () => {
    const texto = textoDaIdeiaDaDemanda({
      titulo: 'Página Custos',
      descricao: 'Ver o custo por cliente.',
      revisao: { objetivo: 'Mostrar custos', entregas: ['Tabela', 'Filtro'] },
    })
    expect(texto).toBe(
      'Página Custos\n\nVer o custo por cliente.\n\nObjetivo: Mostrar custos\n\nEntregas:\n- Tabela\n- Filtro',
    )
  })

  it('sem descrição nem revisão, é só o título', () => {
    expect(textoDaIdeiaDaDemanda({ titulo: '  Algo  ', descricao: null, revisao: null })).toBe(
      'Algo',
    )
  })

  it('ignora objetivo vazio e entregas vazias ou que não sejam texto', () => {
    expect(
      textoDaIdeiaDaDemanda({
        titulo: 'T',
        descricao: '  ',
        revisao: { objetivo: ' ', entregas: ['', 3, 'A'] as unknown[] },
      }),
    ).toBe('T\n\nEntregas:\n- A')
  })
})

describe('podeLevarAoEstudio', () => {
  const base = { motor: 'v2', encerrada: null, entregueEm: null }
  it('vale para demanda v2 aberta e não entregue', () => {
    expect(podeLevarAoEstudio(base)).toBe(true)
  })
  it.each([
    ['legada', { motor: 'legado' }],
    ['encerrada', { encerrada: 'descartada' }],
    ['entregue', { entregueEm: new Date() }],
  ])('não vale para demanda %s', (_n, mudanca) => {
    expect(podeLevarAoEstudio({ ...base, ...mudanca })).toBe(false)
  })
})

describe('atendente da sessão ao vivo', () => {
  const ms = (n: number) => new Date(AGORA.getTime() - n)
  it('atendenteNoAr: no ar até 60 s sem pedido; null → fora', () => {
    expect(atendenteNoAr(ms(59_000), AGORA)).toBe(true)
    expect(atendenteNoAr(ms(61_000), AGORA)).toBe(false)
    expect(atendenteNoAr(null, AGORA)).toBe(false)
  })
  it('ideiaNaSessao: só Claude, com o interruptor ligado e o atendente no ar', () => {
    const ideia = { sessaoAoVivo: true, parceiro: 'claude:opus' }
    expect(ideiaNaSessao(ideia, true)).toBe(true)
    expect(ideiaNaSessao({ ...ideia, parceiro: 'codex:gpt' }, true)).toBe(false)
    expect(ideiaNaSessao({ ...ideia, sessaoAoVivo: false }, true)).toBe(false)
    expect(ideiaNaSessao(ideia, false)).toBe(false)
  })
})

describe('podeContinuarNaSessao', () => {
  const base = {
    autonomia: 'autonomo' as const,
    perguntaBloqueia: false,
    gastoUsd: 1,
    tetoUsd: 10 as number | null,
    respostasSemODono: 1,
  }
  it('assistido e colaborativo param no fim de cada resposta', () => {
    expect(podeContinuarNaSessao({ ...base, autonomia: 'assistido' })).toBe(false)
    expect(podeContinuarNaSessao({ ...base, autonomia: 'colaborativo' })).toBe(false)
  })
  it('autônomo segue até 7 respostas sem o dono; com 8 para', () => {
    expect(podeContinuarNaSessao({ ...base, respostasSemODono: 7 })).toBe(true)
    expect(podeContinuarNaSessao({ ...base, respostasSemODono: 8 })).toBe(false)
  })
  it('para em 90 % do teto de gasto', () => {
    expect(podeContinuarNaSessao({ ...base, gastoUsd: 9 })).toBe(false)
    expect(podeContinuarNaSessao({ ...base, gastoUsd: 8.99 })).toBe(true)
  })
  it('sem teto, depende só das outras condições', () => {
    expect(podeContinuarNaSessao({ ...base, tetoUsd: null, gastoUsd: 1_000 })).toBe(true)
    expect(podeContinuarNaSessao({ ...base, tetoUsd: null, respostasSemODono: 8 })).toBe(false)
  })
  it('pergunta bloqueante para', () => {
    expect(podeContinuarNaSessao({ ...base, perguntaBloqueia: true })).toBe(false)
  })
})
