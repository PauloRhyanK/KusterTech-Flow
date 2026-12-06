/**
 * Leitura da tela 7 Crítico (E15b): a crítica da versão do plano mestre na mesa, o placar, os achados com as
 * decisões do dono, as rodadas e se dá para ir à aprovação (`podeAprovarPlanoMestre`, a mesma regra que a
 * aprovação confere de novo na transação). Leitor sem `desenvolvimento.ler` não lê; ideia que ele não vê (ou sem
 * plano mestre) responde `null` (a página dá 404).
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { moduloAtivo } from '@/lib/modulos'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { nomeDoModelo, valorDoModelo } from './especialistas'
import { podeVerIdeia } from './model'
import {
  achadosDaRevisao,
  chaveDoAchado,
  ehEstadoDoPlanoMestre,
  lerBaseDoPainel,
  lerCritica,
  MAX_RODADAS_DO_CRITICO,
  placar,
  podeAprovarPlanoMestre,
  rodadasDoPlano,
  type AcaoNoAchado,
  type AchadoNaTela,
  type ClasseDoAchado,
} from './plano-mestre'
import { painelDoPlano } from './turno-plano-mestre'
import { planoMestreDaIdeia } from './plano-mestre-leitura'

export const ESPERANDO_O_CRITICO = 'O crítico está revisando…'
export const ESPERANDO_O_PLANEJADOR = 'O planejador está corrigindo…'

export interface CriticaNaTela {
  ideia: { id: string; titulo: string }
  /** "Revisão independente · Claude Sonnet" (+ " · outra conta" quando a conta trocou). */
  quem: string
  /** O número da versão do plano que a crítica revisou. */
  versao: number | null
  placar: { bloqueadores: number; importantes: number; sugestoes: number }
  /** Bloqueadores e importantes, na ordem do crítico; sugestões à parte. */
  achados: AchadoNaTela[]
  sugestoes: string[]
  /** Achados da versão anterior que a versão nova resolveu ("Planejador corrigiu na versão N."). */
  corrigidos: { classe: ClasseDoAchado; titulo: string; versao: number }[]
  rodadas: { rodada: number; texto: string; atual: boolean }[]
  revisaoId: string | null
  /** As ações dos achados valem: a versão é a última, criticada, e ninguém está trabalhando nela. */
  decidir: boolean
  podeAprovar: { ok: true } | { ok: false; motivo: string }
  esperando: string | null
  /** Depois da 3ª rodada com bloqueador: aparece "Pedir correção ao planejador" com o texto do dono. */
  esperaODono: boolean
}

const juntar = (a: AchadoNaTela) => (a.detalhe ? `${a.titulo} ${a.detalhe}` : a.titulo)

export async function obterCritica(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<CriticaNaTela | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { id: true, titulo: true, clienteId: true, projetoId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const plano = await planoMestreDaIdeia(db, ideiaId, {
    include: {
      projeto: { select: { motorPadrao: true } },
      revisoes: { orderBy: { numero: 'asc' }, include: { decisoes: true } },
    },
  })
  const doPlano = (plano?.revisoes ?? []).filter(
    (r) => (r.conteudo as { tipo?: unknown } | null)?.tipo === 'plano_mestre',
  )
  // o plano que acabou de nascer (o "Pedir crítica" leva para cá) ainda sem versão: a tela diz que espera
  const naMesa = ['consolidando', 'em_critica', 'espera_o_dono', 'pronto'].includes(
    plano?.estado ?? '',
  )
  if (!plano || (doPlano.length === 0 && !naMesa)) return null

  const ultima = plano.revisoes.at(-1) ?? null
  // a versão mostrada: a última criticada (enquanto o planejador refaz, a crítica anterior continua na tela)
  const criticadas = doPlano.filter((r) => lerCritica(r.critica) !== null)
  const mostrada = criticadas.at(-1) ?? null
  const decisoesDe = (r: (typeof doPlano)[number]) =>
    r.decisoes.map((d) => ({
      indice: d.indice,
      acao: d.acao as AcaoNoAchado,
      nota: d.nota,
      por: d.decididoPorId ?? '',
      em: d.decididoEm,
    }))
  const todos = mostrada ? achadosDaRevisao(mostrada.critica, decisoesDe(mostrada)) : []
  const achados = todos.filter((a) => a.classe !== 'sugestao')
  const anterior = mostrada ? criticadas.at(-2) : undefined
  const chaves = new Set(todos.map((a) => chaveDoAchado(a.texto)))
  const corrigidos = anterior
    ? achadosDaRevisao(anterior.critica, decisoesDe(anterior))
        // aceito como risco ou discordado não foi corrigido: só saiu da lista (o crítico não reabre)
        .filter(
          (a) =>
            a.classe !== 'sugestao' &&
            a.decisao?.acao !== 'aceitar_risco' &&
            a.decisao?.acao !== 'discordar' &&
            !chaves.has(chaveDoAchado(a.texto)),
        )
        .map((a) => ({ classe: a.classe, titulo: a.titulo, versao: mostrada!.numero }))
    : []

  const turnos = await db.turnoDePlanejamento.findMany({
    where: { ideiaId, encerradoEm: null, reservaExpiraEm: { gt: agora } },
    select: { finalidade: true },
  })
  const turnoDoCritico = mostrada
    ? await db.turnoDePlanejamento.findFirst({
        where: { revisaoId: mostrada.id, finalidade: 'criticar_plano', encerradoEm: { not: null } },
        orderBy: { iniciadoEm: 'desc' },
        select: { modelo: true, conta: true, contaPrevista: true },
      })
    : null
  const executor = turnoDoCritico?.conta
    ? ((
        await db.contaDeExecucao.findUnique({
          where: { chave: turnoDoCritico.conta },
          select: { executor: true },
        })
      )?.executor ?? null)
    : null
  const modelo = valorDoModelo(turnoDoCritico?.modelo ?? mostrada?.modeloCritico ?? null, executor)
  const quem = [
    'Revisão independente',
    ...(modelo ? [nomeDoModelo(modelo) ?? modelo] : []),
    ...(turnoDoCritico?.contaPrevista && turnoDoCritico.contaPrevista !== turnoDoCritico.conta
      ? ['outra conta']
      : []),
  ].join(' · ')

  const estado = ehEstadoDoPlanoMestre(plano.estado) ? plano.estado : 'cancelado'
  const criticoTrabalhando =
    turnos.some((t) => t.finalidade === 'criticar_plano') ||
    (estado === 'em_critica' &&
      plano.pedidoDoDono === null &&
      ultima?.estado === 'validada' &&
      ultima.critica === null)
  const planejadorTrabalhando =
    turnos.some((t) => t.finalidade === 'consolidar') ||
    estado === 'consolidando' ||
    (estado === 'em_critica' && !criticoTrabalhando)
  const esperando = criticoTrabalhando
    ? ESPERANDO_O_CRITICO
    : planejadorTrabalhando
      ? ESPERANDO_O_PLANEJADOR
      : null

  const ehUltima = mostrada !== null && mostrada.id === ultima?.id
  const { base } = await painelDoPlano(db, ideiaId, plano)
  const podeAprovar = podeAprovarPlanoMestre({
    plano: { estado },
    revisao: mostrada
      ? {
          estado: mostrada.estado,
          hash: mostrada.hash,
          base: lerBaseDoPainel(mostrada.baseDoPainel),
        }
      : null,
    ultima: ehUltima,
    baseAgora: base,
    achados: todos,
    turnoEmCurso: turnos.length > 0,
    moduloFabrica: moduloAtivo('fabrica-operacao'),
    motorV2: plano.projeto.motorPadrao === 'v2',
  })
  const bloqueadorAberto = todos.some(
    (a) => a.classe === 'bloqueador' && a.decisao?.acao !== 'discordar',
  )
  return {
    ideia: { id: ideia.id, titulo: ideia.titulo },
    quem,
    versao: mostrada?.numero ?? null,
    placar: placar(todos),
    achados,
    sugestoes: todos.filter((a) => a.classe === 'sugestao').map(juntar),
    corrigidos,
    rodadas: rodadasDoPlano(plano.revisoes),
    revisaoId: mostrada?.id ?? null,
    decidir:
      ehUltima &&
      esperando === null &&
      turnos.length === 0 &&
      ['espera_o_dono', 'pronto', 'em_critica'].includes(estado),
    podeAprovar,
    esperando,
    esperaODono:
      estado === 'espera_o_dono' &&
      bloqueadorAberto &&
      plano.rodadasSemODono >= MAX_RODADAS_DO_CRITICO,
  }
}
