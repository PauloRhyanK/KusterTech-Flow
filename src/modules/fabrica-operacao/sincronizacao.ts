/**
 * Tarefa do worker do Flow que faz as demandas do motor novo andarem: lê a foto de cada uma, pede o
 * próximo passo à regra pura (`demandas-v2.ts`) e o aplica pelos mesmos caminhos que o kit legado usava
 * (`registrarEvento` com ator `fabrica`, contrato 2; `registrarChegada` na fila). Também confere a versão
 * no ar dos repositórios que se publicam sozinhos, para a fila fechar as partes que chegam por versão.
 */
import type { EventoAplicavel } from '@/modules/demandas/transicoes'
import { fecharDemandaSeNoAr } from '@/modules/demandas/partes-no-ar'
import { db } from '@/lib/db'
import { categoriaDaTrava, ehTravaDeNegocio } from './trava'
import { log } from '@/lib/log'
import type { EtapaDefinida } from '@/modules/demandas/model'
import { proporAprendizadoDaEntrega } from '@/modules/conhecimento/service'
import { registrarEvento } from '@/modules/demandas/service'
import { registrarChegada } from '@/modules/fila-de-publicacao/recepcao'
import { resumirErroParaLog } from '@/modules/github/model'
import { parteDoTeste } from './teste'
import { ehEtapaDescartada } from './etapas'
import { proximoPasso, type FotoDaDemandaV2 } from './demandas-v2'
import { testeEsgotado } from './falhas'
import { MAX_FALHAS_DO_TESTE, inicioDasTentativas } from './planejamento'
import { decidirDesenhoDaEtapa, devolverDesenho } from './service'
import { REVISOES_PENDENTES } from './plano'
import {
  ehInstrucaoDoDono,
  pedidoDaRetomada,
  retomadaDaExterna,
  type EstadoDaEtapa,
} from './etapas'

const PASSOS_POR_CICLO = 6
const PR = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/

async function fotografar(demandaId: string): Promise<{
  foto: FotoDaDemandaV2
  parteId: string
  repositorioId: string
  aprovadaPorId: string | null
  revisaoId: string | null
  /** Todas as partes, pela chave (M5c). */
  partes: Map<string, { id: string; repositorioId: string }>
  aprendizado: {
    projetoId: string
    titulo: string
    resumo: string
    versao: string
    origemUrl: string | null
  }
} | null> {
  const d = await db.demanda.findUnique({
    where: { id: demandaId },
    select: {
      etapaAtual: true,
      etapas: true,
      espera: true,
      esperaMotivo: true,
      encerrada: true,
      tipo: true,
      criadaPorId: true,
      titulo: true,
      projetoId: true,
      versaoDoDesenho: true,
      desenhoAprovado: true,
      telasAprovadas: true,
      modeloEscolhido: true,
      partes: {
        orderBy: { ordem: 'asc' },
        select: {
          id: true,
          chave: true,
          objetivo: true,
          ordem: true,
          dependeDe: true,
          estado: true,
          chegaAoAr: true,
          pedidoId: true,
          commitAlvo: true,
          repositorioId: true,
          repositorio: {
            select: {
              nomeCompleto: true,
              qaNaConfig: true,
              configuracaoDePublicacao: { select: { deployAutomatico: true } },
            },
          },
        },
      },
      planoOperacional: {
        select: {
          _count: {
            select: { revisoes: { where: { estado: { in: [...REVISOES_PENDENTES] } } } },
          },
          revisoes: {
            where: { aprovadaEm: { not: null } },
            orderBy: { numero: 'desc' },
            take: 1,
            select: {
              id: true,
              numero: true,
              conteudo: true,
              aprovadaPorId: true,
              aprovadaPelaPolitica: true,
              etapas: {
                select: {
                  id: true,
                  chave: true,
                  tipo: true,
                  instrucoes: true,
                  falhasTecnicas: true,
                  correcoes: true,
                  modeloForcado: true,
                  externa: true,
                  estado: true,
                  prUrl: true,
                  motivo: true,
                  arquivoId: true,
                  criadaEm: true,
                  repositorio: {
                    select: {
                      nomeCompleto: true,
                      configuracaoDePublicacao: { select: { deployAutomatico: true } },
                    },
                  },
                  _count: { select: { execucoes: true } },
                },
              },
            },
          },
        },
      },
    },
  })
  // a de entrada é a primeira viva; as descartadas ficam na foto para o problema da demanda
  const parte = d?.partes.find((p) => p.estado !== 'DESCARTADA')
  if (!d || !parte) return null
  // o teste no navegador roda na parte com `qa` na config (ambiente temporário) ou na que chega ao ar
  // sozinha (site no ar); sem nenhuma, o dono confere as telas
  const doTeste = parteDoTeste(
    d.partes.map((p) => ({
      ...p,
      deployAutomatico: p.repositorio.configuracaoDePublicacao?.deployAutomatico === true,
      qaNaConfig: p.repositorio.qaNaConfig,
    })),
  )
  const testavel = doTeste?.parte ?? parte
  const revisao = d.planoOperacional?.revisoes[0] ?? null
  const marco =
    (d.etapas as unknown as EtapaDefinida[]).find((e) => e.chave === d.etapaAtual)?.marco ?? null

  const merges: FotoDaDemandaV2['merges'] = {}
  for (const e of revisao?.etapas ?? []) {
    const casa = PR.exec(e.prUrl ?? '')
    if (!casa) continue
    const pr = await db.pullRequestGitHub.findFirst({
      where: {
        numero: Number(casa[2]),
        repositorio: { nomeCompleto: { equals: casa[1], mode: 'insensitive' } },
      },
      select: { shaMerge: true, mergeadoNoGitHub: true },
    })
    merges[e.prUrl!] = {
      numero: Number(casa[2]),
      sha: pr?.mergeadoNoGitHub ? (pr.shaMerge ?? null) : null,
      em: pr?.mergeadoNoGitHub?.toISOString() ?? null,
    }
  }
  const travasEmitidas = await db.eventoDaDemanda.count({
    where: { demandaId, tipo: 'travada', idExterno: { startsWith: `v2:${demandaId}:` } },
  })
  const trava = await db.eventoDaDemanda.findFirst({
    where: { demandaId, tipo: 'travada', idExterno: { startsWith: `v2:${demandaId}:` } },
    orderBy: { seq: 'desc' },
    select: { idExterno: true },
  })
  // a primeira etapa bloqueada leva as execuções: os fatos da trava para o Decidir (D3)
  // a trava de negócio vem antes da de manutenção: uma máquina travada não esconde uma decisão do dono
  const bloqueadas = revisao?.etapas.filter((e) => e.estado === 'bloqueada') ?? []
  const bloqueada =
    bloqueadas.find((e) => ehTravaDeNegocio(categoriaDaTrava(e.motivo, null))) ??
    bloqueadas[0] ??
    null
  const travaDaEtapa = bloqueada
    ? {
        chave: bloqueada.chave,
        tipo: bloqueada.tipo,
        instrucoes: bloqueada.instrucoes,
        motivo: bloqueada.motivo,
        prUrl: bloqueada.prUrl,
        falhasTecnicas: bloqueada.falhasTecnicas,
        correcoes: bloqueada.correcoes,
        externa: bloqueada.externa,
        execucoes: await db.execucaoOperacional.findMany({
          where: { etapaId: bloqueada.id, encerradaEm: { not: null } },
          orderBy: { encerradaEm: 'desc' },
          take: 6,
          select: {
            finalidade: true,
            encerradaEm: true,
            resultado: true,
            executor: true,
            modelo: true,
          },
        }),
        // o modelo em que a etapa roda (D7), com a mesma regra de "Tentar com o modelo mais forte"
        modeloAtual: await (async () => {
          const ultima = await db.execucaoOperacional.findFirst({
            where: {
              etapaId: bloqueada.id,
              finalidade: 'executar',
              encerradaEm: { not: null },
              modelo: { not: null },
            },
            orderBy: { encerradaEm: 'desc' },
            select: { executor: true, modelo: true },
          })
          return ultima
            ? `${ultima.executor}:${ultima.modelo}`
            : (bloqueada.modeloForcado ?? d.modeloEscolhido)
        })(),
      }
    : null
  const falhasDoTeste =
    testavel.commitAlvo === null
      ? []
      : await db.turnoDePlanejamento.findMany({
          where: {
            demandaId,
            finalidade: 'testar',
            motivo: `commit:${testavel.commitAlvo}`,
            falhou: true,
            iniciadoEm: { gt: await inicioDasTentativas(db, demandaId) },
          },
          select: { falhou: true, resultado: true, iniciadoEm: true },
        })
  const conteudo = (revisao?.conteudo ?? {}) as Record<string, unknown>
  // desenho: a primeira etapa de desenho do plano, se o arquivo dela já foi para a demanda, e o último ajuste
  const etapaDeDesenho =
    [...(revisao?.etapas ?? [])]
      .filter((e) => e.tipo === 'desenho')
      .sort((a, b) => a.criadaEm.getTime() - b.criadaEm.getTime())[0] ?? null
  const enviado =
    etapaDeDesenho?.arquivoId != null &&
    (await db.eventoDaDemanda.count({
      where: { demandaId, idExterno: `v2:${demandaId}:desenho:${etapaDeDesenho.arquivoId}` },
    })) > 0
  const ajuste = await db.eventoDaDemanda.findFirst({
    where: { demandaId, tipo: 'ajuste_pedido' },
    orderBy: { seq: 'desc' },
    select: { dados: true },
  })
  const dadosDoAjuste = ajuste?.dados as { versao?: unknown; texto?: unknown } | undefined
  const entregas = Array.isArray(conteudo.entregas)
    ? conteudo.entregas.filter((x): x is string => typeof x === 'string')
    : []
  const prs = (revisao?.etapas ?? []).map((e) => e.prUrl).filter((u): u is string => u !== null)
  return {
    aprendizado: {
      projetoId: d.projetoId,
      titulo: d.titulo,
      resumo: [
        typeof conteudo.objetivo === 'string' ? conteudo.objetivo : null,
        ...entregas.map((e) => `- ${e}`),
        ...(prs.length > 0 ? [`PRs: ${prs.join(', ')}`] : []),
      ]
        .filter((x) => x !== null)
        .join('\n'),
      versao: parte.commitAlvo ?? 'sem commit',
      origemUrl: prs[0] ?? null,
    },
    parteId: parte.id,
    repositorioId: parte.repositorioId,
    partes: new Map(d.partes.map((p) => [p.chave, { id: p.id, repositorioId: p.repositorioId }])),
    revisaoId: revisao?.id ?? null,
    // plano aprovado pela política não tem quem aprovou: quem abriu a demanda responde pela publicação
    aprovadaPorId: revisao?.aprovadaPorId ?? d.criadaPorId ?? null,
    foto: {
      marco,
      espera: d.espera,
      esperaMotivo: d.esperaMotivo,
      encerrada: d.encerrada !== null,
      tipo: d.tipo?.toLowerCase() ?? null,
      revisao: revisao
        ? {
            id: revisao.id,
            numero: revisao.numero,
            triagem: conteudo.triagem ?? null,
            aprovadaPorId: revisao.aprovadaPorId,
            aprovadaPelaPolitica: revisao.aprovadaPelaPolitica,
          }
        : null,
      // a parte que o dono descartou (e quem dependia dela) saiu do plano: a demanda segue com as outras
      etapas: (revisao?.etapas ?? [])
        .filter((e) => !ehEtapaDescartada(e))
        .map((e) => ({
          chave: e.chave,
          estado: e.estado as EstadoDaEtapa,
          prUrl: e.prUrl,
          motivo: e.motivo,
          tentativas: e._count.execucoes,
          repositorio: e.repositorio.nomeCompleto,
          tipo: e.tipo,
        })),
      partes: d.partes.map((p) => ({
        chave: p.chave,
        repositorio: p.repositorio.nomeCompleto,
        estado: p.estado,
        chegaAoAr: p.chegaAoAr,
        pedidoId: p.pedidoId,
        commitAlvo: p.commitAlvo,
        objetivo: p.objetivo ?? undefined,
        ordem: p.ordem,
        dependeDe: p.dependeDe,
        semPublicacao: p.repositorio.configuracaoDePublicacao === null,
      })),
      reposComMerge: [
        ...new Set(
          (
            await db.etapaOperacional.findMany({
              where: { estado: 'mergeada', revisao: { plano: { demandaId } } },
              select: { repositorio: { select: { nomeCompleto: true } } },
            })
          ).map((e) => e.repositorio.nomeCompleto),
        ),
      ],
      chegadaPorRepositorio: Object.fromEntries(
        (revisao?.etapas ?? []).map((e) => [
          e.repositorio.nomeCompleto,
          e.repositorio.configuracaoDePublicacao?.deployAutomatico ? 'versao' : 'publicacao',
        ]),
      ),
      merges,
      parte: {
        chave: parte.chave,
        repositorio: parte.repositorio.nomeCompleto,
        estado: parte.estado,
        chegaAoAr: parte.chegaAoAr,
        pedidoId: parte.pedidoId,
        commitAlvo: parte.commitAlvo,
      },
      ultimaTrava: trava?.idExterno.slice(`v2:${demandaId}:`.length) ?? null,
      travasEmitidas,
      replanejando: (d.planoOperacional?._count.revisoes ?? 0) > 0,
      desenho: etapaDeDesenho
        ? {
            estado: etapaDeDesenho.estado as EstadoDaEtapa,
            arquivoId: etapaDeDesenho.arquivoId,
            enviado,
          }
        : null,
      versaoDoDesenho: d.versaoDoDesenho,
      desenhoAprovado: d.desenhoAprovado,
      telasAprovadas: d.telasAprovadas.length,
      teste: {
        possivel: doTeste !== null && Array.isArray(conteudo.qa) && conteudo.qa.length > 0,
        // falha da máquina não gasta tentativa, até o teto de segurança (D2)
        esgotado: testavel.commitAlvo !== null && testeEsgotado(falhasDoTeste, MAX_FALHAS_DO_TESTE),
        falhas: falhasDoTeste.map((t) => ({ em: t.iniciadoEm, resultado: t.resultado })),
      },
      travaDaEtapa,
      ultimoAjuste:
        typeof dadosDoAjuste?.versao === 'number' && typeof dadosDoAjuste.texto === 'string'
          ? { versao: dadosDoAjuste.versao, texto: dadosDoAjuste.texto }
          : null,
    },
  }
}

/** Aplica um passo; devolve se dá para continuar no mesmo ciclo. */
async function aplicarPasso(demandaId: string, agora: Date): Promise<boolean> {
  const lido = await fotografar(demandaId)
  if (!lido) return false
  const passo = proximoPasso(lido.foto)
  if (passo === null) return false
  if (passo.tipo === 'desenho') {
    // a decisão do dono sobre o desenho chega à etapa: aprovado libera o código; ajuste volta ao agente
    return lido.revisaoId !== null && (await decidirDesenhoDaEtapa(lido.revisaoId, passo.decisao))
  }
  if (passo.tipo === 'publicar') {
    // a parte que publica (M5c: cada repositório a sua); sem nome, a de entrada
    const alvo = passo.parte ? lido.partes.get(passo.parte) : undefined
    const parteId = alvo?.id ?? lido.parteId
    const repositorioId = alvo?.repositorioId ?? lido.repositorioId
    const config = await db.configuracaoDePublicacao.findUnique({
      where: { repositorioId },
      select: { modoPadrao: true, baseRedefinidaEm: true },
    })
    // repositório sem publicação configurada: no ar ao mergear (decisão do dono, M6). A parte fica no ar
    // com o commit do merge; a demanda fecha pelo mesmo caminho da fila (`fecharDemandaSeNoAr`).
    if (config === null) {
      const { count } = await db.parteDaDemanda.updateMany({
        // NAO_CHEGOU sem pedido: a parte passou do prazo esperando (ex.: as telas à espera da conferência)
        where: {
          id: parteId,
          estado: { in: ['FEITA', 'PUBLICANDO', 'NAO_CHEGOU'] },
          pedidoId: null,
        },
        data: {
          estado: 'NO_AR',
          noArEm: agora,
          commitNoAr: passo.commit,
          motivo: 'no ar ao mergear (repositório sem publicação configurada)',
        },
      })
      return count > 0
    }
    // a fila registra o pedido em nome de quem aprovou. Sem responsável (PR de sessão, plano aprovado pela
    // política), o pedido é do próprio Flow: antes a demanda travava em "ninguém responde pela publicação" e ia
    // ao dono só para ele apertar "Retomar", que não resolvia
    await registrarChegada(
      repositorioId,
      lido.aprovadaPorId === null ? { sistema: true } : { usuarioId: lido.aprovadaPorId },
      { commit: passo.commit, descricao: 'Entrega da Fábrica 2.0' },
      demandaId,
      config,
      agora,
      parteId,
    )
    // só segue se o pedido ficou ligado à parte; senão o próximo ciclo pediria de novo
    const parte = await db.parteDaDemanda.findUnique({
      where: { id: parteId },
      select: { pedidoId: true },
    })
    if (parte?.pedidoId === null || parte?.pedidoId === undefined) {
      log.warn({ demandaId }, 'fábrica 2.0: o pedido de publicação não ficou ligado à parte')
      return false
    }
    return true
  }
  // a decisão do dono (aprovou o plano na conversa) é registrada como dele, com quem aprovou
  const r = await registrarEvento({
    demandaId,
    idExterno: `v2:${demandaId}:${passo.chave}`,
    evento: { ...passo.evento, ator: passo.peloDono ? 'paulo' : 'fabrica' } as EventoAplicavel & {
      ator: 'fabrica' | 'paulo'
    },
    origem: passo.peloDono ? 'paulo' : 'fabrica',
    ...(passo.peloDono ? { usuarioId: passo.peloDono } : {}),
    em: agora,
    contrato: 2,
  })
  if (r.resultado === 'aplicado' && passo.chave.startsWith('entregue:')) {
    // o que foi entregue vira proposta de conhecimento do projeto (curadoria confirma depois); uma falha
    // aqui não pode parar a demanda, que já avançou
    try {
      await proporAprendizadoDaEntrega(db, { demandaId, ...lido.aprendizado })
    } catch (erro) {
      log.warn(
        { demandaId, erro: resumirErroParaLog(erro) },
        'fábrica 2.0: proposta de conhecimento da entrega não gravada',
      )
    }
  }
  if (r.resultado === 'recusado' && passo.evento.tipo === 'desenho_pronto' && lido.revisaoId) {
    // recusado sempre do mesmo jeito: o desenho volta para o agente em vez de parar a sincronização
    await devolverDesenho(lido.revisaoId, 'motivo' in r ? String(r.motivo) : 'recusado')
  }
  if (r.resultado !== 'aplicado') {
    log.warn(
      {
        demandaId,
        passo: passo.chave,
        resultado: r.resultado,
        motivo: 'motivo' in r ? r.motivo : null,
      },
      'fábrica 2.0: passo da demanda não aplicado',
    )
    return false
  }
  return true
}

/** A versão no ar dos repositórios que se publicam sozinhos (D76): só aceita `{"commit": "<sha>"}`. */
export async function conferirVersoesAutomaticas(
  agora: Date,
  buscar: typeof fetch = fetch,
): Promise<number> {
  const configs = await db.configuracaoDePublicacao.findMany({
    where: { deployAutomatico: true, urlDaVersao: { not: null } },
    select: { repositorioId: true, urlDaVersao: true, versaoNoAr: true },
  })
  let conferidas = 0
  for (const c of configs) {
    try {
      const resposta = await buscar(c.urlDaVersao!, {
        signal: AbortSignal.timeout(5_000),
        cache: 'no-store',
      })
      if (!resposta.ok) continue
      const corpo = (await resposta.json()) as { commit?: unknown }
      if (typeof corpo.commit !== 'string' || !/^[0-9a-f]{40}$/.test(corpo.commit)) continue
      await db.configuracaoDePublicacao.update({
        where: { repositorioId: c.repositorioId },
        data: { versaoNoAr: corpo.commit, versaoConferidaEm: agora },
      })
      conferidas++
    } catch (erro) {
      log.warn({ erro: resumirErroParaLog(erro) }, 'fábrica 2.0: versão no ar ilegível')
    }
  }
  return conferidas
}

/**
 * "Tentar de novo" do dono vale para as etapas: as que bloquearam antes da última retomada voltam a
 * pendente com as falhas técnicas, as correções e o orçamento zerados (uma nova chance inteira). Bloqueio depois dela trava.
 */
async function destravarEtapasRetomadas(demandaId: string): Promise<void> {
  const retomada = await db.eventoDaDemanda.findFirst({
    where: { demandaId, tipo: 'retomada' },
    orderBy: { seq: 'desc' },
    select: { em: true, dados: true },
  })
  if (!retomada) return
  const travadas = await db.etapaOperacional.findMany({
    where: {
      estado: 'bloqueada',
      atualizadaEm: { lt: retomada.em },
      revisao: { estado: 'aprovada', plano: { demandaId } },
    },
    select: { id: true, motivo: true, pedidoDeCorrecao: true, externa: true },
  })
  // o texto do dono ao retomar vira a instrução da próxima tentativa (D6)
  const resposta = (retomada.dados as { resposta?: unknown } | null)?.resposta
  for (const e of travadas) {
    if (e.externa) {
      // F2b: o PR de sessão nunca volta ao agente
      const destino = retomadaDaExterna(typeof resposta === 'string' ? resposta : null)
      await db.etapaOperacional.updateMany({
        where: { id: e.id, estado: 'bloqueada' },
        data: { ...destino, proximaTentativaEm: null },
      })
      continue
    }
    const pedido = pedidoDaRetomada(typeof resposta === 'string' ? resposta : null, e.motivo)
    await db.etapaOperacional.updateMany({
      where: { id: e.id, estado: 'bloqueada' },
      data: {
        estado: 'pendente',
        falhasTecnicas: 0,
        falhasDeAmbiente: 0,
        correcoes: 0,
        // a chance é inteira: o orçamento recomeça aqui, senão a etapa que já gastou o dela bloqueia de novo
        // no ciclo seguinte e a retomada do dono não vale nada
        orcamentoDesde: retomada.em,
        motivo: null,
        proximaTentativaEm: null,
        // sem instrução nova, a instrução antiga não vai de novo (o pedido de um gate fica)
        ...(pedido
          ? { pedidoDeCorrecao: pedido }
          : ehInstrucaoDoDono(e.pedidoDeCorrecao)
            ? { pedidoDeCorrecao: null }
            : {}),
      },
    })
  }
}

/** Quanto a demanda de um PR de sessão reprovado espera a sessão corrigir e pôr o rótulo de novo. */
export const ESPERA_DA_SESSAO_MS = 2 * 60 * 60 * 1000

/** O dono recusou ou o PR foi fechado: não há correção a esperar. */
const SAIDA_DEFINITIVA =
  /^(PR de sessão reprovado: recusado pelo dono|o PR de sessão foi fechado sem merge)/

/**
 * Demanda de PR de sessão cuja etapa (externa) saiu da fila: ficava aberta em "desenvolvida" para sempre, sem
 * cartão e sem nada rodando. Recusada pelo dono ou com o PR fechado, encerra na hora; reprovada pelos gates,
 * encerra depois de `ESPERA_DA_SESSAO_MS` sem a sessão voltar. Se o PR voltar depois, nasce uma demanda nova.
 */
export function sessaoQueSaiu(
  etapas: { externa: boolean; estado: string; motivo: string | null; atualizadaEm: Date }[],
  agora: Date,
): boolean {
  if (etapas.length === 0 || !etapas.every((e) => e.externa && e.estado === 'cancelada'))
    return false
  return etapas.every(
    (e) =>
      SAIDA_DEFINITIVA.test(e.motivo ?? '') ||
      agora.getTime() - e.atualizadaEm.getTime() >= ESPERA_DA_SESSAO_MS,
  )
}

async function encerrarSessaoQueSaiu(demandaId: string, agora: Date): Promise<boolean> {
  const d = await db.demanda.findUnique({
    where: { id: demandaId },
    select: {
      origem: true,
      encerrada: true,
      planoOperacional: {
        select: {
          revisoes: {
            where: { aprovadaEm: { not: null } },
            orderBy: { numero: 'desc' },
            take: 1,
            select: {
              id: true,
              etapas: { select: { externa: true, estado: true, motivo: true, atualizadaEm: true } },
            },
          },
        },
      },
    },
  })
  const revisao = d?.planoOperacional?.revisoes[0]
  if (!d || d.origem !== 'SESSAO' || d.encerrada !== null || !revisao) return false
  if (!sessaoQueSaiu(revisao.etapas, agora)) return false
  const r = await registrarEvento({
    demandaId,
    idExterno: `sessao-saiu:${revisao.id}`,
    evento: { tipo: 'encerrada_pelo_paulo', dados: {}, ator: 'paulo' },
    origem: 'flow',
    em: agora,
  })
  return r.resultado !== 'recusado'
}

export async function sincronizarDemandasV2(
  agora: Date,
): Promise<{ demandas: number; passos: number }> {
  const demandas = await db.demanda.findMany({
    where: { motor: 'v2', encerrada: null, planoOperacional: { isNot: null } },
    select: { id: true },
  })
  let passos = 0
  for (const { id } of demandas) {
    try {
      if (await encerrarSessaoQueSaiu(id, agora)) continue
      await destravarEtapasRetomadas(id)
      for (let i = 0; i < PASSOS_POR_CICLO && (await aplicarPasso(id, agora)); i++) passos++
      // no ar ao mergear: com todas as partes no ar, a demanda fecha como faria a fila
      await db.$transaction((tx) => fecharDemandaSeNoAr(tx, id, agora))
    } catch (erro) {
      log.warn(
        { demandaId: id, erro: resumirErroParaLog(erro) },
        'fábrica 2.0: falha ao sincronizar a demanda',
      )
    }
  }
  await conferirVersoesAutomaticas(agora)
  return { demandas: demandas.length, passos }
}
