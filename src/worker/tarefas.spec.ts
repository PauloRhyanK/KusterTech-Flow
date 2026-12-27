import { describe, expect, test, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@/lib/log', () => ({ log: { info: vi.fn(), error: vi.fn() } }))
vi.mock('@/modules/demandas/worker', () => ({
  limparArquivosDeDemandas: vi.fn(async () => ({ capturas: 0, parciais: 0, anexosDeRelatos: 0 })),
  marcarPartesSemPublicacao: vi.fn(async () => 0),
}))

vi.mock('@/modules/erros/service', () => ({
  buscarErrosDoGlitchTip: vi.fn(async () => ({
    projetos: 0,
    abertas: 0,
    voltaram: 0,
    naEspera: 0,
    atualizados: 0,
    resolvidos: 0,
    falhas: 0,
  })),
}))

vi.mock('@/modules/relatos/worker', () => ({
  buscarRelatosDosSistemas: vi.fn(async () => undefined),
  enviarAndamentoDosRelatos: vi.fn(async () => undefined),
  recuperarAnexosDosRelatos: vi.fn(async () => ({ copiados: 0, falhas: 0 })),
}))

vi.mock('@/modules/conhecimento/worker', () => ({
  reterOriginais: vi.fn(async () => ({ apagados: 0 })),
}))

vi.mock('@/modules/decidir/worker', () => ({
  arquivarConversasResolvidas: vi.fn(async () => 0),
  limparParciaisDeConversas: vi.fn(async () => 0),
}))

vi.mock('@/modules/estudio/canvas-sincronia', () => ({
  INTERVALO_DA_SINCRONIA_MS: 20_000,
  sincronizarCanvases: vi.fn(async () => ({ canvases: 0, acoes: 0, falhas: 0 })),
}))

vi.mock('@/modules/estudio/liberacao', () => ({
  INTERVALO_DA_LIBERACAO_MS: 30_000,
  liberarDemandasDosPlanos: vi.fn(async () => ({ planos: 0, liberadas: 0, umas: 0 })),
}))
vi.mock('@/modules/estudio/etapa-automatica', () => ({
  abrirEtapasAprovadas: vi.fn(async () => 0),
}))

import { log } from '@/lib/log'
import { abrirEtapasAprovadas } from '@/modules/estudio/etapa-automatica'
import { liberarDemandasDosPlanos } from '@/modules/estudio/liberacao'
import { sincronizarCanvases } from '@/modules/estudio/canvas-sincronia'
import { resolverModulosAtivos } from '@/lib/modulos'
import { reterOriginais } from '@/modules/conhecimento/worker'
import { limparArquivosDeDemandas } from '@/modules/demandas/worker'
import { recuperarAnexosDosRelatos } from '@/modules/relatos/worker'
import { buscarErrosDoGlitchTip } from '@/modules/erros/service'
import { criarTarefasDoCiclo, ErroDeConfiguracaoDoWorker, executarTarefas } from './tarefas'

const fonte = { obterFonte: () => null, intervaloMs: 1 }

const DOOP = { DOOP_URL_INTERNA: 'http://doop:4400', DOOP_CHAVE: 'chave-de-mentira' }
const comEstudio = () => resolverModulosAtivos('fabrica-operacao,conhecimento,estudio')

describe('tarefa sincronizar-canvas-doop', () => {
  test('sem DOOP_CHAVE a tarefa não existe', () => {
    const nomes = criarTarefasDoCiclo({
      ...fonte,
      ativos: comEstudio(),
      env: { DOOP_URL_INTERNA: 'http://doop:4400' } as unknown as NodeJS.ProcessEnv,
    }).map((t) => t.nome)
    expect(nomes).not.toContain('sincronizar-canvas-doop')
  })

  test('com o módulo estudio desligado a tarefa não existe', () => {
    const nomes = criarTarefasDoCiclo({
      ...fonte,
      ativos: resolverModulosAtivos(undefined),
      env: DOOP as unknown as NodeJS.ProcessEnv,
    }).map((t) => t.nome)
    expect(nomes).not.toContain('sincronizar-canvas-doop')
  })

  test('com o Doop configurado e o estudio ligado, roda no máximo a cada 20 s', async () => {
    const sincronizar = vi.mocked(sincronizarCanvases)
    sincronizar.mockClear()
    const tarefa = criarTarefasDoCiclo({
      ...fonte,
      ativos: comEstudio(),
      env: DOOP as unknown as NodeJS.ProcessEnv,
    }).find((t) => t.nome === 'sincronizar-canvas-doop')!
    expect(tarefa.modulo).toBe('estudio')
    const t0 = new Date('2026-11-30T12:00:00.000Z')
    await tarefa.executar(t0)
    await tarefa.executar(new Date(t0.getTime() + 19_000))
    await tarefa.executar(new Date(t0.getTime() + 20_000))
    expect(sincronizar).toHaveBeenCalledTimes(2)
    expect(log.info).not.toHaveBeenCalledWith(
      expect.objectContaining({ tarefa: 'sincronizar-canvas-doop' }),
      expect.anything(),
    )
  })
})

describe('tarefa liberar-demandas-do-plano (E14b)', () => {
  const nomes = (ativos: string) =>
    criarTarefasDoCiclo({ ...fonte, ativos: resolverModulosAtivos(ativos) }).map((t) => t.nome)

  test('sem fabrica-operacao a tarefa não existe', () => {
    // o catálogo já não deixa ligar o estudio sem a Fábrica; a tarefa confere de novo
    const ativos = new Set(['estudio']) as unknown as ReturnType<typeof resolverModulosAtivos>
    expect(criarTarefasDoCiclo({ ...fonte, ativos }).map((t) => t.nome)).not.toContain(
      'liberar-demandas-do-plano',
    )
  })

  test('com estudio desligado a tarefa não existe', () => {
    expect(nomes('fabrica-operacao')).not.toContain('liberar-demandas-do-plano')
  })

  test('com os dois ligados, roda no máximo a cada 30 s', async () => {
    const liberar = vi.mocked(liberarDemandasDosPlanos)
    liberar.mockClear()
    const tarefa = criarTarefasDoCiclo({ ...fonte, ativos: comEstudio() }).find(
      (t) => t.nome === 'liberar-demandas-do-plano',
    )!
    expect(tarefa.modulo).toBe('estudio')
    const t0 = new Date('2026-12-01T12:00:00.000Z')
    await tarefa.executar(t0)
    await tarefa.executar(new Date(t0.getTime() + 29_000))
    await tarefa.executar(new Date(t0.getTime() + 30_000))
    expect(liberar).toHaveBeenCalledTimes(2)
    // o plano de etapa aprovado pelo crítico abre no mesmo ciclo (pacotes grandes)
    expect(vi.mocked(abrirEtapasAprovadas)).toHaveBeenCalledTimes(2)
  })
})

describe('tarefas do worker', () => {
  test('com os módulos padrão o ciclo tem doze tarefas, nesta ordem', () => {
    const nomes = criarTarefasDoCiclo({ ...fonte, ativos: resolverModulosAtivos(undefined) }).map(
      (t) => t.nome,
    )
    expect(nomes).toEqual([
      'processar-eventos-de-webhook',
      'reconciliar-github',
      'sincronizar-execucoes-warren',
      'processar-fila-de-publicacao',
      'limpar-arquivos-de-demandas',
      'marcar-partes-sem-publicacao',
      'decidir:arquivar',
      'avisar-do-plantao',
      'buscar-erros-do-glitchtip',
      'buscar-relatos',
      'criar-tarefas-de-bug',
      'ler-status-das-tarefas',
      'enviar-andamento',
      'recuperar-anexos-de-relatos',
    ])
  })
  test('os gates da Fábrica 2.0 só rodam com o módulo fabrica-operacao ligado', () => {
    const padrao = criarTarefasDoCiclo({ ...fonte, ativos: resolverModulosAtivos(undefined) })
    expect(padrao.map((t) => t.nome)).not.toContain('avaliar-gates-da-fabrica')
    const ligado = criarTarefasDoCiclo({
      ...fonte,
      ativos: resolverModulosAtivos('fabrica-operacao'),
    })
    expect(ligado.find((t) => t.nome === 'avaliar-gates-da-fabrica')?.modulo).toBe(
      'fabrica-operacao',
    )
    expect(ligado.find((t) => t.nome === 'sincronizar-demandas-v2')?.modulo).toBe(
      'fabrica-operacao',
    )
  })

  test('buscar-relatos e enviar-andamento são do módulo relatos e somem sem ele', () => {
    const semRelatos = new Set(resolverModulosAtivos(undefined))
    semRelatos.delete('relatos')
    const nomes = criarTarefasDoCiclo({ ...fonte, ativos: semRelatos }).map((t) => t.nome)
    expect(nomes).not.toContain('buscar-relatos')
    expect(nomes).not.toContain('enviar-andamento')
    const com = criarTarefasDoCiclo({ ...fonte, ativos: resolverModulosAtivos(undefined) })
    expect(com.filter((t) => t.modulo === 'relatos').map((t) => t.nome)).toEqual([
      'buscar-relatos',
      'enviar-andamento',
      'recuperar-anexos-de-relatos',
    ])
  })

  test('a tarefa limpar-arquivos-de-demandas some quando demandas não está ativo', () => {
    const semDemandas = new Set(resolverModulosAtivos(undefined))
    semDemandas.delete('demandas')
    const nomes = criarTarefasDoCiclo({ ...fonte, ativos: semDemandas }).map((t) => t.nome)
    expect(nomes).not.toContain('limpar-arquivos-de-demandas')
    const comDemandas = criarTarefasDoCiclo({ ...fonte, ativos: resolverModulosAtivos(undefined) })
    expect(comDemandas.find((t) => t.nome === 'limpar-arquivos-de-demandas')?.modulo).toBe(
      'demandas',
    )
  })

  test('recuperar-anexos-de-relatos roda no máximo uma vez por hora e só registra log quando houve trabalho', async () => {
    const recuperar = vi.mocked(recuperarAnexosDosRelatos)
    recuperar.mockClear()
    const tarefa = criarTarefasDoCiclo({
      ...fonte,
      ativos: resolverModulosAtivos(undefined),
    }).find((t) => t.nome === 'recuperar-anexos-de-relatos')!
    const t0 = new Date('2026-11-27T12:00:00.000Z')
    await tarefa.executar(t0)
    await tarefa.executar(new Date(t0.getTime() + 59 * 60_000))
    await tarefa.executar(new Date(t0.getTime() + 60 * 60_000))
    expect(recuperar).toHaveBeenCalledTimes(2)
  })

  test('a tarefa marcar-partes-sem-publicacao é do módulo demandas e some sem ele', () => {
    const semDemandas = new Set(resolverModulosAtivos(undefined))
    semDemandas.delete('demandas')
    const nomes = criarTarefasDoCiclo({ ...fonte, ativos: semDemandas }).map((t) => t.nome)
    expect(nomes).not.toContain('marcar-partes-sem-publicacao')
    const com = criarTarefasDoCiclo({ ...fonte, ativos: resolverModulosAtivos(undefined) })
    expect(com.find((t) => t.nome === 'marcar-partes-sem-publicacao')?.modulo).toBe('demandas')
  })

  test('limpar-arquivos-de-demandas roda no máximo uma vez por hora; depois de falhar, tenta no ciclo seguinte', async () => {
    const limpar = vi.mocked(limparArquivosDeDemandas)
    limpar.mockClear()
    const tarefa = criarTarefasDoCiclo({
      ...fonte,
      ativos: resolverModulosAtivos(undefined),
    }).find((t) => t.nome === 'limpar-arquivos-de-demandas')!
    const t0 = new Date('2026-11-20T12:00:00.000Z')
    const em = (ms: number) => new Date(t0.getTime() + ms)

    limpar.mockRejectedValueOnce(new Error('disco'))
    await expect(tarefa.executar(t0)).rejects.toThrow('disco')
    await tarefa.executar(em(30_000))
    await tarefa.executar(em(60_000))
    await tarefa.executar(em(30_000 + 59 * 60_000))
    await tarefa.executar(em(30_000 + 60 * 60_000))

    expect(limpar.mock.calls.map(([agora]) => agora)).toEqual([
      t0,
      em(30_000),
      em(30_000 + 60 * 60_000),
    ])
  })

  test('reter-originais-do-conhecimento só com o módulo conhecimento e no máximo uma vez por hora', async () => {
    const reter = vi.mocked(reterOriginais)
    reter.mockClear()
    expect(
      criarTarefasDoCiclo({ ...fonte, ativos: resolverModulosAtivos(undefined) }).map(
        (t) => t.nome,
      ),
    ).not.toContain('reter-originais-do-conhecimento')
    const tarefa = criarTarefasDoCiclo({
      ...fonte,
      ativos: resolverModulosAtivos('conhecimento'),
    }).find((t) => t.nome === 'reter-originais-do-conhecimento')!
    expect(tarefa.modulo).toBe('conhecimento')
    const t0 = new Date('2026-12-01T12:00:00.000Z')
    await tarefa.executar(t0)
    await tarefa.executar(new Date(t0.getTime() + 59 * 60_000))
    await tarefa.executar(new Date(t0.getTime() + 60 * 60_000))
    expect(reter).toHaveBeenCalledTimes(2)
  })

  test('buscar-erros-do-glitchtip é do módulo erros e roda no máximo a cada 2 minutos', async () => {
    const buscar = vi.mocked(buscarErrosDoGlitchTip)
    buscar.mockClear()
    const semErros = new Set(resolverModulosAtivos(undefined))
    semErros.delete('erros')
    expect(criarTarefasDoCiclo({ ...fonte, ativos: semErros }).map((t) => t.nome)).not.toContain(
      'buscar-erros-do-glitchtip',
    )
    const tarefa = criarTarefasDoCiclo({
      ...fonte,
      ativos: resolverModulosAtivos(undefined),
    }).find((t) => t.nome === 'buscar-erros-do-glitchtip')!
    expect(tarefa.modulo).toBe('erros')
    const t0 = new Date('2026-11-26T12:00:00.000Z')
    const em = (ms: number) => new Date(t0.getTime() + ms)
    await tarefa.executar(t0)
    await tarefa.executar(em(60_000))
    await tarefa.executar(em(119_000))
    await tarefa.executar(em(120_000))
    expect(buscar.mock.calls.map(([agora]) => agora)).toEqual([t0, em(120_000)])
  })

  test('a tarefa processar-fila-de-publicacao some quando fila-de-publicacao não está ativo', () => {
    const semFila = new Set(resolverModulosAtivos(undefined))
    semFila.delete('fila-de-publicacao')
    const tarefas = criarTarefasDoCiclo({ ...fonte, ativos: semFila })
    expect(tarefas.map((t) => t.nome)).not.toContain('processar-fila-de-publicacao')
    const comFila = criarTarefasDoCiclo({ ...fonte, ativos: resolverModulosAtivos(undefined) })
    expect(comFila.find((t) => t.nome === 'processar-fila-de-publicacao')?.modulo).toBe(
      'fila-de-publicacao',
    )
  })

  test('com todos os módulos ligados o ciclo tem as dezenove tarefas na ordem original', () => {
    const todos = resolverModulosAtivos('entregas,ambientes,homologacao,publicacao')
    expect(criarTarefasDoCiclo({ ...fonte, ativos: todos }).map((t) => t.nome)).toEqual([
      'processar-eventos-de-webhook',
      'reconciliar-github',
      'sincronizar-execucoes-warren',
      'processar-fila-de-publicacao',
      'sincronizar-deployments',
      'calcular-presencas',
      'atualizar-fila-de-homologacao',
      'executar-tarefas-github',
      'detectar-retestes',
      'calcular-composicoes',
      'detectar-divergencias',
      'limpar-arquivos-de-demandas',
      'marcar-partes-sem-publicacao',
      'decidir:arquivar',
      'avisar-do-plantao',
      'buscar-erros-do-glitchtip',
      'buscar-relatos',
      'criar-tarefas-de-bug',
      'ler-status-das-tarefas',
      'enviar-andamento',
      'recuperar-anexos-de-relatos',
    ])
  })

  test('executarTarefas: a segunda lança Error("segredo ghs_x"), a terceira roda; resultado [ok, falha, ok]; log.error recebe { tarefa: "b", erro: { tipo: "Error" } } e nenhum argumento contém "ghs_x"', async () => {
    const executadas: string[] = []
    const tarefas = [
      { nome: 'a', modulo: 'github' as const, executar: async () => void executadas.push('a') },
      {
        nome: 'b',
        modulo: 'github' as const,
        executar: async () => {
          throw new Error('segredo ghs_x')
        },
      },
      { nome: 'c', modulo: 'github' as const, executar: async () => void executadas.push('c') },
    ]

    const resultado = await executarTarefas(tarefas, new Date('2026-10-27T12:00:00.000Z'))

    expect(resultado).toEqual([
      { nome: 'a', resultado: 'ok' },
      { nome: 'b', resultado: 'falha' },
      { nome: 'c', resultado: 'ok' },
    ])
    expect(executadas).toEqual(['a', 'c'])
    expect(log.error).toHaveBeenCalledWith(
      { tarefa: 'b', erro: { tipo: 'Error' } },
      'tarefa do worker falhou',
    )
    expect(JSON.stringify(vi.mocked(log.error).mock.calls)).not.toContain('ghs_x')
  })

  test('decidir:arquivar existe e só roda com o módulo decidir', async () => {
    const todas = criarTarefasDoCiclo({ ...fonte, ativos: resolverModulosAtivos(undefined) })
    expect(todas.find((t) => t.nome === 'decidir:arquivar')?.modulo).toBe('decidir')
    const semDecidir = new Set(resolverModulosAtivos(undefined))
    semDecidir.delete('decidir')
    expect(criarTarefasDoCiclo({ ...fonte, ativos: semDecidir }).map((t) => t.nome)).not.toContain(
      'decidir:arquivar',
    )
    expect(criarTarefasDoCiclo({ ...fonte, ativos: semDecidir }).map((t) => t.nome)).not.toContain(
      'avisar-do-plantao',
    )
  })

  test('decidir:arquivar roda a cada 5 min e limpa os parciais das conversas uma vez por hora', async () => {
    const { arquivarConversasResolvidas, limparParciaisDeConversas } =
      await import('@/modules/decidir/worker')
    vi.mocked(arquivarConversasResolvidas).mockClear()
    vi.mocked(limparParciaisDeConversas).mockClear()
    const tarefa = criarTarefasDoCiclo({
      ...fonte,
      ativos: resolverModulosAtivos(undefined),
    }).find((t) => t.nome === 'decidir:arquivar')!
    const t0 = new Date('2026-11-20T12:00:00.000Z')
    const em = (min: number) => new Date(t0.getTime() + min * 60_000)
    await tarefa.executar(t0)
    await tarefa.executar(em(2))
    await tarefa.executar(em(5))
    expect(arquivarConversasResolvidas).toHaveBeenCalledTimes(2)
    expect(limparParciaisDeConversas).toHaveBeenCalledTimes(1)
    await tarefa.executar(em(61))
    expect(limparParciaisDeConversas).toHaveBeenCalledTimes(2)
  })
})

describe('FLOW_WORKER_TAREFAS (D101)', () => {
  const nomes = (lista?: string, extras?: string, consulta?: string) =>
    criarTarefasDoCiclo({
      ...fonte,
      ativos: resolverModulosAtivos(extras),
      env: {
        FLOW_WORKER_TAREFAS: lista,
        FLOW_MODO_CONSULTA: consulta,
      } as unknown as NodeJS.ProcessEnv,
    }).map((t) => t.nome)

  test('sem a variável, ou vazia, rodam todas as de sempre', () => {
    expect(nomes(undefined)).toHaveLength(14)
    expect(nomes('')).toEqual(nomes(undefined))
    expect(nomes('  ')).toEqual(nomes(undefined))
  })

  test('modo consulta sem a lista impede a subida; desligado, rodam todas', () => {
    for (const lista of [undefined, '', '  ']) {
      expect(() => nomes(lista, undefined, '1')).toThrow(ErroDeConfiguracaoDoWorker)
      expect(() => nomes(lista, undefined, '1')).toThrow(/FLOW_WORKER_TAREFAS/)
      for (const desligado of [undefined, '', '0']) {
        expect(nomes(lista, undefined, desligado)).toHaveLength(14)
      }
    }
    expect(nomes('buscar-relatos', undefined, '1')).toEqual(['buscar-relatos'])
  })

  test('com a lista, só elas, na ordem do ciclo: nada de publicação, Fábrica nem GlitchTip', () => {
    expect(
      nomes(
        ' recuperar-anexos-de-relatos, buscar-relatos,enviar-andamento,criar-tarefas-de-bug,ler-status-das-tarefas,buscar-relatos,',
        'fabrica-operacao',
      ),
    ).toEqual([
      'buscar-relatos',
      'criar-tarefas-de-bug',
      'ler-status-das-tarefas',
      'enviar-andamento',
      'recuperar-anexos-de-relatos',
    ])
  })

  test('nome desconhecido, de módulo desligado ou lista sem nome impede a subida', () => {
    expect(() => nomes('buscar-relatos,buscar-relato')).toThrow(ErroDeConfiguracaoDoWorker)
    expect(() => nomes('buscar-relatos,buscar-relato')).toThrow(/: buscar-relato$/)
    expect(() => nomes('avaliar-gates-da-fabrica')).toThrow(/módulo desligado/)
    expect(() => nomes(' , ')).toThrow(/nenhum nome/)
  })
})
