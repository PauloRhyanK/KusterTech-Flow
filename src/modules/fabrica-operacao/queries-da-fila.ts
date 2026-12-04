/** A fila de contas de uma demanda na tela: quem roda agora, o gasto na chave e os avisos. */
import { db } from '@/lib/db'
import type { AvisoDaChave } from './avisos-da-chave'
import { type ContaParaAFila, lerModeloEscolhido, type OpcaoDaFila, opcoesDaFila } from './contas'
import { contasLigadas } from './contas-do-banco'
import { lerTetosDoBanco } from './fila'
import { contasOcupadasNaDemanda, gastoPorContaDaDemanda } from './gasto-na-chave'
import { decidirPelaFila, type MotivoDaTroca, PODE_TROCAR_DE_EXECUTOR } from './roteamento'
import { contextoDeContas, semCotaAte } from './service'

export type SituacaoDaFila =
  | { tipo: 'rodando'; conta: OpcaoDaFila }
  | { tipo: 'esperando'; motivo: MotivoDaTroca; voltaEm: Date | null; semChave?: boolean }

export interface ChaveDaFila {
  conta: string
  rotulo: string
  gasto: number
  teto: number
  noTeto: boolean
}

export interface FilaDaDemanda {
  contas: OpcaoDaFila[]
  /** Teto em US$ de cada chave de API da fila. */
  tetos: Record<string, number>
  /** Uma barra por chave de API da fila que tem teto: gasto da demanda naquela chave e o teto dela. */
  chaves: ChaveDaFila[]
  /** Rodando: a conta da última execução aberta. Esperando: nenhuma aberta e a fila não tem conta livre. */
  situacao: SituacaoDaFila | null
  avisos: AvisoDaChave[]
  /** O que pode entrar na fila ("Mudar"): as contas ligadas do executor do modelo escolhido. */
  opcoes: OpcaoDaFila[]
}

const TIPOS_DE_AVISO = new Set([
  'passou_para_chave',
  'chave_80',
  'teto',
  'voltou_para_assinatura',
  'custo_nao_informado',
])

function lerAvisos(valor: unknown): AvisoDaChave[] {
  if (!Array.isArray(valor)) return []
  return valor.filter(
    (a): a is AvisoDaChave =>
      typeof a === 'object' &&
      a !== null &&
      TIPOS_DE_AVISO.has((a as { tipo?: unknown }).tipo as string) &&
      typeof (a as { em?: unknown }).em === 'string' &&
      ['string', 'undefined'].includes(typeof (a as { conta?: unknown }).conta),
  )
}

/**
 * Uma entrada por chave de API da fila com teto, na ordem da fila. O gasto de uma conta fora da fila (por
 * exemplo uma chave removida depois, sem linha da conta) não entra: só a fila decide quais barras existem.
 */
function chavesDaFila(
  fila: readonly string[],
  tetos: Record<string, number>,
  gastos: ReadonlyMap<string, number>,
  contas: readonly { chave: string; rotulo: string; tipo: string }[],
): ChaveDaFila[] {
  return fila.flatMap((conta) => {
    const teto = tetos[conta]
    const linha = contas.find((c) => c.chave === conta)
    // sem linha da conta (chave removida depois) ou que não é chave de API: não vira barra
    if (teto === undefined || !linha || linha.tipo !== 'api') return []
    const gasto = gastos.get(conta) ?? 0
    return [{ conta, rotulo: linha.rotulo, gasto, teto, noTeto: gasto >= teto }]
  })
}

/** As contas ligadas com o rótulo do dono: o campo da fila na criação da demanda (e da ideia). */
export async function contasParaAFila(): Promise<ContaParaAFila[]> {
  const [ligadas, rotulos] = await Promise.all([
    contasLigadas(),
    db.contaDeExecucao.findMany({ select: { chave: true, rotulo: true } }),
  ])
  const rotulo = new Map(rotulos.map((r) => [r.chave, r.rotulo]))
  return ligadas.map((c) => ({ ...c, rotulo: rotulo.get(c.chave) ?? c.chave }))
}

/**
 * A fila da demanda para o cartão "Contas". Só existe com modelo escolhido (a fila vale só com ele) ou com
 * algum aviso da chave já gravado; senão, null.
 */
export async function obterFilaDaDemanda(
  demandaId: string,
  agora: Date,
): Promise<FilaDaDemanda | null> {
  const d = await db.demanda.findUnique({
    where: { id: demandaId },
    select: { modeloEscolhido: true, filaDeContas: true, tetosApiUsd: true, avisosDaChave: true },
  })
  if (!d) return null
  const avisos = lerAvisos(d.avisosDaChave)
  if (!d.modeloEscolhido && d.filaDeContas.length === 0 && avisos.length === 0) return null

  const [todas, ligadas, gastos, ocupadas, aberta] = await Promise.all([
    db.contaDeExecucao.findMany({ select: { chave: true, rotulo: true, tipo: true } }),
    contasLigadas(),
    gastoPorContaDaDemanda(db, demandaId),
    contasOcupadasNaDemanda(db, demandaId),
    db.execucaoOperacional.findFirst({
      where: {
        encerradaEm: null,
        conta: { not: null },
        etapa: { revisao: { plano: { demandaId } } },
      },
      orderBy: { iniciadaEm: 'desc' },
      select: { conta: true },
    }),
  ])
  const opcao = (chave: string): OpcaoDaFila => {
    const c = todas.find((t) => t.chave === chave)
    return { chave, rotulo: c?.rotulo ?? chave, tipo: c?.tipo === 'api' ? 'api' : 'assinatura' }
  }
  const tetos = lerTetosDoBanco(d.tetosApiUsd)
  const escolha = d.modeloEscolhido ? lerModeloEscolhido(d.modeloEscolhido, ligadas) : null
  const comRotulo = ligadas.map((c) => ({ ...c, rotulo: opcao(c.chave).rotulo }))
  const opcoes =
    escolha && escolha.modelo !== null
      ? opcoesDaFila(comRotulo, escolha.executor as ContaParaAFila['executor'], escolha.modelo)
      : []

  let situacao: SituacaoDaFila | null = null
  if (aberta?.conta) {
    situacao = { tipo: 'rodando', conta: opcao(aberta.conta) }
  } else if (escolha && d.filaDeContas.length > 0) {
    // só há o que esperar com etapa do modelo escolhido pendente (como a faixa do modelo)
    const pendentes = await db.etapaOperacional.count({
      where: {
        estado: 'pendente',
        tipo: { in: [...PODE_TROCAR_DE_EXECUTOR] },
        revisao: { aprovadaEm: { not: null }, plano: { demandaId } },
      },
    })
    if (pendentes > 0) {
      // o mesmo recorte do roteamento: ligadas e declaradas por algum worker ativo
      const [{ todas: declaradas }, semCota] = await Promise.all([
        contextoDeContas(db, '', agora),
        semCotaAte(db, agora),
      ])
      const r = decidirPelaFila(
        'implementacao',
        'baixo',
        escolha,
        { fila: { contas: d.filaDeContas, tetos }, gastos, ocupadas },
        declaradas,
        semCota,
        agora,
      )
      if ('espera' in r) {
        // direto da conta, ligada ou não: a conta de API sem chave fica desligada, fora das declaradas
        const primeira =
          r.motivo === 'desligada'
            ? await db.contaDeExecucao.findUnique({
                where: { chave: d.filaDeContas[0] },
                select: { tipo: true, chaveApiCifrada: true },
              })
            : null
        const semChave = primeira?.tipo === 'api' && primeira.chaveApiCifrada === null
        situacao = {
          tipo: 'esperando',
          motivo: r.motivo,
          voltaEm: r.espera,
          ...(semChave ? { semChave } : {}),
        }
      }
    }
  }

  return {
    contas: d.filaDeContas.map(opcao),
    tetos,
    chaves: chavesDaFila(d.filaDeContas, tetos, gastos, todas),
    situacao,
    avisos,
    opcoes,
  }
}
