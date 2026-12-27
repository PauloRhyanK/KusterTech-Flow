import { cancelarEtapasDeDemandasEncerradas } from '@/modules/fabrica-operacao/service'
import { aplicarOrcamentos } from '@/modules/fabrica-operacao/orcamento-service'
import { voltarTravasDeAmbiente } from '@/modules/fabrica-operacao/ambiente-service'
import { log } from '@/lib/log'
import { modoConsulta } from '@/lib/modo-consulta'
import { modulosAtivos, type ModuloId } from '@/lib/modulos'
import { sincronizarExecucoesWarren } from '@/modules/desenvolvimento/sincronizacao'
import { sincronizarDeployments } from '@/modules/ambientes/deployments'
import { calcularPresencas } from '@/modules/ambientes/presencas'
import { obterFonteGitHub, type FonteGitHub } from '@/modules/github/fonte'
import { processarEventosDeWebhook } from '@/modules/github/eventos'
import { processarFilaDePublicacao } from '@/modules/fila-de-publicacao/worker'
import { INTERVALO_PADRAO_MS, resumirErroParaLog } from '@/modules/github/model'
import { executarCiclo } from '@/modules/github/reconciliacao'
import { reterOriginais } from '@/modules/conhecimento/worker'
import { avisarVarios } from '@/modules/avisos/service'
import { chaveDoAvisoDoItem, hrefDoItem } from '@/modules/decidir/model'
import { itensDoPlantao } from '@/modules/decidir/queries'
import { arquivarConversasResolvidas, limparParciaisDeConversas } from '@/modules/decidir/worker'
import { limparArquivosDeDemandas, marcarPartesSemPublicacao } from '@/modules/demandas/worker'
import { buscarErrosDoGlitchTip } from '@/modules/erros/service'
import { INTERVALO_DA_SINCRONIA_MS, sincronizarCanvases } from '@/modules/estudio/canvas-sincronia'
import { clienteDoop, doopConfigurado, type ClienteDoop } from '@/modules/estudio/doop'
import { abrirEtapasAprovadas } from '@/modules/estudio/etapa-automatica'
import { INTERVALO_DA_LIBERACAO_MS, liberarDemandasDosPlanos } from '@/modules/estudio/liberacao'
import { avaliarEtapasEmGates } from '@/modules/fabrica-operacao/avaliador'
import { receberPrsDeSessao } from '@/modules/fabrica-operacao/fila-de-sessao'
import { sincronizarDemandasV2 } from '@/modules/fabrica-operacao/sincronizacao'
import {
  enviarAndamentoDosRelatos,
  buscarRelatosDosSistemas,
  recuperarAnexosDosRelatos,
} from '@/modules/relatos/worker'
import { criarTarefasDeBug, lerStatusDasTarefas } from '@/modules/triagem/worker'
import { tarefaAtualizarFila } from '@/modules/homologacao/fila'
import { detectarRetestes } from '@/modules/homologacao/retestes'
import { executarTarefasGitHub } from '@/modules/homologacao/tarefas-github'
import { calcularComposicoes } from '@/modules/publicacao/composicoes'
import { detectarDivergencias } from '@/modules/publicacao/divergencias'

const INTERVALO_DA_LIMPEZA_DE_ARQUIVOS_MS = 60 * 60_000
const INTERVALO_DA_RECUPERACAO_DE_ANEXOS_MS = 60 * 60_000
const INTERVALO_DA_MARCACAO_DE_PARTES_MS = 10 * 60_000
const INTERVALO_DO_ARQUIVAMENTO_MS = 5 * 60_000
const INTERVALO_DA_LEITURA_DO_GLITCHTIP_MS = 2 * 60_000

export interface TarefaDoWorker {
  nome: string
  modulo: ModuloId
  executar(agora: Date): Promise<void>
}

export class ErroDeConfiguracaoDoWorker extends Error {}

/**
 * FLOW_WORKER_TAREFAS (D101): nomes separados por vírgula; só eles rodam, na ordem do ciclo. Sem a variável, todas.
 * Nome que não existe, ou de módulo desligado, impede o worker de subir: uma lista errada nunca vira "todas". Pelo
 * mesmo motivo, o modo consulta exige a lista: esquecê-la religaria a publicação e a Fábrica.
 */
function somentePermitidas(
  tarefas: readonly TarefaDoWorker[],
  env: NodeJS.ProcessEnv,
): readonly TarefaDoWorker[] {
  const lista = env.FLOW_WORKER_TAREFAS
  if (!lista?.trim()) {
    if (!modoConsulta(env)) return tarefas
    throw new ErroDeConfiguracaoDoWorker(
      'FLOW_MODO_CONSULTA está ligado e FLOW_WORKER_TAREFAS está vazia: diga quais tarefas o worker pode rodar',
    )
  }
  const permitidas = new Set(
    lista
      .split(',')
      .map((nome) => nome.trim())
      .filter((nome) => nome !== ''),
  )
  if (permitidas.size === 0) {
    throw new ErroDeConfiguracaoDoWorker('FLOW_WORKER_TAREFAS não traz nenhum nome de tarefa')
  }
  const existentes = new Set(tarefas.map((t) => t.nome))
  const desconhecidas = [...permitidas].filter((nome) => !existentes.has(nome))
  if (desconhecidas.length > 0) {
    throw new ErroDeConfiguracaoDoWorker(
      `Tarefa desconhecida ou de módulo desligado em FLOW_WORKER_TAREFAS: ${desconhecidas.join(', ')}`,
    )
  }
  return tarefas.filter((t) => permitidas.has(t.nome))
}

export function criarTarefasDoCiclo(d: {
  obterFonte: () => FonteGitHub | null
  intervaloMs: number
  ativos?: ReadonlySet<ModuloId>
  /** Ambiente do worker: FLOW_WORKER_TAREFAS (D101) e, para o Canvas, DOOP_URL_INTERNA e DOOP_CHAVE (D85). */
  env?: NodeJS.ProcessEnv
}): readonly TarefaDoWorker[] {
  const ativos = d.ativos ?? modulosAtivos()
  const env = d.env ?? process.env
  let ultimaSincroniaDoCanvas: number | null = null
  let ultimaLiberacao: number | null = null
  let doop: ClienteDoop | null = null
  // Em memória do processo: depois de reiniciar, a limpeza roda no primeiro ciclo.
  let ultimaLimpezaDeArquivos: number | null = null
  let ultimaRecuperacaoDeAnexos: number | null = null
  let ultimaMarcacaoDePartes: number | null = null
  let ultimoArquivamento: number | null = null
  let ultimaLimpezaDeConversas: number | null = null
  let ultimaLeituraDoGlitchTip: number | null = null
  let ultimaRetencaoDeOriginais: number | null = null
  const tarefas: readonly TarefaDoWorker[] = [
    {
      nome: 'processar-eventos-de-webhook',
      modulo: 'github',
      async executar(agora) {
        // Só marca repositórios e catálogo; a reconciliação seguinte lê o estado atual do GitHub.
        const resumo = await processarEventosDeWebhook(agora)
        if (resumo.processados + resumo.falhas + resumo.removidos > 0) {
          log.info({ tarefa: 'processar-eventos-de-webhook', ...resumo }, 'eventos de webhook')
        }
      },
    },
    {
      nome: 'avaliar-gates-da-fabrica',
      modulo: 'fabrica-operacao',
      async executar(agora) {
        // demanda encerrada não recebe mais trabalho: as etapas abertas dela saem antes de qualquer merge
        const canceladas = await cancelarEtapasDeDemandasEncerradas()
        if (canceladas > 0)
          log.info(
            { tarefa: 'avaliar-gates-da-fabrica', canceladas },
            'etapas de demanda encerrada',
          )
        // F2b: PR de sessão com o rótulo `fila` entra na mesma fila que os da Fábrica
        const sessoes = await receberPrsDeSessao(d.obterFonte(), agora)
        if (sessoes.entraram > 0)
          log.info({ tarefa: 'avaliar-gates-da-fabrica', ...sessoes }, 'PRs de sessão na fila')
        // Fábrica 2.0: decide e mergeia pelo SHA as etapas com PR aberto e evidências completas.
        const r = await avaliarEtapasEmGates(d.obterFonte(), agora)
        if (r.mergeadas > 0)
          log.info({ tarefa: 'avaliar-gates-da-fabrica', ...r }, 'gates da Fábrica')
        // F3: a etapa que estourou o orçamento para; o planejamento a refaz ou o dono decide
        const estouradas = await aplicarOrcamentos(agora)
        if (estouradas > 0)
          log.info({ tarefa: 'avaliar-gates-da-fabrica', estouradas }, 'orçamento por etapa')
        // a trava da máquina não tem quem a retome: volta sozinha depois de um tempo, ou vai ao dono
        const ambiente = await voltarTravasDeAmbiente(agora)
        if (ambiente.voltaram + ambiente.aoDono > 0)
          log.info({ tarefa: 'avaliar-gates-da-fabrica', ...ambiente }, 'travas da máquina')
      },
    },
    {
      nome: 'sincronizar-demandas-v2',
      modulo: 'fabrica-operacao',
      async executar(agora) {
        // Fábrica 2.0: leva as demandas do motor novo de "recebida" até "no ar" pelos eventos de sempre.
        const r = await sincronizarDemandasV2(agora)
        if (r.passos > 0)
          log.info({ tarefa: 'sincronizar-demandas-v2', ...r }, 'demandas do motor novo')
      },
    },
    {
      nome: 'reconciliar-github',
      modulo: 'github',
      async executar(agora) {
        const resultado = await executarCiclo(d.obterFonte(), agora, d.intervaloMs)
        if (resultado.catalogo || resultado.repositorios > 0) {
          log.info(
            { tarefa: 'reconciliar-github', ...resultado },
            'ciclo de reconciliação do GitHub',
          )
        }
      },
    },
    {
      nome: 'sincronizar-execucoes-warren',
      modulo: 'desenvolvimento',
      async executar(agora) {
        // Os repositórios lidos e as contagens saem no log da própria sincronização.
        await sincronizarExecucoesWarren(d.obterFonte(), agora, d.intervaloMs)
      },
    },
    {
      nome: 'processar-fila-de-publicacao',
      modulo: 'fila-de-publicacao',
      async executar(agora) {
        const { repositorios, ...contagens } = await processarFilaDePublicacao(
          d.obterFonte(),
          agora,
        )
        if (Object.values(contagens).some((n) => n > 0)) {
          log.info(
            { tarefa: 'processar-fila-de-publicacao', repositorios, ...contagens },
            'fila de publicação processada',
          )
        }
      },
    },
    {
      nome: 'sincronizar-deployments',
      modulo: 'ambientes',
      async executar(agora) {
        const resumo = await sincronizarDeployments(d.obterFonte(), agora, d.intervaloMs)
        if (resumo.repositorios > 0) {
          log.info({ tarefa: 'sincronizar-deployments', ...resumo }, 'deployments sincronizados')
        }
      },
    },
    {
      nome: 'calcular-presencas',
      modulo: 'ambientes',
      async executar(agora) {
        const resumo = await calcularPresencas(d.obterFonte(), agora, d.intervaloMs)
        if (resumo.repositorios > 0) {
          log.info({ tarefa: 'calcular-presencas', ...resumo }, 'presenças calculadas')
        }
      },
    },
    tarefaAtualizarFila,
    {
      nome: 'executar-tarefas-github',
      modulo: 'homologacao',
      async executar(agora) {
        const resumo = await executarTarefasGitHub(d.obterFonte(), agora)
        if (resumo.concluidas + resumo.adiadas + resumo.falhas > 0) {
          log.info({ tarefa: 'executar-tarefas-github', ...resumo }, 'tarefas no GitHub executadas')
        }
      },
    },
    {
      nome: 'detectar-retestes',
      modulo: 'homologacao',
      async executar(agora) {
        const resumo = await detectarRetestes(agora)
        if (resumo.retestes > 0) {
          log.info({ tarefa: 'detectar-retestes', ...resumo }, 'retestes detectados')
        }
      },
    },
    {
      nome: 'calcular-composicoes',
      modulo: 'publicacao',
      async executar(agora) {
        const resumo = await calcularComposicoes(d.obterFonte(), agora)
        if (resumo.calculadas + resumo.revogadas + resumo.falhas > 0) {
          log.info({ tarefa: 'calcular-composicoes', ...resumo }, 'composições calculadas')
        }
      },
    },
    {
      nome: 'detectar-divergencias',
      modulo: 'publicacao',
      async executar(agora) {
        const resumo = await detectarDivergencias(agora)
        if (resumo.novas > 0) {
          log.info(
            { tarefa: 'detectar-divergencias', ...resumo },
            'divergências de deploy detectadas',
          )
        }
      },
    },
    {
      nome: 'limpar-arquivos-de-demandas',
      modulo: 'demandas',
      async executar(agora) {
        if (
          ultimaLimpezaDeArquivos !== null &&
          agora.getTime() - ultimaLimpezaDeArquivos < INTERVALO_DA_LIMPEZA_DE_ARQUIVOS_MS
        ) {
          return
        }
        const resumo = await limparArquivosDeDemandas(agora)
        ultimaLimpezaDeArquivos = agora.getTime()
        if (resumo.capturas + resumo.parciais + resumo.anexosDeRelatos > 0) {
          log.info(
            { tarefa: 'limpar-arquivos-de-demandas', ...resumo },
            'arquivos de demandas limpos',
          )
        }
      },
    },
    {
      nome: 'reter-originais-do-conhecimento',
      modulo: 'conhecimento',
      async executar(agora) {
        // K2: áudio e vídeo saem depois de 90 dias ou com o disco apertado; a transcrição fica.
        if (
          ultimaRetencaoDeOriginais !== null &&
          agora.getTime() - ultimaRetencaoDeOriginais < INTERVALO_DA_LIMPEZA_DE_ARQUIVOS_MS
        ) {
          return
        }
        const r = await reterOriginais(agora)
        ultimaRetencaoDeOriginais = agora.getTime()
        if (r.apagados > 0) {
          log.info({ tarefa: 'reter-originais-do-conhecimento', ...r }, 'originais apagados')
        }
      },
    },
    {
      nome: 'marcar-partes-sem-publicacao',
      modulo: 'demandas',
      async executar(agora) {
        if (
          ultimaMarcacaoDePartes !== null &&
          agora.getTime() - ultimaMarcacaoDePartes < INTERVALO_DA_MARCACAO_DE_PARTES_MS
        ) {
          return
        }
        const marcadas = await marcarPartesSemPublicacao(agora)
        ultimaMarcacaoDePartes = agora.getTime()
        if (marcadas > 0) {
          log.info({ tarefa: 'marcar-partes-sem-publicacao', marcadas }, 'partes sem publicação')
        }
      },
    },
    {
      nome: 'decidir:arquivar',
      modulo: 'decidir',
      async executar(agora) {
        if (
          ultimoArquivamento !== null &&
          agora.getTime() - ultimoArquivamento < INTERVALO_DO_ARQUIVAMENTO_MS
        ) {
          return
        }
        const encerradas = await arquivarConversasResolvidas(agora)
        ultimoArquivamento = agora.getTime()
        let parciais = 0
        if (
          ultimaLimpezaDeConversas === null ||
          agora.getTime() - ultimaLimpezaDeConversas >= INTERVALO_DA_LIMPEZA_DE_ARQUIVOS_MS
        ) {
          parciais = await limparParciaisDeConversas(agora)
          ultimaLimpezaDeConversas = agora.getTime()
        }
        if (encerradas + parciais > 0) {
          log.info(
            { tarefa: 'decidir:arquivar', encerradas, parciais },
            'conversas do Decidir arquivadas',
          )
        }
      },
    },
    {
      nome: 'avisar-do-plantao',
      modulo: 'decidir',
      // D93: o que é técnico não vai ao Decidir; o plantão avisa uma vez por item (chave `item:<id>`), e um
      // ciclo com mais de 3 avisos novos manda um resumo só (D84: nada de rajada no Telegram).
      async executar(agora) {
        const novos = await avisarVarios(
          (await itensDoPlantao(agora)).map((item) => ({
            chave: chaveDoAvisoDoItem(item),
            titulo: item.titulo,
            projeto: item.projeto,
            href: hrefDoItem(item),
          })),
          agora,
        )
        if (novos.length > 0) {
          log.info({ tarefa: 'avisar-do-plantao', novos: novos.length }, 'avisos do plantão')
        }
      },
    },
    {
      nome: 'buscar-erros-do-glitchtip',
      modulo: 'erros',
      async executar(agora) {
        if (
          ultimaLeituraDoGlitchTip !== null &&
          agora.getTime() - ultimaLeituraDoGlitchTip < INTERVALO_DA_LEITURA_DO_GLITCHTIP_MS
        ) {
          return
        }
        ultimaLeituraDoGlitchTip = agora.getTime()
        const resumo = await buscarErrosDoGlitchTip(agora)
        const { projetos, ...contagens } = resumo
        if (Object.values(contagens).some((n) => n > 0)) {
          log.info(
            { tarefa: 'buscar-erros-do-glitchtip', projetos, ...contagens },
            'erros do GlitchTip lidos',
          )
        }
      },
    },
    {
      nome: 'buscar-relatos',
      modulo: 'relatos',
      // A cada tique; a trava de 60 s por sistema é do banco.
      executar: buscarRelatosDosSistemas,
    },
    {
      nome: 'criar-tarefas-de-bug',
      modulo: 'triagem',
      async executar(agora) {
        // D102: cria no painel a tarefa de cada ticket decidido; o log sai da própria tarefa.
        await criarTarefasDeBug(agora)
      },
    },
    {
      nome: 'ler-status-das-tarefas',
      modulo: 'triagem',
      // Antes do andamento: o aviso deste ciclo já sai com o status lido agora.
      async executar(agora) {
        await lerStatusDasTarefas(agora)
      },
    },
    {
      nome: 'enviar-andamento',
      modulo: 'relatos',
      executar: enviarAndamentoDosRelatos,
    },
    {
      nome: 'recuperar-anexos-de-relatos',
      modulo: 'relatos',
      async executar(agora) {
        if (
          ultimaRecuperacaoDeAnexos !== null &&
          agora.getTime() - ultimaRecuperacaoDeAnexos < INTERVALO_DA_RECUPERACAO_DE_ANEXOS_MS
        ) {
          return
        }
        const resumo = await recuperarAnexosDosRelatos(agora)
        ultimaRecuperacaoDeAnexos = agora.getTime()
        if (resumo.copiados + resumo.falhas > 0) {
          log.info(
            { tarefa: 'recuperar-anexos-de-relatos', ...resumo },
            'anexos de relatos recuperados',
          )
        }
      },
    },
    // as filhas do plano mestre são do motor v2: sem a Fábrica 2.0, a tarefa não existe (E14b)
    ...(ativos.has('fabrica-operacao')
      ? [
          {
            nome: 'liberar-demandas-do-plano',
            modulo: 'estudio' as const,
            async executar(agora: Date) {
              if (
                ultimaLiberacao !== null &&
                agora.getTime() - ultimaLiberacao < INTERVALO_DA_LIBERACAO_MS
              ) {
                return
              }
              ultimaLiberacao = agora.getTime()
              const r = await liberarDemandasDosPlanos(agora)
              if (r.liberadas + r.umas > 0) {
                log.info({ tarefa: 'liberar-demandas-do-plano', ...r }, 'filhas do plano liberadas')
              }
              // o plano de etapa do roteiro aprovado pelo crítico abre as filhas sozinho (pacotes grandes)
              const etapas = await abrirEtapasAprovadas(agora)
              if (etapas > 0) {
                log.info(
                  { tarefa: 'liberar-demandas-do-plano', etapas },
                  'etapas do roteiro abertas',
                )
              }
            },
          },
        ]
      : []),
    ...(doopConfigurado(env)
      ? [
          {
            nome: 'sincronizar-canvas-doop',
            modulo: 'estudio' as const,
            async executar(agora: Date) {
              if (
                ultimaSincroniaDoCanvas !== null &&
                agora.getTime() - ultimaSincroniaDoCanvas < INTERVALO_DA_SINCRONIA_MS
              ) {
                return
              }
              ultimaSincroniaDoCanvas = agora.getTime()
              doop ??= clienteDoop(env)
              const r = await sincronizarCanvases(doop, agora)
              if (r.acoes + r.falhas > 0) {
                log.info(
                  { tarefa: 'sincronizar-canvas-doop', ...r },
                  'Canvas sincronizado com o Doop',
                )
              }
            },
          },
        ]
      : []),
  ]
  return somentePermitidas(
    tarefas.filter((t) => ativos.has(t.modulo)),
    env,
  )
}

export const TAREFAS_DO_CICLO: readonly TarefaDoWorker[] = criarTarefasDoCiclo({
  obterFonte: () => obterFonteGitHub(process.env),
  intervaloMs: Number(process.env.GITHUB_INTERVALO_MS) || INTERVALO_PADRAO_MS,
})

export async function executarTarefas(
  tarefas: readonly TarefaDoWorker[],
  agora: Date,
): Promise<{ nome: string; resultado: 'ok' | 'falha' }[]> {
  const resultados: { nome: string; resultado: 'ok' | 'falha' }[] = []
  for (const tarefa of tarefas) {
    try {
      await tarefa.executar(agora)
      resultados.push({ nome: tarefa.nome, resultado: 'ok' })
    } catch (err) {
      log.error({ tarefa: tarefa.nome, erro: resumirErroParaLog(err) }, 'tarefa do worker falhou')
      resultados.push({ nome: tarefa.nome, resultado: 'falha' })
    }
  }
  return resultados
}
