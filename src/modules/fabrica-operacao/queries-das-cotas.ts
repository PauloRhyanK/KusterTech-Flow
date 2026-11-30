/** Leitura da aba "Cotas" (P3f) e da faixa de aviso da Operação. Só leitura; exige `desenvolvimento.ler`. */
import { autorizar, exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { faixaDeAviso, resumoDasCotas, type CartaoDeCota, type FaixaDeAviso } from './cotas'
import { contextoDeContas, semCotaAte } from './service'

export interface Cotas {
  cartoes: CartaoDeCota[]
  faixa: FaixaDeAviso | null
  /** Só quem gerencia as configurações vê a chave liga/desliga ativa. */
  podeAlterar: boolean
}

const SETE_DIAS_MS = 7 * 24 * 60 * 60_000

/** Os cartões sem checar permissão: quem chama já checou (Operação e Cotas). */
export async function cartoesDasCotas(agora: Date): Promise<CartaoDeCota[]> {
  const desde = new Date(agora.getTime() - SETE_DIAS_MS)
  const janela = { gte: desde }
  const [contas, contexto, semCota, execucoes, turnos] = await Promise.all([
    db.contaDeExecucao.findMany({
      select: { chave: true, rotulo: true, executor: true, ordem: true, ligada: true },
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
      },
    }),
  ])
  const medidas = [
    ...execucoes,
    ...turnos.map((t) => ({
      conta: t.conta,
      contaPrevista: t.contaPrevista,
      tokens: t.tokens,
      iniciadaEm: t.iniciadoEm,
      encerradaEm: t.encerradoEm,
    })),
  ]
  const declaradas = new Set(contexto.todas.map((c) => c.chave))
  return resumoDasCotas(contas, medidas, semCota, declaradas, agora)
}

export async function obterCotas(sujeito: Sujeito, agora: Date): Promise<Cotas> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  const cartoes = await cartoesDasCotas(agora)
  return {
    cartoes,
    faixa: faixaDeAviso(cartoes, agora),
    podeAlterar: autorizar(sujeito, 'configuracoes.gerenciar'),
  }
}
