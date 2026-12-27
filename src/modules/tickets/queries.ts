// Leituras da tela Tickets: só lê o relato, a triagem, os avisos e a demanda antiga ligada.
import type { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { fraseDaDemanda, type PontoAteOAr } from '@/modules/demandas/partes'
import { trilhoDaDemanda } from '@/modules/demandas/apresentacao'
import { paraDemandaNaLista, SELECAO_DA_DEMANDA_NA_LISTA } from '@/modules/demandas/queries'
import type { SinalDoFio } from '@/modules/relatos/contrato'
import { arquivosDoRelato } from '@/modules/relatos/anexos'
import type { AnexoGravado } from '@/modules/relatos/model'
import {
  agruparTickets,
  chaveDoAutor,
  contarMidias,
  inicioDoPeriodo,
  lerChaveDoAutor,
  lerFiltrosDosTickets,
  LIMITE_DA_LISTA,
  midiasDoTicket,
  montarHistorico,
  quadrosDosTickets,
  resultadoNaTela,
  resumoDoTicket,
  type FiltrosDosTickets,
  type GrupoDeTickets,
  type ItemDoHistorico,
  type MidiaDoTicket,
  type ResultadoNaTela,
  type EstadoNaTela,
  type TicketNaLista,
} from './model'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** No detalhe `midias` é a lista de cada mídia, não a contagem da lista. */
export interface TicketDetalhado extends Omit<TicketNaLista, 'midias'> {
  ticket: string | null
  texto: string | null
  transcricao: string | null
  tela: string | null
  versao: string | null
  plataforma: string | null
  aparelho: string | null
  tipoSugerido: string | null
  idExterno: string
  buscadoEm: Date
  projeto: { nome: string; clientes: string[] }
  midias: MidiaDoTicket[]
  triagem: {
    estado: EstadoNaTela
    /** Por que espera, ou por que a tarefa ainda não foi criada. */
    motivo: string | null
    tarefa: { id: string; status: string | null; statusLidoEm: Date | null } | null
  } | null
  demanda:
    | (NonNullable<TicketNaLista['demanda']> & {
        repositorio: string
        frase: string
        trilho: PontoAteOAr[]
        outrosTickets: number
      })
    | null
  historico: ItemDoHistorico[]
}

export interface TelaDeTickets {
  filtros: FiltrosDosTickets
  quadros: ReturnType<typeof quadrosDosTickets>
  grupos: GrupoDeTickets[]
  total: number
  truncado: boolean
  opcoes: { apps: { id: string; nome: string }[]; autores: { id: string; nome: string }[] }
  semSistemas: boolean
  sistemasDesconectados: string[]
  escolhido: TicketDetalhado | null
}

const NA_LISTA = {
  id: true,
  em: true,
  canal: true,
  resultado: true,
  texto: true,
  transcricao: true,
  assunto: true,
  anexos: true,
  demandaId: true,
  autorIdExterno: true,
  autorNome: true,
  autorPapel: true,
  sistema: { select: { id: true, nome: true } },
  demanda: { select: { id: true, titulo: true } },
  triagem: { select: { estado: true } },
} as const

type LinhaDaLista = Prisma.RelatoGetPayload<{ select: typeof NA_LISTA }>

function semMidias(r: LinhaDaLista): Omit<TicketNaLista, 'midias'> {
  return {
    id: r.id,
    em: r.em,
    canal: r.canal,
    sistema: r.sistema,
    autor: {
      id: chaveDoAutor(r.sistema.id, r.autorIdExterno),
      nome: r.autorNome,
      papel: r.autorPapel,
    },
    resumo: resumoDoTicket(r),
    resultado: resultadoNaTela(r),
    demanda: r.demanda,
  }
}

function naLista(r: LinhaDaLista): TicketNaLista {
  return { ...semMidias(r), midias: contarMidias(r.anexos as unknown as AnexoGravado[]) }
}

function ondeDoPeriodo(f: FiltrosDosTickets, agora: Date): Prisma.RelatoWhereInput {
  const inicio = inicioDoPeriodo(f.periodo, agora)
  return inicio ? { em: { gte: inicio } } : {}
}

/** O mesmo corte de `resultadoNaTela`, no banco. */
const ONDE_DO_RESULTADO: Record<ResultadoNaTela, Prisma.RelatoWhereInput> = {
  esperando: {
    resultado: 'SEGUE',
    OR: [{ triagem: null }, { triagem: { estado: { in: ['PENDENTE', 'REVISAO'] } } }],
  },
  a_criar: { resultado: 'SEGUE', triagem: { estado: 'A_CRIAR' } },
  com_tarefa: { resultado: 'SEGUE', triagem: { estado: 'VINCULADO' } },
  sem_tarefa: { resultado: 'SEGUE', triagem: { estado: 'SEM_TAREFA' }, demandaId: null },
  virou_demanda: {
    resultado: 'SEGUE',
    triagem: { estado: 'SEM_TAREFA' },
    demandaId: { not: null },
  },
  orientado: { resultado: 'ORIENTADO' },
}

function ondeDaLista(f: FiltrosDosTickets, agora: Date): Prisma.RelatoWhereInput {
  const e: Prisma.RelatoWhereInput[] = [ondeDoPeriodo(f, agora)]
  if (f.app) e.push({ sistemaId: f.app })
  if (f.canal) e.push({ canal: f.canal })
  const autor = lerChaveDoAutor(f.autor)
  if (autor) e.push({ sistemaId: autor.sistemaId, autorIdExterno: autor.autorIdExterno })
  if (f.demanda) e.push({ demandaId: f.demanda })
  if (f.resultado) e.push(ONDE_DO_RESULTADO[f.resultado])
  if (f.q) {
    const c = { contains: f.q, mode: 'insensitive' as const }
    e.push({ OR: [{ texto: c }, { transcricao: c }, { assunto: c }] })
  }
  return { AND: e }
}

async function quadrosDoPeriodo(f: FiltrosDosTickets, agora: Date) {
  const base = ondeDoPeriodo(f, agora)
  const contar = (r: ResultadoNaTela) =>
    db.relato.count({ where: { AND: [base, ONDE_DO_RESULTADO[r]] } })
  const [chegaram, vinculados, aCriar, orientados, esperando] = await Promise.all([
    db.relato.count({ where: base }),
    contar('com_tarefa'),
    contar('a_criar'),
    contar('orientado'),
    contar('esperando'),
  ])
  return { chegaram, comTarefa: vinculados + aCriar, orientados, esperando }
}

export async function obterTelaDeTickets(
  sujeito: Sujeito,
  params: Record<string, string | string[] | undefined>,
  agora: Date,
): Promise<TelaDeTickets> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  const filtros = lerFiltrosDosTickets(params)
  const conectado = { estado: { not: 'REVOGADO' } } as const
  const onde = ondeDaLista(filtros, agora)
  const [linhas, total, quadros, apps, autores, escolhido] = await Promise.all([
    db.relato.findMany({
      where: onde,
      orderBy: { em: 'desc' },
      take: LIMITE_DA_LISTA + 1,
      select: NA_LISTA,
    }),
    db.relato.count({ where: onde }),
    quadrosDoPeriodo(filtros, agora),
    db.sistemaConectado.findMany({
      where: conectado,
      orderBy: { nome: 'asc' },
      select: { id: true, nome: true, estado: true },
    }),
    db.relato.findMany({
      distinct: ['sistemaId', 'autorIdExterno'],
      orderBy: [{ sistemaId: 'asc' }, { autorIdExterno: 'asc' }, { em: 'desc' }],
      select: {
        sistemaId: true,
        autorIdExterno: true,
        autorNome: true,
        sistema: { select: { nome: true } },
      },
    }),
    filtros.t ? obterTicket(sujeito, filtros.t, agora) : null,
  ])
  const truncado = linhas.length > LIMITE_DA_LISTA
  const visiveis = linhas.slice(0, LIMITE_DA_LISTA).map(naLista)
  return {
    filtros,
    quadros,
    grupos: agruparTickets(visiveis, filtros.agrupar, agora),
    total,
    truncado,
    opcoes: {
      apps: apps.map((a) => ({ id: a.id, nome: a.nome })),
      autores: autores
        .map((a) => ({
          id: chaveDoAutor(a.sistemaId, a.autorIdExterno),
          nome: `${a.autorNome} · ${a.sistema.nome}`,
        }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    },
    semSistemas: apps.length === 0,
    sistemasDesconectados: apps.filter((a) => a.estado === 'DESCONECTADO').map((a) => a.nome),
    escolhido,
  }
}

export async function obterTicket(
  sujeito: Sujeito,
  id: string,
  agora: Date,
): Promise<TicketDetalhado | null> {
  void agora // reservado: o detalhe ainda não depende da hora
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  if (!UUID.test(id)) return null
  const r = await db.relato.findUnique({
    where: { id },
    select: {
      ...NA_LISTA,
      ticket: true,
      tipoSugerido: true,
      versao: true,
      plataforma: true,
      aparelho: true,
      idExterno: true,
      sistemaId: true,
      criadoEm: true,
      triagem: {
        select: {
          estado: true,
          motivo: true,
          ultimoErro: true,
          tarefaId: true,
          tarefaStatus: true,
          statusLidoEm: true,
          eventos: { orderBy: { em: 'asc' } },
        },
      },
      sinais: true,
      envios: { orderBy: { criadoEm: 'asc' } },
      sistema: {
        select: {
          id: true,
          nome: true,
          projeto: {
            select: { nome: true, clientes: { select: { cliente: { select: { nome: true } } } } },
          },
        },
      },
      demanda: {
        select: {
          ...SELECAO_DA_DEMANDA_NA_LISTA,
          entregueEm: true,
          repositorio: { select: { nomeCompleto: true } },
          eventos: { orderBy: { seq: 'desc' }, take: 1, select: { em: true } },
        },
      },
    },
  })
  if (!r) return null

  const anexos = r.anexos as unknown as AnexoGravado[]
  const d = r.demanda
  const [arquivos, irmaos] = await Promise.all([
    arquivosDoRelato(r),
    d ? db.relato.count({ where: { demandaId: d.id, id: { not: r.id } } }) : 0,
  ])

  const base = semMidias(r)
  // Aqui `eventos` é só o último (a data do encerramento): o ticket não mostra a ressalva.
  const naListaDaDemanda = d ? paraDemandaNaLista({ ...d, eventos: [] }) : null
  const encerradaEm = d?.eventos[0]?.em ?? null
  return {
    ...base,
    ticket: r.ticket,
    texto: r.texto,
    transcricao: r.transcricao,
    // A "tela" do relato é o assunto que o app informou.
    tela: r.assunto,
    versao: r.versao,
    plataforma: r.plataforma,
    aparelho: r.aparelho,
    tipoSugerido: r.tipoSugerido,
    idExterno: r.idExterno,
    buscadoEm: r.criadoEm,
    projeto: {
      nome: r.sistema.projeto.nome,
      clientes: r.sistema.projeto.clientes
        .map((c) => c.cliente.nome)
        .sort((a, b) => a.localeCompare(b, 'pt-BR')),
    },
    midias: midiasDoTicket(r.id, anexos, arquivos),
    triagem: r.triagem && {
      estado: r.triagem.estado,
      motivo: r.triagem.estado === 'A_CRIAR' ? r.triagem.ultimoErro : r.triagem.motivo,
      tarefa: r.triagem.tarefaId
        ? {
            id: r.triagem.tarefaId,
            status: r.triagem.tarefaStatus,
            statusLidoEm: r.triagem.statusLidoEm,
          }
        : null,
    },
    demanda:
      d && naListaDaDemanda
        ? {
            id: d.id,
            titulo: d.titulo,
            repositorio: d.repositorio.nomeCompleto,
            frase:
              naListaDaDemanda.partes.length > 0
                ? fraseDaDemanda(naListaDaDemanda.partes).texto
                : '',
            trilho: trilhoDaDemanda(naListaDaDemanda),
            outrosTickets: irmaos,
          }
        : null,
    historico: montarHistorico({
      relato: { em: r.em, criadoEm: r.criadoEm, sinais: r.sinais as unknown as SinalDoFio[] },
      envios: r.envios,
      triagem: r.triagem?.eventos ?? [],
      demanda: d
        ? {
            criadaEm: d.criadaEm,
            entregueEm: d.entregueEm,
            noArEm: d.noArEm,
            encerrada: d.encerrada,
            encerradaEm,
          }
        : null,
    }),
  }
}
