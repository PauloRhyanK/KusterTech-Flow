import { describe, expect, it } from 'vitest'
import {
  etapaDoRoteiroSchema,
  respostaDaConsolidacaoSchema,
  respostaDoDetalhamentoSchema,
  type EtapaDoRoteiro,
} from './contrato'
import {
  aplicarDivisao,
  ESTADOS_DA_ETAPA,
  antecessoras,
  etapasProntas,
  MAX_DIVISOES,
  MOTIVOS_DA_PARADA,
  mensagemDaParada,
  textoDaParada,
  validarRoteiro,
  type EtapaGuardada,
} from './roteiro'

const T1 = '11111111-1111-4111-8111-111111111111'
const T2 = '22222222-2222-4222-8222-222222222222'
const P1 = '33333333-3333-4333-8333-333333333333'

function etapa(chave: string, extra: Partial<EtapaDoRoteiro> = {}): EtapaDoRoteiro {
  return {
    chave,
    titulo: `Etapa ${chave}`,
    objetivo: 'Objetivo da etapa',
    materiais: [],
    telas: [],
    dependeDe: [],
    criteriosDeSaida: ['Funciona'],
    aguarda: [],
    foraDoEscopo: [],
    ...extra,
  }
}

const roteiro = (
  etapas: EtapaDoRoteiro[],
  arquivosFora: { caminho: string; motivo: string }[] = [],
) => ({
  tipo: 'roteiro' as const,
  resumo: 'Resumo',
  etapas,
  arquivosFora,
})

const ctx = {
  indice: [] as string[],
  telasAprovadas: [] as string[],
  pendenciasBloqueantes: [] as string[],
}

describe('schema do roteiro', () => {
  it('aceita um roteiro de 3 etapas', () => {
    const r = roteiro([
      etapa('e1'),
      etapa('e2', { dependeDe: ['e1'] }),
      etapa('e3', { dependeDe: ['e2'] }),
    ])
    expect(respostaDaConsolidacaoSchema.safeParse(r).success).toBe(true)
  })
  it('recusa 1 etapa, 13 etapas, chave e13 e critérios vazios', () => {
    expect(respostaDaConsolidacaoSchema.safeParse(roteiro([etapa('e1')])).success).toBe(false)
    const treze = Array.from({ length: 13 }, (_, i) => etapa(`e${i + 1}`))
    expect(respostaDaConsolidacaoSchema.safeParse(roteiro(treze)).success).toBe(false)
    expect(etapaDoRoteiroSchema.safeParse(etapa('e13')).success).toBe(false)
    expect(etapaDoRoteiroSchema.safeParse(etapa('e1', { criteriosDeSaida: [] })).success).toBe(
      false,
    )
  })
  it('detalhamento aceita uma, plano_mestre e dividir (2–3 etapas)', () => {
    expect(
      respostaDoDetalhamentoSchema.safeParse({ tipo: 'uma', resumo: 'x', criterios: ['a'] })
        .success,
    ).toBe(true)
    const dividir = (n: number) => ({
      tipo: 'dividir',
      motivo: 'Grande demais',
      etapas: Array.from({ length: n }, (_, i) => etapa(`e${i + 1}`)),
    })
    expect(respostaDoDetalhamentoSchema.safeParse(dividir(2)).success).toBe(true)
    expect(respostaDoDetalhamentoSchema.safeParse(dividir(3)).success).toBe(true)
    expect(respostaDoDetalhamentoSchema.safeParse(dividir(1)).success).toBe(false)
    expect(respostaDoDetalhamentoSchema.safeParse(dividir(4)).success).toBe(false)
  })
})

describe('validarRoteiro', () => {
  it('aceita roteiro coerente', () => {
    const r = roteiro(
      [etapa('e1', { materiais: ['a.md'] }), etapa('e2', { dependeDe: ['e1'] })],
      [{ caminho: 'b.md', motivo: 'não entra' }],
    )
    expect(validarRoteiro(r, { ...ctx, indice: ['a.md', 'b.md'] })).toEqual([])
  })
  it('acusa ciclo e ausência de etapa livre', () => {
    const r = roteiro([etapa('e1', { dependeDe: ['e2'] }), etapa('e2', { dependeDe: ['e1'] })])
    const p = validarRoteiro(r, ctx).join(' ')
    expect(p).toMatch(/ciclo/)
    expect(p).toMatch(/Nenhuma etapa pode começar/)
  })
  it('acusa ciclo mesmo havendo etapa livre', () => {
    const r = roteiro([
      etapa('e1'),
      etapa('e2', { dependeDe: ['e3'] }),
      etapa('e3', { dependeDe: ['e2'] }),
    ])
    expect(validarRoteiro(r, ctx).join(' ')).toMatch(/ciclo/)
  })
  it('acusa caminho fora do índice e arquivo do índice sem destino', () => {
    const r = roteiro([etapa('e1', { materiais: ['x.md'] }), etapa('e2')])
    const p = validarRoteiro(r, { ...ctx, indice: ['a.md'] }).join(' ')
    expect(p).toMatch(/x\.md.*não está no índice/)
    expect(p).toMatch(/sem etapa nem arquivos fora: a\.md/)
  })
  it('pasta terminada em / cobre todo arquivo debaixo dela (materiais e arquivos fora)', () => {
    const r = roteiro(
      [etapa('e1', { materiais: ['marcos/m1/', 'README.md'] }), etapa('e2', { dependeDe: ['e1'] })],
      [{ caminho: 'rascunhos/', motivo: 'versões antigas' }],
    )
    const indice = [
      'README.md',
      'marcos/m1/a.md',
      'marcos/m1/sub/b.md',
      'rascunhos/x.md',
      'rascunhos/y.md',
    ]
    expect(validarRoteiro(r, { ...ctx, indice })).toEqual([])
    // o prefixo é de pasta: marcos/m1/ não cobre marcos/m10/
    const p = validarRoteiro(r, { ...ctx, indice: [...indice, 'marcos/m10/c.md'] }).join(' ')
    expect(p).toMatch(/sem etapa nem arquivos fora: marcos\/m10\/c\.md/)
  })
  it('pasta que não tem arquivo no índice é erro, como caminho desconhecido', () => {
    const r = roteiro(
      [etapa('e1', { materiais: ['a.md', 'nada/'] }), etapa('e2', { dependeDe: ['e1'] })],
      [{ caminho: 'sumiu/', motivo: 'x' }],
    )
    const p = validarRoteiro(r, { ...ctx, indice: ['a.md'] }).join(' ')
    expect(p).toMatch(/e1 cita nada\/, que não está no índice/)
    expect(p).toMatch(/sumiu\/ está em arquivos fora, mas não está no índice/)
  })
  it('acusa tela não aprovada e tela em duas etapas', () => {
    const r = roteiro([etapa('e1', { telas: [T1, T2] }), etapa('e2', { telas: [T2] })])
    const p = validarRoteiro(r, { ...ctx, telasAprovadas: [T2] }).join(' ')
    expect(p).toMatch(/e1.*sem desenho aprovado/)
    expect(p).toMatch(/mais de uma etapa/)
  })
  it('acusa pendência bloqueante sem aguarda', () => {
    const r = roteiro([etapa('e1'), etapa('e2')])
    expect(validarRoteiro(r, { ...ctx, pendenciasBloqueantes: [P1] }).join(' ')).toMatch(
      /pendência/,
    )
    const ok = roteiro([etapa('e1', { aguarda: [P1] }), etapa('e2')])
    expect(validarRoteiro(ok, { ...ctx, pendenciasBloqueantes: [P1] })).toEqual([])
  })
  it('acusa títulos repetidos, chaves puladas e dependência inexistente/própria', () => {
    const r = roteiro([
      etapa('e1', { titulo: 'Igual' }),
      etapa('e3', { titulo: ' igual ', dependeDe: ['e3', 'e9'] }),
    ])
    const p = validarRoteiro(r, ctx).join(' ')
    expect(p).toMatch(/mesmo título/)
    expect(p).toMatch(/numeradas de e1 a e2/)
    expect(p).toMatch(/depende dela mesma/)
    expect(p).toMatch(/e9, que não existe/)
  })
})

const g = (e: EtapaDoRoteiro, extra: Partial<EtapaGuardada> = {}): EtapaGuardada => ({
  ...e,
  estado: 'aguardando',
  origem: null,
  divisoes: 0,
  ...extra,
})

describe('aplicarDivisao', () => {
  const base = () => [
    g(etapa('e1')),
    g(etapa('e2', { dependeDe: ['e1'] })),
    g(etapa('e3', { dependeDe: ['e1'] })),
    g(etapa('e4', { dependeDe: ['e3', 'e2'] })),
  ]
  const novas = [etapa('e1', { titulo: 'A' }), etapa('e2', { titulo: 'B' })]

  it('expõe constantes', () => {
    expect(MAX_DIVISOES).toBe(2)
    expect(ESTADOS_DA_ETAPA).toContain('substituida')
  })
  it('substitui, renomeia para chaves livres e religa dependentes à última nova', () => {
    const r = aplicarDivisao(base(), 'e3', novas)
    const por = (c: string) => r.find((e) => e.chave === c)!
    expect(por('e3').estado).toBe('substituida')
    expect(por('e5').titulo).toBe('A')
    expect(por('e5').dependeDe).toEqual(['e1'])
    expect(por('e6').dependeDe).toEqual(['e5'])
    expect(por('e5').origem).toBe('e3')
    expect(por('e6').estado).toBe('aguardando')
    expect(por('e4').dependeDe.sort()).toEqual(['e2', 'e6'])
    expect(por('e3').divisoes).toBe(1)
  })
  it('conta divisões pela origem raiz e esgota na terceira', () => {
    let r = aplicarDivisao(base(), 'e3', novas)
    r = aplicarDivisao(r, 'e5', [etapa('e1'), etapa('e2')])
    expect(r.find((e) => e.chave === 'e3')!.divisoes).toBe(2)
    const filha = r.find((e) => e.chave === 'e7')!
    expect(filha.origem).toBe('e3')
    expect(() => aplicarDivisao(r, 'e7', [etapa('e1'), etapa('e2')])).toThrow('divisoes_esgotadas')
  })
  it('recusa etapa inexistente ou já substituída e número de novas inválido', () => {
    expect(() => aplicarDivisao(base(), 'e9', novas)).toThrow()
    const r = aplicarDivisao(base(), 'e3', novas)
    expect(() => aplicarDivisao(r, 'e3', novas)).toThrow()
    expect(() => aplicarDivisao(base(), 'e3', [etapa('e1')])).toThrow()
  })
  it('não muta a entrada', () => {
    const b = base()
    const antes = JSON.stringify(b)
    aplicarDivisao(b, 'e3', novas)
    expect(JSON.stringify(b)).toBe(antes)
  })
})

describe('etapasProntas', () => {
  const com = (chave: string, estado: EtapaGuardada['estado'], dependeDe: string[] = []) => ({
    ...g(etapa(chave, { dependeDe })),
    estado,
  })
  const no_ar = (etapaChave: string) => ({ etapaChave, encerrada: 'no_ar' })

  it('etapa livre aguardando fica pronta', () => {
    expect(etapasProntas([com('e1', 'aguardando')], [])).toEqual({ prontas: ['e1'], paradas: [] })
  })
  it('dependente só fica pronta quando todas as demandas da anterior estão no ar', () => {
    const etapas = [com('e1', 'em_execucao'), com('e2', 'aguardando', ['e1'])]
    expect(etapasProntas(etapas, [no_ar('e1'), { etapaChave: 'e1', encerrada: null }])).toEqual({
      prontas: [],
      paradas: [],
    })
    expect(etapasProntas(etapas, [no_ar('e1'), no_ar('e1')])).toEqual({
      prontas: ['e2'],
      paradas: [],
    })
  })
  it('anterior sem demanda ainda (detalhando) não libera a dependente', () => {
    const etapas = [com('e1', 'detalhando'), com('e2', 'aguardando', ['e1'])]
    expect(etapasProntas(etapas, [])).toEqual({ prontas: [], paradas: [] })
  })
  it('precisa de todas as dependências no ar', () => {
    const etapas = [
      com('e1', 'em_execucao'),
      com('e2', 'em_execucao'),
      com('e3', 'aguardando', ['e1', 'e2']),
    ]
    expect(
      etapasProntas(etapas, [no_ar('e1'), { etapaChave: 'e2', encerrada: null }]).prontas,
    ).toEqual([])
    expect(etapasProntas(etapas, [no_ar('e1'), no_ar('e2')]).prontas).toEqual(['e3'])
  })
  it('demanda anterior encerrada sem ir ao ar para a dependente (base_nao_foi_ao_ar)', () => {
    const etapas = [com('e1', 'em_execucao'), com('e2', 'aguardando', ['e1'])]
    const r = etapasProntas(etapas, [no_ar('e1'), { etapaChave: 'e1', encerrada: 'cancelada' }])
    // a própria e1 também para: nunca ficaria no ar
    expect(r).toEqual({
      prontas: [],
      paradas: [
        { chave: 'e1', motivo: 'base_nao_foi_ao_ar' },
        { chave: 'e2', motivo: 'base_nao_foi_ao_ar' },
      ],
    })
  })
  it('só olha as que aguardam: detalhando, paradas, no ar e substituídas ficam como estão', () => {
    const etapas = [
      com('e1', 'detalhando'),
      com('e2', 'parada'),
      com('e3', 'no_ar'),
      com('e4', 'substituida'),
      com('e5', 'aguardando', ['e3']),
    ]
    expect(etapasProntas(etapas, [no_ar('e3')])).toEqual({ prontas: ['e5'], paradas: [] })
  })
  it('etapa com demanda própria encerrada sem ir ao ar também para (nunca terminaria)', () => {
    const etapas = [
      com('e1', 'em_execucao'),
      com('e2', 'detalhando'),
      com('e3', 'aguardando', ['e1']),
    ]
    const r = etapasProntas(etapas, [
      no_ar('e1'),
      { etapaChave: 'e1', encerrada: 'recusada' },
      { etapaChave: 'e2', encerrada: null },
    ])
    expect(r.prontas).toEqual([])
    expect(r.paradas).toEqual([
      { chave: 'e1', motivo: 'base_nao_foi_ao_ar' },
      { chave: 'e3', motivo: 'base_nao_foi_ao_ar' },
    ])
  })
  it('anterior já marcada no_ar vale mesmo sem demandas lidas', () => {
    const etapas = [com('e1', 'no_ar'), com('e2', 'aguardando', ['e1'])]
    expect(etapasProntas(etapas, []).prontas).toEqual(['e2'])
  })
})

describe('antecessoras', () => {
  it('as etapas de que a etapa depende, direta ou indiretamente, em ordem de chave', () => {
    const etapas = [
      g(etapa('e1')),
      g(etapa('e2', { dependeDe: ['e1'] })),
      g(etapa('e3')),
      g(etapa('e4', { dependeDe: ['e2'] })),
      g(etapa('e5', { dependeDe: ['e4', 'e3'] })),
    ]
    expect(antecessoras(etapas, 'e4')).toEqual(['e1', 'e2'])
    expect(antecessoras(etapas, 'e5')).toEqual(['e1', 'e2', 'e3', 'e4'])
    expect(antecessoras(etapas, 'e3')).toEqual([])
    expect(antecessoras(etapas, 'e9')).toEqual([])
  })
  it('não entra em laço com ciclo', () => {
    const etapas = [g(etapa('e1', { dependeDe: ['e2'] })), g(etapa('e2', { dependeDe: ['e1'] }))]
    expect(antecessoras(etapas, 'e1')).toEqual(['e2'])
  })
})

describe('textoDaParada', () => {
  it('cada motivo tem uma frase curta, em português, diferente das outras', () => {
    expect([...MOTIVOS_DA_PARADA].sort()).toEqual([
      'base_nao_foi_ao_ar',
      'critico_esgotado',
      'divisoes_esgotadas',
      'falhas_seguidas',
      'importantes_sem_decisao',
      'pendencia_bloqueante',
      'projeto_arquivado',
      'repositorio_saiu',
      'tela_nova',
    ])
    const textos = MOTIVOS_DA_PARADA.map(textoDaParada)
    expect(new Set(textos).size).toBe(MOTIVOS_DA_PARADA.length)
    for (const t of textos) {
      expect(t.length).toBeGreaterThan(10)
      expect(t.length).toBeLessThanOrEqual(100)
      expect(t).not.toMatch(/_/)
    }
    expect(textoDaParada('critico_esgotado')).toMatch(/crítico/)
    expect(textoDaParada('tela_nova')).toMatch(/tela/)
  })
  it('a mensagem na conversa diz qual etapa parou e por quê', () => {
    expect(mensagemDaParada('e2', 'tela_nova')).toBe(
      'A etapa e2 parou e espera você. A etapa precisa de uma tela que ainda não foi aprovada.',
    )
  })
  it('motivo desconhecido (linha antiga) tem um texto genérico', () => {
    expect(textoDaParada('outro')).toBe('A etapa parou e espera você.')
  })
})
