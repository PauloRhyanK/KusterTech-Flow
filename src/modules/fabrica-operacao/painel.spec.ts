import { describe, expect, test } from 'vitest'
import { montarPainel, type DadosDoPainel, type EtapaNoPainel } from './painel'

const AGORA = new Date('2026-11-28T19:00:00.000Z') // 16:00 em Brasília
const minAtras = (m: number) => new Date(AGORA.getTime() - m * 60_000)
const minDepois = (m: number) => new Date(AGORA.getTime() + m * 60_000)

const etapa = (chave: string, extra: Partial<EtapaNoPainel> = {}): EtapaNoPainel => ({
  chave,
  papel: 'engenheiro',
  estado: 'pendente',
  motivo: null,
  proximaTentativaEm: null,
  execucaoDesde: null,
  ...extra,
})

const dados = (extra: Partial<DadosDoPainel> = {}): DadosDoPainel => ({
  demandas: [],
  maquinas: [],
  noArHoje: [],
  ...extra,
})

describe('situação', () => {
  test('sem nada no motor novo', () => {
    expect(montarPainel(dados(), AGORA).situacao).toEqual({
      tipo: 'vazia',
      titulo: 'Nenhuma demanda no motor novo',
      frase: 'As demandas continuam no motor atual até o piloto começar.',
    })
  })

  test('tudo andando', () => {
    const p = montarPainel(
      dados({
        demandas: [
          {
            id: 'd1',
            titulo: 'Busca',
            projeto: 'Flow',
            etapas: [etapa('a', { estado: 'executando', execucaoDesde: minAtras(6) })],
          },
        ],
      }),
      AGORA,
    )
    expect(p.situacao).toMatchObject({ tipo: 'andando', titulo: 'Tudo andando' })
  })

  test('uma ou mais travadas', () => {
    const demanda = (id: string) => ({
      id,
      titulo: id,
      projeto: 'Flow',
      etapas: [etapa('a', { estado: 'bloqueada', motivo: 'x' })],
    })
    expect(montarPainel(dados({ demandas: [demanda('d1')] }), AGORA).situacao.titulo).toBe(
      'Uma coisa travou',
    )
    expect(
      montarPainel(dados({ demandas: [demanda('d1'), demanda('d2')] }), AGORA).situacao.titulo,
    ).toBe('2 coisas travaram')
  })
})

describe('contadores', () => {
  test('trabalhando, conferindo e no ar hoje', () => {
    const p = montarPainel(
      dados({
        demandas: [
          {
            id: 'd1',
            titulo: 'Busca',
            projeto: 'Flow',
            etapas: [
              etapa('a', { estado: 'executando', execucaoDesde: minAtras(1) }),
              etapa('b', { estado: 'aguardando_gates' }),
              etapa('c', { papel: 'revisor', estado: 'executando', execucaoDesde: minAtras(1) }),
            ],
          },
        ],
        noArHoje: [{ titulo: 'Filtro' }, { titulo: 'Login' }],
      }),
      AGORA,
    )
    expect(p.contadores).toEqual({ trabalhando: 1, conferindo: 2, noArHoje: 2 })
  })
})

describe('travadas', () => {
  test('em recuo mostra a hora da próxima tentativa em Brasília; bloqueada pede atenção', () => {
    const p = montarPainel(
      dados({
        demandas: [
          {
            id: 'd1',
            titulo: 'Aviso de versão',
            projeto: 'Flow',
            etapas: [
              etapa('rodape', {
                motivo: 'o teste não instala',
                proximaTentativaEm: minDepois(40),
              }),
            ],
          },
          {
            id: 'd2',
            titulo: 'Exportar',
            projeto: 'Flow',
            etapas: [etapa('botao', { estado: 'bloqueada', motivo: 'escalar: CI vermelho' })],
          },
        ],
      }),
      AGORA,
    )
    expect(p.travadas).toEqual([
      {
        demandaId: 'd2',
        titulo: 'Exportar',
        etapa: 'botao',
        motivo: 'escalar: CI vermelho',
        proximaTentativa: null,
      },
      {
        demandaId: 'd1',
        titulo: 'Aviso de versão',
        etapa: 'rodape',
        motivo: 'o teste não instala',
        proximaTentativa: '16:40',
      },
    ])
  })

  test('pendente sem recuo não é travada', () => {
    const p = montarPainel(
      dados({ demandas: [{ id: 'd', titulo: 't', projeto: 'p', etapas: [etapa('a')] }] }),
      AGORA,
    )
    expect(p.travadas).toEqual([])
  })
})

describe('em andamento', () => {
  test('progresso, cor, o que acontece agora e passos', () => {
    const p = montarPainel(
      dados({
        demandas: [
          {
            id: 'd1',
            titulo: 'Busca',
            projeto: 'Flow',
            etapas: [
              etapa('pesquisa', { estado: 'concluida' }),
              etapa('banco', { estado: 'mergeada' }),
              etapa('tela', { estado: 'mergeada' }),
              etapa('revisao', {
                papel: 'revisor',
                estado: 'executando',
                execucaoDesde: minAtras(6),
              }),
              etapa('teste'),
            ],
          },
        ],
      }),
      AGORA,
    )
    expect(p.emAndamento).toEqual([
      {
        demandaId: 'd1',
        titulo: 'Busca',
        projeto: 'Flow',
        progresso: 60,
        cor: 'conferindo',
        agora: { texto: 'Revisor conferindo o código', desde: 'há 6 min', icone: 'lupa' },
        passos: [
          { nome: 'pesquisa', estado: 'feito' },
          { nome: 'banco', estado: 'feito' },
          { nome: 'tela', estado: 'feito' },
          { nome: 'revisao', estado: 'atual' },
          { nome: 'teste', estado: 'futuro' },
        ],
      },
    ])
  })

  test('engenheiro trabalhando é roxo; PR esperando os gates é azul', () => {
    const base = { id: 'd', titulo: 't', projeto: 'p' }
    const trabalhando = montarPainel(
      dados({
        demandas: [
          {
            ...base,
            etapas: [etapa('tela', { estado: 'executando', execucaoDesde: minAtras(90) })],
          },
        ],
      }),
      AGORA,
    ).emAndamento[0]!
    expect(trabalhando).toMatchObject({
      cor: 'trabalhando',
      agora: { texto: 'Engenheiro fazendo tela', desde: 'há 1 h 30 min', icone: 'codigo' },
    })
    const esperando = montarPainel(
      dados({ demandas: [{ ...base, etapas: [etapa('tela', { estado: 'aguardando_gates' })] }] }),
      AGORA,
    ).emAndamento[0]!
    expect(esperando).toMatchObject({
      cor: 'conferindo',
      agora: { texto: 'Esperando revisão e testes do PR', desde: null, icone: 'lupa' },
    })
  })

  test('demanda só com etapas pendentes ou travadas não aparece em andamento', () => {
    const p = montarPainel(
      dados({
        demandas: [
          {
            id: 'd',
            titulo: 't',
            projeto: 'p',
            etapas: [etapa('a'), etapa('b', { estado: 'bloqueada' })],
          },
        ],
      }),
      AGORA,
    )
    expect(p.emAndamento).toEqual([])
  })
})

describe('máquinas', () => {
  test('ocupada, livre e sem sinal', () => {
    const p = montarPainel(
      dados({
        maquinas: [
          { nome: 'Oficina 1', ultimoSinalEm: minAtras(0.5), tarefa: 'Revisando a busca' },
          { nome: 'Oficina 2', ultimoSinalEm: minAtras(1), tarefa: null },
          { nome: 'Oficina 3', ultimoSinalEm: minAtras(30), tarefa: null },
          { nome: 'Oficina 4', ultimoSinalEm: null, tarefa: null },
        ],
      }),
      AGORA,
    )
    expect(p.maquinas).toEqual([
      { nome: 'Oficina 1', estado: 'ocupada', texto: 'Revisando a busca', toolkit: null },
      { nome: 'Oficina 2', estado: 'livre', texto: 'Livre', toolkit: null },
      { nome: 'Oficina 3', estado: 'sem_sinal', texto: 'Sem sinal há 30 min', toolkit: null },
      { nome: 'Oficina 4', estado: 'sem_sinal', texto: 'Nunca se conectou', toolkit: null },
    ])
  })
})

describe('máquina com problema (D2)', () => {
  test('o problema passa para a máquina em qualquer estado; sem problema não aparece', () => {
    const problema = 'o docker não respondeu a tempo (run)'
    const p = montarPainel(
      dados({
        maquinas: [
          { nome: 'Oficina 1', ultimoSinalEm: minAtras(0.5), tarefa: 'Busca', problema },
          { nome: 'Oficina 2', ultimoSinalEm: minAtras(1), tarefa: null, problema },
          { nome: 'Oficina 3', ultimoSinalEm: null, tarefa: null, problema },
          { nome: 'Oficina 4', ultimoSinalEm: minAtras(1), tarefa: null, problema: null },
        ],
      }),
      AGORA,
    )
    expect(p.maquinas.map((m) => m.problema)).toEqual([problema, problema, problema, undefined])
  })
})

describe('cota (M5a)', () => {
  test('máquina livre com a conta sem cota mostra quando a cota volta', () => {
    const p = montarPainel(
      {
        demandas: [],
        maquinas: [{ nome: 'Oficina 1', ultimoSinalEm: AGORA, tarefa: null }],
        noArHoje: [],
        cotaVoltaEm: new Date(AGORA.getTime() + 90 * 60_000),
      },
      AGORA,
    )
    expect(p.maquinas[0]!.texto).toMatch(
      /^Livre · agentes esperando a cota \(volta às \d\d:\d\d\)$/,
    )
  })
})

describe('contas e cotas (P3f)', () => {
  test('máquina ocupada em outra conta leva a etiqueta da troca; a faixa passa adiante', () => {
    const p = montarPainel(
      {
        demandas: [],
        maquinas: [
          {
            nome: 'Oficina 2',
            ultimoSinalEm: AGORA,
            tarefa: 'Tela · Relatório',
            troca: 'na reserva',
          },
          { nome: 'Oficina 1', ultimoSinalEm: AGORA, tarefa: 'Banco · Relatório', troca: null },
        ],
        noArHoje: [],
        aviso: {
          tipo: 'atencao',
          texto: 'Claude principal sem cota até 19:00 — seguindo na reserva.',
        },
      },
      AGORA,
    )
    expect(p.maquinas[0]).toMatchObject({ estado: 'ocupada', troca: 'na reserva' })
    expect(p.maquinas[1]!.troca).toBeUndefined()
    expect(p.aviso).toEqual({
      tipo: 'atencao',
      texto: 'Claude principal sem cota até 19:00 — seguindo na reserva.',
    })
  })

  test('sem aviso → null', () => {
    expect(montarPainel({ demandas: [], maquinas: [], noArHoje: [] }, AGORA).aviso).toBeNull()
  })
})

describe('Saúde da Fábrica (F3)', () => {
  const maquina = (nome: string, extra: Partial<DadosDoPainel['maquinas'][number]> = {}) => ({
    nome,
    ultimoSinalEm: minAtras(0.5),
    tarefa: null,
    ...extra,
  })
  const demanda = (etapas: EtapaNoPainel[]) => ({
    id: 'd1',
    titulo: 'Exportar pessoas',
    projeto: 'CAIS v2',
    etapas,
  })

  test('com tudo bem, fica só "Máquinas · tudo certo"', () => {
    const p = montarPainel(
      dados({ maquinas: [maquina('a'), maquina('b'), maquina('c', { ultimoSinalEm: null })] }),
      AGORA,
    )
    expect(p.saude).toEqual([
      { nivel: 'ok', titulo: 'Máquinas', detalhe: '2 workers ativos', quem: 'tudo certo' },
    ])
  })

  test('máquina com problema: linha de erro, e a linha verde some', () => {
    const p = montarPainel(
      dados({ maquinas: [maquina('a'), maquina('b', { problema: 'disco cheio' })] }),
      AGORA,
    )
    expect(p.saude).toEqual([
      { nivel: 'erro', titulo: 'Máquinas', detalhe: 'b: disco cheio', quem: 'a manutenção cuida' },
    ])
  })

  test('esperando a máquina há mais de 1 h: linha de atenção; menos de 1 h, nada', () => {
    const esperando = (min: number) =>
      montarPainel(
        dados({
          maquinas: [maquina('a')],
          demandas: [
            demanda([etapa('exportar', { falhasDeAmbiente: 3, atualizadaEm: minAtras(min) })]),
          ],
        }),
        AGORA,
      )
    expect(esperando(80).saude).toEqual([
      {
        nivel: 'atencao',
        titulo: 'Esperando a máquina há 1 h 20 min',
        detalhe: 'etapa “exportar” (CAIS v2): a máquina falhou 3 vezes seguidas',
        quem: 'a manutenção cuida',
      },
    ])
    expect(esperando(30).saude.map((l) => l.nivel)).toEqual(['ok'])
  })

  test('configuração inválida: linha de erro, fora do Travou', () => {
    const p = montarPainel(
      dados({
        maquinas: [maquina('a')],
        demandas: [
          demanda([
            etapa('exportar', {
              estado: 'bloqueada',
              motivo: 'verificador: config de contêiner inválida: imagem vazia',
            }),
          ]),
        ],
      }),
      AGORA,
    )
    expect(p.saude).toEqual([
      {
        nivel: 'erro',
        titulo: 'Configuração inválida',
        detalhe: 'CAIS v2: verificador: config de contêiner inválida: imagem vazia',
        quem: 'a manutenção cuida',
      },
    ])
    expect(p.travadas).toEqual([])
    expect(p.situacao.tipo).toBe('andando')
  })

  test('erro de configuração no último resultado também é configuração', () => {
    const p = montarPainel(
      dados({
        demandas: [
          demanda([
            etapa('exportar', {
              estado: 'bloqueada',
              motivo: 'sem endereço',
              ultimoResultado: { tipo: 'erro_de_configuracao', motivo: 'x' },
            }),
          ]),
        ],
      }),
      AGORA,
    )
    expect(p.saude.map((l) => l.titulo)).toEqual(['Configuração inválida'])
  })

  test('parada pela máquina (teto de falhas de ambiente): vai para a Saúde', () => {
    const p = montarPainel(
      dados({
        demandas: [
          demanda([
            etapa('exportar', {
              estado: 'bloqueada',
              motivo: 'a máquina falhou 10 vezes seguidas: prazo de 60 s estourado',
            }),
          ]),
        ],
      }),
      AGORA,
    )
    expect(p.saude).toEqual([
      {
        nivel: 'erro',
        titulo: 'Parada pela máquina',
        detalhe:
          'etapa “exportar” (CAIS v2): a máquina falhou 10 vezes seguidas: prazo de 60 s estourado',
        quem: 'a manutenção cuida',
      },
    ])
    expect(p.travadas).toEqual([])
  })

  test('o topo e o Travou contam só as travas de negócio; orçamento a Fábrica refaz sozinha', () => {
    const p = montarPainel(
      dados({
        demandas: [
          demanda([
            etapa('a', { estado: 'bloqueada', motivo: 'toca arquivos protegidos: .env' }),
            etapa('b', { estado: 'bloqueada', motivo: 'humano: toca .env' }),
            etapa('c', {
              estado: 'bloqueada',
              motivo: 'parte que não sai: 8 execuções em 6.2 h depois de refazer o plano',
            }),
            etapa('d', {
              estado: 'bloqueada',
              motivo:
                'orçamento estourado: 8 execuções em 6.2 h; a Fábrica vai refazer o plano desta parte',
            }),
            // recuo depois de falha da máquina: não é trava de negócio
            etapa('e', { proximaTentativaEm: minDepois(10), falhasDeAmbiente: 1 }),
          ]),
        ],
      }),
      AGORA,
    )
    expect(p.travadas.map((t) => t.etapa)).toEqual(['a', 'b', 'c'])
    expect(p.situacao.titulo).toBe('Uma coisa travou')
  })

  test('tudo andando: nada precisa do dono', () => {
    const p = montarPainel(
      dados({ demandas: [demanda([etapa('a', { estado: 'executando' })])] }),
      AGORA,
    )
    expect(p.situacao).toEqual({
      tipo: 'andando',
      titulo: 'Tudo andando',
      frase: 'Nada precisa de você agora.',
    })
  })
})
