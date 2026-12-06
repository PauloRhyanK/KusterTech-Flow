/**
 * A aprovação sozinha do plano de uma etapa do roteiro (pacotes grandes, spec 3.4): o crítico aprovou o plano da
 * etapa (`pronto`) e o Flow o aprova sem o dono, pelo mesmo núcleo da aprovação do dono (`abrirFilhasDoPlano`:
 * ordem topológica, política das filhas, contas e tetos herdados), com `aprovadoPorId = null` e
 * `aprovadoAutomaticamente = true`; a etapa passa a `em_execucao`. A etapa pequena (`uma`, sem crítico) abre a demanda
 * única do mesmo jeito, ligada ao plano da etapa (nunca pela `uma` da ideia, que consolidaria a ideia no meio do
 * roteiro); sem escopo aprovado, a política das filhas nunca a aprova sozinha.
 *
 * Por que aqui, na tarefa periódica da liberação, e não no `aplicarDaCriticaDoPlano`: quem aplica um turno segura a
 * TRAVA_DO_PLANEJAMENTO e as linhas da ideia e do roteiro, e quem abre demanda pega a trava dos eventos **antes** da
 * ideia (`aprovarPlanoMestre`, `abrirAUma`) e o gancho das demandas trava o roteiro depois dos eventos. Abrir as
 * filhas dentro do turno inverteria essa ordem (deadlock). Aqui a ordem é a da aprovação do dono: eventos → ideia →
 * linha da ideia → planos → roteiro → etapa → telas, sem a TRAVA_DO_PLANEJAMENTO.
 */
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { moduloAtivo } from '@/lib/modulos'
import { abrirDemanda, TRAVA_DOS_EVENTOS_SQL } from '@/modules/demandas/service'
import { herdarFilaDaIdeia } from '@/modules/fabrica-operacao/fila-do-banco'
import { telasParaConsolidar } from './canvas-consolidacao'
import { respostaDaConsolidacaoSchema } from './contrato'
import { nivelDaTela } from './model'
import { pararEtapa } from './etapas-do-roteiro'
import {
  achadosDaRevisao,
  ehEstadoDoPlanoMestre,
  lerBaseDoPainel,
  PODE_APROVAR,
  podeAprovarPlanoMestre,
  type AcaoNoAchado,
} from './plano-mestre'
import { abrirFilhasDoPlano, PROJETO_ARQUIVADO, TELA_MUDOU } from './plano-mestre-service'
import { mensagemDaParada, type MotivoDaParada } from './roteiro'
import { conferirClientesDoEscopo, TRAVA_DA_IDEIA } from './service'
import { painelDoPlano } from './turno-plano-mestre'

export const mensagemDaEtapaAprovada = (chave: string, demandas: number) =>
  `O crítico aprovou o plano da etapa ${chave}; abri ${demandas} demandas na Fábrica.`
export const mensagemDaEtapaPequena = (chave: string) =>
  `A etapa ${chave} é pequena: abri uma demanda na Fábrica.`

const AINDA_PODE_ABRIR = ['pronto', 'uma_demanda']
const ESCOLHA_O_REPOSITORIO = 'Escolha o repositório da demanda.'

/**
 * Um ciclo: os planos de etapa `pronto` (o crítico aprovou), com a etapa ainda `detalhando` e a ideia em conversa,
 * abrem as filhas, um por transação. Devolve quantos abriram. Falha de domínio (tela que mudou, repositório que saiu,
 * painel que mudou): a etapa para com o cartão no Decidir, nunca em laço.
 */
export async function abrirEtapasAprovadas(agora: Date): Promise<number> {
  const prontos = await db.planoMestre.findMany({
    where: {
      estado: { in: AINDA_PODE_ABRIR },
      etapa: { is: { estado: 'detalhando', roteiro: { estado: 'aprovado' } } },
      ideia: { estado: 'explorando' },
    },
    select: { id: true, ideiaId: true },
    orderBy: { atualizadoEm: 'asc' },
  })
  let abertos = 0
  for (const p of prontos) if (await abrirEtapa(p.id, p.ideiaId, agora)) abertos++
  return abertos
}

async function abrirEtapa(planoMestreId: string, ideiaId: string, agora: Date): Promise<boolean> {
  try {
    return await db.$transaction(async (tx) => {
      await tx.$executeRaw(TRAVA_DOS_EVENTOS_SQL)
      await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
      await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
      await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
      await tx.$executeRaw`SELECT 1 FROM "Roteiro" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
      // relido sob as travas: outro ciclo, o dono ou um turno chegou antes
      const plano = await tx.planoMestre.findUniqueOrThrow({
        where: { id: planoMestreId },
        include: {
          etapa: { include: { roteiro: { select: { estado: true, aprovadoPorId: true } } } },
        },
      })
      const ideia = await tx.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
      const etapa = plano.etapa
      if (
        !AINDA_PODE_ABRIR.includes(plano.estado) ||
        etapa === null ||
        etapa.estado !== 'detalhando' ||
        etapa.roteiro.estado !== 'aprovado' ||
        ideia.estado !== 'explorando'
      ) {
        return false
      }
      if (ideia.projetoId === null) await conferirClientesDoEscopo(tx, ideiaId, plano.projetoId)
      if (plano.estado === 'uma_demanda') {
        await abrirAUmaDaEtapa(tx, plano, ideia, etapa.roteiro.aprovadoPorId, agora)
        await tx.etapaDoRoteiro.update({
          where: { id: etapa.id },
          data: { estado: 'em_execucao', tentativasDeAbrir: 0 },
        })
        await tx.mensagemDaIdeia.create({
          data: {
            ideiaId,
            autor: 'sistema',
            texto: mensagemDaEtapaPequena(etapa.chave),
            criadaEm: agora,
          },
        })
        await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
        return true
      }
      // o que o dono teria de ver na tela, conferido de novo (menos o hash: ninguém olhou a tela)
      const revisao = await tx.revisaoDoPlanoMestre.findFirstOrThrow({
        where: { planoMestreId },
        orderBy: { numero: 'desc' },
        include: { decisoes: true },
      })
      const { base: baseAgora } = await painelDoPlano(tx, ideiaId, plano)
      const projeto = await tx.projeto.findUniqueOrThrow({
        where: { id: plano.projetoId },
        select: { motorPadrao: true, arquivadoEm: true },
      })
      const pode = podeAprovarPlanoMestre({
        plano: { estado: ehEstadoDoPlanoMestre(plano.estado) ? plano.estado : 'cancelado' },
        revisao: {
          estado: revisao.estado,
          hash: revisao.hash,
          base: lerBaseDoPainel(revisao.baseDoPainel),
        },
        ultima: true,
        baseAgora,
        achados: achadosDaRevisao(
          revisao.critica,
          revisao.decisoes.map((d) => ({
            indice: d.indice,
            acao: d.acao as AcaoNoAchado,
            nota: d.nota,
            por: d.decididoPorId ?? '',
            em: d.decididoEm,
          })),
        ),
        // o turno em curso é de outra coisa da ideia (a conversa): o plano da etapa já fechou
        turnoEmCurso: false,
        moduloFabrica: moduloAtivo('fabrica-operacao'),
        motorV2: projeto.motorPadrao === 'v2',
      })
      if (!pode.ok) throw new ErroDeDominio(pode.motivo)
      if (projeto.arquivadoEm !== null) throw new ErroDeDominio(PROJETO_ARQUIVADO)
      // as filhas ficam com quem aprovou o roteiro como autor
      const criadas = await abrirFilhasDoPlano(
        tx,
        planoMestreId,
        null,
        agora,
        etapa.roteiro.aprovadoPorId,
      )
      await tx.etapaDoRoteiro.update({
        where: { id: etapa.id },
        data: { estado: 'em_execucao', tentativasDeAbrir: 0 },
      })
      await tx.mensagemDaIdeia.create({
        data: {
          ideiaId,
          autor: 'sistema',
          texto: mensagemDaEtapaAprovada(etapa.chave, criadas.length),
          criadaEm: agora,
        },
      })
      await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
      return true
    })
  } catch (erro) {
    if (!(erro instanceof ErroDeDominio)) {
      // erro passageiro (deadlock, serialização, banco): o próximo ciclo tenta de novo; na 3ª seguida, para
      log.error({ planoMestreId, erro: String(erro) }, 'estudio: a etapa não abriu as demandas')
      await contarTentativa(planoMestreId, ideiaId, agora)
      return false
    }
    const destino = destinoDaRecusa(erro.message)
    if (destino === 'refazer') await refazerOPlano(planoMestreId, ideiaId, agora)
    else await pararDepoisDaFalha(planoMestreId, ideiaId, destino, erro.message, agora)
    return false
  }
}

/** Tentativas seguidas de abrir que podem falhar por erro passageiro antes de a etapa parar. */
export const MAX_TENTATIVAS_DE_ABRIR = 3

/**
 * O que fazer com a recusa de domínio: o painel mudou depois do plano → o plano da etapa é refeito sozinho; tela que
 * mudou, repositório que saiu e projeto arquivado param com o motivo próprio; o resto para como `falhas_seguidas`.
 */
function destinoDaRecusa(mensagem: string): 'refazer' | MotivoDaParada {
  if (mensagem === PODE_APROVAR.painel || mensagem.startsWith('O plano mudou')) return 'refazer'
  if (mensagem === TELA_MUDOU) return 'tela_nova'
  if (mensagem === PROJETO_ARQUIVADO) return 'projeto_arquivado'
  if (/^O repositório da demanda \d+ não está mais disponível/.test(mensagem))
    return 'repositorio_saiu'
  if (mensagem === ESCOLHA_O_REPOSITORIO) return 'repositorio_saiu'
  return 'falhas_seguidas'
}

/** Trava a ideia, os planos e o roteiro e relê o plano com a etapa; `null` se a etapa já não espera a abertura. */
async function planoEsperandoAbrir(tx: Tx, planoMestreId: string, ideiaId: string) {
  await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
  await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
  await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
  await tx.$executeRaw`SELECT 1 FROM "Roteiro" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
  const plano = await tx.planoMestre.findUnique({
    where: { id: planoMestreId },
    select: {
      id: true,
      estado: true,
      etapa: { select: { id: true, chave: true, estado: true, tentativasDeAbrir: true } },
    },
  })
  if (!AINDA_PODE_ABRIR.includes(plano?.estado ?? '') || plano?.etapa?.estado !== 'detalhando') {
    return null
  }
  return { ...plano, etapa: plano.etapa }
}

async function contarTentativa(planoMestreId: string, ideiaId: string, agora: Date): Promise<void> {
  await db.$transaction(async (tx) => {
    const plano = await planoEsperandoAbrir(tx, planoMestreId, ideiaId)
    if (plano === null) return
    const tentativas = plano.etapa.tentativasDeAbrir + 1
    await tx.etapaDoRoteiro.update({
      where: { id: plano.etapa.id },
      data: { tentativasDeAbrir: tentativas },
    })
    if (tentativas < MAX_TENTATIVAS_DE_ABRIR) return
    await pararEtapa(tx, plano.etapa.id, 'falhas_seguidas', agora)
    await tx.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'sistema',
        texto: `${mensagemDaParada(plano.etapa.chave, 'falhas_seguidas')} As demandas não abriram em ${MAX_TENTATIVAS_DE_ABRIR} tentativas seguidas.`,
        criadaEm: agora,
      },
    })
  })
}

/** O painel mudou depois do plano da etapa: o plano recomeça (`consolidando`, rodadas do zero), sem parar a etapa. */
async function refazerOPlano(planoMestreId: string, ideiaId: string, agora: Date): Promise<void> {
  await db.$transaction(async (tx) => {
    const plano = await planoEsperandoAbrir(tx, planoMestreId, ideiaId)
    if (plano === null) return
    await tx.revisaoDoPlanoMestre.updateMany({
      where: { planoMestreId, estado: { in: ['invalida', 'validada', 'criticada'] } },
      data: { estado: 'substituida' },
    })
    await tx.planoMestre.update({
      where: { id: planoMestreId },
      data: {
        estado: 'consolidando',
        rodadasSemODono: 0,
        pedidoDoDono: null,
        ultimoAvisoEm: agora,
      },
    })
    await tx.etapaDoRoteiro.update({
      where: { id: plano.etapa.id },
      data: { tentativasDeAbrir: 0, detalhandoDesde: agora },
    })
    await tx.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'sistema',
        texto: mensagemDoPlanoRefeito(plano.etapa.chave),
        criadaEm: agora,
      },
    })
  })
}

export const mensagemDoPlanoRefeito = (chave: string) =>
  `O painel mudou depois do plano da etapa ${chave}; vou refazer o plano dela.`

/** A etapa que não abriu para com o motivo dela (o cartão no Decidir) e a conversa diz por quê. */
async function pararDepoisDaFalha(
  planoMestreId: string,
  ideiaId: string,
  porque: MotivoDaParada,
  motivo: string,
  agora: Date,
): Promise<void> {
  await db.$transaction(async (tx) => {
    const plano = await planoEsperandoAbrir(tx, planoMestreId, ideiaId)
    if (plano === null) return
    await pararEtapa(tx, plano.etapa.id, porque, agora)
    await tx.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'sistema',
        texto: `${mensagemDaParada(plano.etapa.chave, porque)} As demandas não abriram: ${motivo}`,
        criadaEm: agora,
      },
    })
  })
}

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0]

/**
 * A `uma` da etapa: uma demanda só, com o título da etapa, o resumo e os critérios da última revisão, o repositório
 * do plano (ou o único ativo do projeto), as telas da etapa aprovadas agora e a fila de contas e os tetos da ideia;
 * nasce liberada e ligada ao plano da etapa, que fica aprovado sem o dono.
 */
async function abrirAUmaDaEtapa(
  tx: Tx,
  plano: Awaited<ReturnType<typeof db.planoMestre.findUniqueOrThrow>>,
  ideia: Awaited<ReturnType<typeof db.ideia.findUniqueOrThrow>>,
  criadaPorId: string | null,
  agora: Date,
): Promise<void> {
  const revisao = await tx.revisaoDoPlanoMestre.findFirst({
    where: { planoMestreId: plano.id },
    orderBy: { numero: 'desc' },
  })
  const lida = respostaDaConsolidacaoSchema.safeParse(revisao?.conteudo)
  if (!revisao || revisao.estado !== 'validada' || !lida.success || lida.data.tipo !== 'uma') {
    throw new ErroDeDominio('A última versão do plano da etapa não é de uma demanda só.')
  }
  const projeto = await tx.projeto.findUniqueOrThrow({
    where: { id: plano.projetoId },
    select: {
      arquivadoEm: true,
      repositorios: {
        where: { removidoDaInstalacaoEm: null, arquivadoNoGitHub: false },
        select: { id: true },
      },
    },
  })
  if (projeto.arquivadoEm !== null) throw new ErroDeDominio(PROJETO_ARQUIVADO)
  const ativos = projeto.repositorios.map((r) => r.id)
  const repositorioId = plano.repositorioId ?? (ativos.length === 1 ? ativos[0]! : null)
  if (repositorioId === null || !ativos.includes(repositorioId)) {
    throw new ErroDeDominio(ESCOLHA_O_REPOSITORIO)
  }
  if (plano.telas.length > 0) {
    await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id IN (${Prisma.join([...plano.telas].sort())}) ORDER BY id FOR UPDATE`
  }
  const lidas = await telasParaConsolidar(tx, ideia.id)
  const versaoDaTela = new Map<string, string>()
  for (const t of lidas?.telas ?? [])
    if (t.resultado.ok) versaoDaTela.set(t.id, t.resultado.versaoId)
  if (plano.telas.some((t) => !versaoDaTela.has(t))) throw new ErroDeDominio(TELA_MUDOU)
  const herdada = await herdarFilaDaIdeia(tx, ideia)
  const { id } = await abrirDemanda(
    tx,
    {
      projetoId: plano.projetoId,
      repositorioId,
      titulo: plano.titulo,
      descricao: lida.data.resumo,
      tipo: null,
      nivel: nivelDaTela(ideia.nivelDeExecucao),
      planejamentoPesado: ideia.planejamentoPesado,
      modeloEscolhido: ideia.modeloEscolhido,
      filaDeContas: herdada.filaDeContas,
      tetosApiUsd: herdada.tetosApiUsd,
      temTela: plano.temTela || plano.telas.length > 0,
      origem: 'flow',
      ...(criadaPorId ? { usuarioId: criadaPorId } : {}),
      ideiaId: ideia.id,
    },
    agora,
  )
  await tx.demanda.update({
    where: { id },
    data: {
      planoMestreId: plano.id,
      ordemNoPlano: 1,
      criteriosDoPlano: lida.data.criterios,
      telasAprovadas: plano.telas.map((t) => versaoDaTela.get(t)!),
      liberadaEm: agora,
      liberacao: { em: agora.toISOString(), motivo: 'aprovacao', dependencias: [], pendencias: [] },
    },
  })
  await tx.revisaoDoPlanoMestre.update({ where: { id: revisao.id }, data: { estado: 'aprovada' } })
  await tx.planoMestre.update({
    where: { id: plano.id },
    data: {
      estado: 'aprovado',
      aprovadoPorId: null,
      aprovadoEm: agora,
      revisaoAprovadaId: revisao.id,
      aprovadoAutomaticamente: true,
    },
  })
  // o Canvas fica com o projeto (E10), como na aprovação do plano com filhas
  await tx.canvas.updateMany({ where: { ideiaId: ideia.id }, data: { projetoId: plano.projetoId } })
}
