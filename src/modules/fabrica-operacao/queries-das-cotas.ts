/** Leitura da aba "Cotas" (P3f) e da faixa de aviso da Operação. Só leitura; exige `desenvolvimento.ler`. */
import { autorizar, exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import {
  type CatalogoDeModelos,
  catalogoDeModelos,
  faixaDeAviso,
  resumoDasCotas,
  type CartaoDeCota,
  type FaixaDeAviso,
} from './cotas'
import { contarVagasLivres, contextoDeContas, semCotaAte } from './service'

export interface Cotas {
  cartoes: CartaoDeCota[]
  faixa: FaixaDeAviso | null
  /** Só quem gerencia as configurações vê a chave liga/desliga ativa. */
  podeAlterar: boolean
  /** Os modelos por executor, para a folha de edição. */
  catalogo: CatalogoDeModelos
  /** Para "2ª de 6". */
  totalDeContas: number
  /** Vagas de chave de API que a oficina anunciou e ainda não têm conta. */
  vagasLivres: number
}

const SETE_DIAS_MS = 7 * 24 * 60 * 60_000

/**
 * As contas que algum worker não revogado diz estar com o login vencido agora (a coluna de cada worker), para o
 * Início (I5). Sem checar permissão: quem chama já checou.
 */
export async function contasComLoginVencido(): Promise<
  { chave: string; rotulo: string; executor: string; tipo: string }[]
> {
  const workers = await db.workerDaFabrica.findMany({
    where: { revogadoEm: null },
    select: { loginVencido: true },
  })
  const chaves = [...new Set(workers.flatMap((w) => w.loginVencido))]
  // o kit esvazia a coluna 30 min depois; o aviso segue aberto (marca na conta) até 2 h sem ninguém reclamar
  return db.contaDeExecucao.findMany({
    where: { OR: [{ chave: { in: chaves } }, { loginVencidoVistoEm: { not: null } }] },
    select: { chave: true, rotulo: true, executor: true, tipo: true },
    orderBy: { ordem: 'asc' },
  })
}

/** Os cartões sem checar permissão: quem chama já checou (Operação e Cotas). */
export async function cartoesDasCotas(agora: Date): Promise<CartaoDeCota[]> {
  const desde = new Date(agora.getTime() - SETE_DIAS_MS)
  const janela = { gte: desde }
  const [contas, contexto, semCota, execucoes, turnos] = await Promise.all([
    db.contaDeExecucao.findMany({
      select: {
        chave: true,
        rotulo: true,
        executor: true,
        ordem: true,
        ligada: true,
        tipo: true,
        modelos: true,
        modeloPadrao: true,
        chaveApiFinal: true,
        chaveApiTrocadaEm: true,
        chaveApiTrocadaPorId: true,
      },
    }),
    contextoDeContas(db, '', agora),
    semCotaAte(db, agora),
    db.execucaoOperacional.findMany({
      // aberta ou encerrada na janela (quem começou nos 7 dias terminou depois): usa o índice de encerradaEm
      where: { OR: [{ encerradaEm: null }, { encerradaEm: janela }] },
      select: {
        conta: true,
        contaPrevista: true,
        tokens: true,
        iniciadaEm: true,
        encerradaEm: true,
        custoUsd: true,
      },
    }),
    db.turnoDePlanejamento.findMany({
      where: { OR: [{ encerradoEm: null }, { encerradoEm: janela }] },
      select: {
        conta: true,
        contaPrevista: true,
        tokens: true,
        iniciadoEm: true,
        encerradoEm: true,
        custoUsd: true,
      },
    }),
  ])
  const idsDeQuemTrocou = contas.flatMap((c) =>
    c.chaveApiTrocadaPorId ? [c.chaveApiTrocadaPorId] : [],
  )
  const usuarios =
    idsDeQuemTrocou.length === 0
      ? []
      : await db.usuario.findMany({
          where: { id: { in: idsDeQuemTrocou } },
          select: { id: true, nome: true },
        })
  const nomes = new Map(usuarios.map((u) => [u.id, u.nome]))
  const cadastradas = contas.map((c) => ({
    chave: c.chave,
    rotulo: c.rotulo,
    executor: c.executor,
    ordem: c.ordem,
    ligada: c.ligada,
    tipo: (c.tipo === 'api' ? 'api' : 'assinatura') as 'api' | 'assinatura',
    modelos: Array.isArray(c.modelos) ? (c.modelos as string[]) : [],
    modeloPadrao: c.modeloPadrao,
    chaveFinal: c.chaveApiFinal,
    chaveTrocadaEm: c.chaveApiTrocadaEm,
    chaveTrocadaPor: c.chaveApiTrocadaPorId ? (nomes.get(c.chaveApiTrocadaPorId) ?? null) : null,
  }))
  const medidas = [
    ...execucoes.map((e) => ({ ...e, custoUsd: e.custoUsd === null ? null : Number(e.custoUsd) })),
    ...turnos.map((t) => ({
      conta: t.conta,
      contaPrevista: t.contaPrevista,
      tokens: t.tokens,
      custoUsd: t.custoUsd === null ? null : Number(t.custoUsd),
      iniciadaEm: t.iniciadoEm,
      encerradaEm: t.encerradoEm,
    })),
  ]
  const declaradas = new Set(contexto.todas.map((c) => c.chave))
  return resumoDasCotas(cadastradas, medidas, semCota, declaradas, agora)
}

export async function obterCotas(sujeito: Sujeito, agora: Date): Promise<Cotas> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  const [cartoes, vagas] = await Promise.all([cartoesDasCotas(agora), contarVagasLivres()])
  return {
    cartoes,
    faixa: faixaDeAviso(cartoes, agora),
    podeAlterar: autorizar(sujeito, 'configuracoes.gerenciar'),
    catalogo: catalogoDeModelos(),
    totalDeContas: cartoes.length,
    vagasLivres: vagas,
  }
}
