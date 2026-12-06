/**
 * Reunião no meio da conversa (E16): o dono anexa uma reunião K2 **pronta** do projeto da ideia (o mesmo
 * seletor do "Planejar comigo"), conferida pelo escopo da ideia e pela leitura do dono; o pacote do parceiro leva
 * as reuniões anexadas e as fontes presas à ideia já transcritas (áudio longo, documento), com o minuto de cada
 * trecho, e o parceiro cita `fonte:<id>#<seg>`. Texto de reunião é dado, nunca instrução; nada é extraído para o
 * catálogo. Uma reunião de um cliente só serve à ideia desse cliente ou à que marcou o cliente no escopo.
 */
import { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { podeLer, type EscopoDoLeitor } from '@/modules/conhecimento/escopo'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import {
  reunioesDoProjeto,
  reunioesParaOPlanejador,
  textoDoAnexo,
  type ReuniaoNoPacote,
  type ReuniaoParaAnexar,
  type TrechoParaOuvir,
} from '@/modules/conhecimento/reunioes'
import type { FonteEntregue } from './contrato'
import { montarIndicesDoTurno, textoDosFragmentos, type PacoteNoTurno } from './indice-do-pacote'
import { ehAudioCurto, escopoPermitido, lerEscopo, podeVerIdeia, type EscopoDaIdeia } from './model'
import { TRAVA_DA_IDEIA } from './service'

type Tx = Prisma.TransactionClient

const DIA_E_MES = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

const ouvivel = (mime: string) => mime.startsWith('audio/') || mime.startsWith('video/')

interface IdeiaDoEscopo {
  id: string
  clienteId: string | null
  escopo: EscopoDaIdeia
}

interface FonteDoEscopo {
  ideiaId: string | null
  clienteId: string | null
  projetoId: string | null
}

/**
 * A fonte serve à ideia: a da própria ideia sempre; a do projeto pelo `escopoPermitido` da ideia e, se é de um
 * cliente, só para a ideia desse cliente ou para a que marcou esse cliente no escopo (nada vaza de um cliente a
 * outro; ideia sem cliente num projeto compartilhado só vê o cliente que marcou).
 */
export function fonteServeAIdeia(
  ideia: IdeiaDoEscopo,
  f: FonteDoEscopo,
  clientesDoProjeto: readonly string[],
): boolean {
  if (f.ideiaId !== null) return f.ideiaId === ideia.id
  const permitido = escopoPermitido(ideia, {
    tipo: 'conhecimento',
    ideiaId: null,
    clienteId: f.clienteId,
    projetoId: f.projetoId,
    clientesDoProjeto,
  })
  if (!permitido) return false
  return (
    f.clienteId === null ||
    f.clienteId === ideia.clienteId ||
    ideia.escopo.clientes.includes(f.clienteId)
  )
}

async function fontesQueServem(
  c: Tx | typeof db,
  ideia: IdeiaDoEscopo,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const fontes = await c.fonteDeConhecimento.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, ideiaId: true, clienteId: true, projetoId: true },
  })
  const projetos = [...new Set(fontes.map((f) => f.projetoId).filter((p) => p !== null))]
  const vinculos = await c.projetoCliente.findMany({
    where: { projetoId: { in: projetos } },
    select: { projetoId: true, clienteId: true },
  })
  const clientes = (projetoId: string | null) =>
    vinculos.filter((v) => v.projetoId === projetoId).map((v) => v.clienteId)
  return new Set(
    fontes.filter((f) => fonteServeAIdeia(ideia, f, clientes(f.projetoId))).map((f) => f.id),
  )
}

async function ideiaVisivel(s: Sujeito, ideiaId: string) {
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { id: true, estado: true, clienteId: true, projetoId: true, escopo: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
  return { ...ideia, escopo: lerEscopo(ideia.escopo) }
}

/**
 * As reuniões do projeto da ideia que o dono pode anexar: as do K2 que ele lê (`reunioesDoProjeto`, prontas ou
 * esperando a noite) e que servem à ideia. Ideia sem projeto: nenhuma (usa o áudio ou documento do E4c).
 */
export async function reunioesParaAnexarNaIdeia(
  s: Sujeito,
  ideiaId: string,
): Promise<ReuniaoParaAnexar[]> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const ideia = await ideiaVisivel(s, ideiaId)
  if (ideia.projetoId === null) return []
  const anexadas = (
    await db.mensagemDaIdeia.findMany({
      where: { ideiaId, reuniaoId: { not: null } },
      select: { reuniaoId: true },
    })
  ).map((m) => m.reuniaoId!)
  const lista = await reunioesDoProjeto(s, ideia.projetoId, anexadas)
  const servem = await fontesQueServem(
    db,
    ideia,
    lista.map((r) => r.id),
  )
  return lista.filter((r) => servem.has(r.id))
}

/**
 * Anexa a reunião na conversa: material `reuniao` (um por fonte) e uma mensagem do dono com `reuniaoId`, que
 * passa a vez ao parceiro. Confere de novo, sob a trava da ideia, o estado e o escopo atuais.
 */
export async function anexarReuniaoNaIdeia(
  s: Sujeito,
  ideiaId: string,
  fonteId: string,
  agora: Date = new Date(),
): Promise<{ mensagemId: string; materialId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const r = (await reunioesParaAnexarNaIdeia(s, ideiaId)).find((f) => f.id === fonteId)
  if (!r) throw new ErroDeDominio('Reunião não encontrada neste projeto.')
  if (!r.pronta) throw new ErroDeDominio('Esta reunião ainda não foi transcrita.')
  const leitor = await escopoDoLeitor(s)
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
    const atual = await tx.ideia.findUniqueOrThrow({
      where: { id: ideiaId },
      select: { id: true, estado: true, clienteId: true, projetoId: true, escopo: true },
    })
    if (atual.estado === 'consolidada') throw new ErroDeDominio('Esta ideia já virou demanda.')
    if (atual.estado === 'arquivada') throw new ErroDeDominio('Esta ideia está arquivada.')
    if (atual.estado !== 'explorando') {
      throw new ErroDeDominio('Comece a conversa em "Como vamos trabalhar".')
    }
    const servem = await fontesQueServem(tx, { ...atual, escopo: lerEscopo(atual.escopo) }, [
      fonteId,
    ])
    if (!servem.has(fonteId)) throw new ErroDeDominio('Reunião não encontrada neste projeto.')
    // a lista que o dono viu pode estar velha: a reunião é conferida de novo, presa, dentro da transação
    await tx.$executeRaw`SELECT 1 FROM "FonteDeConhecimento" WHERE "id" = ${fonteId} FOR SHARE`
    const fonte = await tx.fonteDeConhecimento.findUnique({
      where: { id: fonteId },
      select: {
        estado: true,
        ideiaId: true,
        clienteId: true,
        projetoId: true,
        revisoes: {
          orderBy: { numero: 'desc' },
          take: 1,
          select: { _count: { select: { fragmentos: true } } },
        },
      },
    })
    if (
      !fonte ||
      fonte.estado === 'removida' ||
      fonte.ideiaId !== null ||
      fonte.projetoId === null ||
      fonte.projetoId !== atual.projetoId ||
      !podeLer(fonte, leitor)
    ) {
      throw new ErroDeDominio('Reunião não encontrada neste projeto.')
    }
    if (fonte.estado !== 'disponivel' || (fonte.revisoes[0]?._count.fragmentos ?? 0) === 0) {
      throw new ErroDeDominio('Esta reunião ainda não foi transcrita.')
    }
    const material =
      (await tx.materialDaIdeia.findFirst({
        where: { ideiaId, tipo: 'reuniao', fonteId },
        select: { id: true },
      })) ??
      (await tx.materialDaIdeia.create({
        data: {
          ideiaId,
          tipo: 'reuniao',
          titulo: `${r.titulo} · ${DIA_E_MES.format(r.data)}`,
          fonteId,
          criadoEm: agora,
        },
        select: { id: true },
      }))
    const mensagem = await tx.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'dono',
        texto: textoDoAnexo(r),
        reuniaoId: fonteId,
        usuarioId: s.usuarioId,
        criadaEm: agora,
      },
      select: { id: true },
    })
    await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
    return { mensagemId: mensagem.id, materialId: material.id }
  })
}

/** Reunião ou fonte da ideia que não coube no pacote: o parceiro é avisado (nunca sai em silêncio). */
export interface ReuniaoDeFora {
  fonteId: string
  titulo: string
  /** `mais_de_3`: só vão 3; `sem_espaco`: o teto de caracteres acabou antes do primeiro trecho dela. */
  motivo: 'mais_de_3' | 'sem_espaco'
}

/** No máximo 3 reuniões ou fontes da ideia vão em cada pacote (a mesma regra do "Planejar comigo"). */
export const MAX_REUNIOES_NO_PACOTE = 3

/**
 * As reuniões que vão no pacote do parceiro (conversa, especialista, consolidar). Primeiro as anexadas pelo dono
 * que ainda servem à ideia (a anexada por último primeiro), depois as fontes presas à ideia já transcritas (áudio
 * longo, documento; o áudio curto já está na mensagem), a mais nova primeiro. Vão as 3 primeiras, nessa ordem,
 * dentro do teto de `reunioesParaOPlanejador`; removida fica fora; as que sobram vão em `deFora`.
 */
export async function reunioesDaIdeia(
  tx: Tx,
  ideiaId: string,
): Promise<{ reunioes: ReuniaoNoPacote[]; deFora: ReuniaoDeFora[] }> {
  const ideia = await tx.ideia.findUnique({
    where: { id: ideiaId },
    select: { id: true, clienteId: true, escopo: true },
  })
  if (!ideia) return { reunioes: [], deFora: [] }
  const [anexadas, daIdeia] = await Promise.all([
    tx.mensagemDaIdeia.findMany({
      where: { ideiaId, reuniaoId: { not: null } },
      orderBy: { seq: 'desc' },
      select: { reuniaoId: true },
    }),
    tx.fonteDeConhecimento.findMany({
      where: {
        ideiaId,
        // as fontes de um pacote não disputam as vagas: o índice do pacote as cobre
        pacoteId: null,
        estado: { not: 'removida' },
        revisoes: { some: { fragmentos: { some: {} } } },
      },
      orderBy: [{ criadaEm: 'desc' }, { id: 'asc' }],
      select: {
        id: true,
        tipo: true,
        duracaoSeg: true,
        revisoes: { orderBy: { numero: 'desc' }, take: 1, select: { tamanho: true } },
      },
    }),
  ])
  const servem = await fontesQueServem(
    tx,
    { ...ideia, escopo: lerEscopo(ideia.escopo) },
    anexadas.map((m) => m.reuniaoId!),
  )
  const candidatas = [
    ...new Set([
      ...anexadas.map((m) => m.reuniaoId!).filter((id) => servem.has(id)),
      ...daIdeia
        .filter(
          (f) =>
            !(
              (f.tipo === 'audio' || f.tipo === 'video') &&
              ehAudioCurto(f.duracaoSeg, f.revisoes[0]?.tamanho ?? 0)
            ),
        )
        .map((f) => f.id),
    ]),
  ]
  const fontes = new Map(
    (
      await tx.fonteDeConhecimento.findMany({
        where: { id: { in: candidatas }, estado: { not: 'removida' } },
        select: { id: true, titulo: true },
      })
    ).map((f) => [f.id, f.titulo]),
  )
  const vivas = candidatas.filter((id) => fontes.has(id))
  const escolhidas = vivas.slice(0, MAX_REUNIOES_NO_PACOTE)
  const deFora: ReuniaoDeFora[] = vivas
    .slice(MAX_REUNIOES_NO_PACOTE)
    .map((id) => ({ fonteId: id, titulo: fontes.get(id)!, motivo: 'mais_de_3' }))
  // `reunioesParaOPlanejador` gasta o teto da última para a primeira: a de maior prioridade vai por último
  const lidas = await reunioesParaOPlanejador(tx, [...escolhidas].reverse())
  const reunioes: ReuniaoNoPacote[] = []
  for (const r of lidas) {
    // sem nenhum trecho entregue (o primeiro já passava do teto), a reunião não vai: nada dela seria citável
    if (r.trechos.length > 0) reunioes.push(r)
    else deFora.unshift({ fonteId: r.fonteId, titulo: r.titulo, motivo: 'sem_espaco' })
  }
  return { reunioes, deFora }
}

/** O que o turno guarda para o `aplicar` aceitar só as citações das reuniões que o pacote levou. */
export function fontesEntregues(reunioes: readonly ReuniaoNoPacote[]): FonteEntregue[] {
  return reunioes.map((r) => {
    const trechos = r.trechos
      .filter((t) => t.inicioSeg !== null)
      .map((t) => [t.inicioSeg!, t.fimSeg] as const)
    return {
      fonteId: r.fonteId,
      duracaoSeg: trechos.length > 0 ? Math.max(...trechos.map(([i, f]) => f ?? i)) : null,
      trechos,
    }
  })
}

// ---------------------------------------------------------------- tela

/** Uma fonte citada na conversa ou no painel: "reunião 12/11 · min 14" e o trecho para ouvir. */
export interface FonteCitada {
  rotulo: string
  trecho: TrechoParaOuvir | null
}

const REF_DE_FONTE = /^fonte:([0-9a-fA-F-]{36})#(\d{1,9})$/

/**
 * As fontes que a conversa cita (`fonte:<id>#<seg>`), para a tela: só a da própria ideia ou a que o leitor lê;
 * o trecho é o do minuto citado na revisão mais recente. Ouvir só vale para a reunião do projeto com o original
 * guardado (a rota de áudio do K2 não abre fonte de ideia).
 */
export async function fontesCitadasNaIdeia(
  leitor: EscopoDoLeitor,
  ideiaId: string,
  refs: readonly string[],
): Promise<Map<string, FonteCitada>> {
  const citadas = [...new Set(refs)]
    .map((ref) => ({ ref, m: REF_DE_FONTE.exec(ref) }))
    .filter((c): c is { ref: string; m: RegExpExecArray } => c.m !== null)
  const saida = new Map<string, FonteCitada>()
  if (citadas.length === 0) return saida
  const fontes = await db.fonteDeConhecimento.findMany({
    where: {
      id: { in: [...new Set(citadas.map((c) => c.m[1]!.toLowerCase()))] },
      estado: { not: 'removida' },
      OR: [{ ideiaId }, { ideiaId: null }],
    },
    select: {
      id: true,
      tipo: true,
      ideiaId: true,
      clienteId: true,
      projetoId: true,
      dataDoDocumento: true,
      criadaEm: true,
      revisoes: {
        orderBy: { numero: 'desc' },
        take: 1,
        select: {
          id: true,
          caminho: true,
          mime: true,
          fragmentos: {
            orderBy: { ordem: 'asc' },
            select: { inicioSeg: true, fimSeg: true, texto: true },
          },
        },
      },
    },
  })
  const porId = new Map(
    fontes.filter((f) => f.ideiaId === ideiaId || podeLer(f, leitor)).map((f) => [f.id, f]),
  )
  for (const { ref, m } of citadas) {
    const f = porId.get(m[1]!.toLowerCase())
    if (!f) continue
    const seg = Number(m[2])
    const r = f.revisoes[0]
    const comMinuto = (r?.fragmentos ?? []).filter((x) => x.inicioSeg !== null)
    const falada = comMinuto.length > 0 || f.tipo === 'audio' || f.tipo === 'video'
    const tipo = !falada ? 'documento' : f.ideiaId === null ? 'reunião' : 'áudio'
    const dia = DIA_E_MES.format(f.dataDoDocumento ?? f.criadaEm)
    const frag =
      comMinuto.find((x) => x.inicioSeg! <= seg && seg <= (x.fimSeg ?? x.inicioSeg!)) ??
      comMinuto.find((x) => x.inicioSeg! >= seg)
    saida.set(ref, {
      rotulo:
        comMinuto.length > 0 ? `${tipo} ${dia} · min ${Math.floor(seg / 60)}` : `${tipo} ${dia}`,
      trecho:
        r && frag
          ? {
              revisaoId: r.id,
              inicioSeg: seg,
              fimSeg: frag.fimSeg,
              texto: frag.texto.slice(0, 600),
              audio: f.ideiaId === null && r.caminho !== null && ouvivel(r.mime),
            }
          : null,
    })
  }
  return saida
}

/**
 * Os pacotes ativos da ideia como o turno os leva: o índice de todos os arquivos (fontes não removidas) e o
 * README da raiz inteiro. O texto vem dos fragmentos da revisão mais recente; sem fragmentos (PDF esperando o
 * K2) o arquivo fica "processando". O teto do índice vale para o turno inteiro (`agrupado` diz se algum virou pastas).
 */
export async function pacotesDaIdeia(
  tx: Tx,
  ideiaId: string,
): Promise<{ pacotes: PacoteNoTurno[]; agrupado: boolean }> {
  const pacotes = await tx.pacoteDaIdeia.findMany({
    where: { ideiaId, estado: 'ativo' },
    orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      titulo: true,
      fontes: {
        where: { estado: { not: 'removida' }, caminho: { not: null } },
        orderBy: { caminho: 'asc' },
        select: {
          caminho: true,
          revisoes: {
            orderBy: { numero: 'desc' },
            take: 1,
            select: {
              fragmentos: { orderBy: { ordem: 'asc' }, select: { texto: true } },
            },
          },
        },
      },
    },
  })
  return montarIndicesDoTurno(
    pacotes.map((p) => ({
      id: p.id,
      titulo: p.titulo,
      arquivos: p.fontes.map((f) => ({
        caminho: f.caminho!,
        texto: textoDosFragmentos(f.revisoes[0]?.fragmentos ?? []),
      })),
    })),
  )
}
