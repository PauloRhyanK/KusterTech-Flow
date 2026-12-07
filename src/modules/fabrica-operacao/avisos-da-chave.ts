/**
 * Avisos da chave de API gravados na demanda (`Demanda.avisosDaChave`): passou a usar a chave, chegou a 80% do
 * teto, bateu no teto, voltou para a assinatura (e, vindo do resultado do worker, custo não informado).
 * Regra pura: o serviço lê o gasto e as contas e grava o que esta função manda.
 */

export type TipoDeAviso =
  'passou_para_chave' | 'chave_80' | 'teto' | 'voltou_para_assinatura' | 'custo_nao_informado'

export interface AvisoDaChave {
  tipo: TipoDeAviso
  /** Quando o aviso foi gravado (ISO). */
  em: string
  /** A chave de API do aviso (`chave_80`, `teto`). Os avisos antigos não têm: eram da `fabrica-api`. */
  conta?: string
}

/** O que `novosAvisos` manda gravar; o serviço acrescenta o `em`. */
export type NovoAviso = Pick<AvisoDaChave, 'tipo' | 'conta'>

/** A única chave que existia antes de haver `conta` no aviso. */
export const CONTA_DOS_AVISOS_ANTIGOS = 'fabrica-api'

/** A conta de um aviso já gravado: a do campo, ou a chave antiga quando o campo não existe. */
export const contaDoAviso = (a: Pick<AvisoDaChave, 'conta'>) => a.conta ?? CONTA_DOS_AVISOS_ANTIGOS

/** O mesmo aviso (tipo e conta) já está na lista? */
export const jaFoiAvisado = (avisos: readonly AvisoDaChave[], novo: NovoAviso) =>
  avisos.some(
    (a) => a.tipo === novo.tipo && (novo.conta === undefined || contaDoAviso(a) === novo.conta),
  )

/** Saem uma vez só por conta e demanda (o `teto` da conta volta se o dono subir o teto dela: a fila apaga o aviso antigo). */
const UMA_VEZ: readonly TipoDeAviso[] = ['chave_80', 'teto']

/** Fração do teto em que o dono é avisado. */
export const FRACAO_DO_AVISO = 0.8

/**
 * O que avisar entre o antes e o depois de uma tarefa (ou de um custo gravado) da demanda.
 * - Sem conta anterior (primeira execução da demanda) vale como assinatura: cair direto na chave avisa.
 * - `chave_80` e `teto` olham o gasto da conta de `depois` contra o teto dela e só saem se essa conta ainda
 *   não foi avisada; se o gasto já passou do teto, o `chave_80` fica de fora (o `teto` basta).
 * - Conta sem teto, nenhum aviso de gasto.
 */
export function novosAvisos(
  antes: { contaAtual: string | null },
  depois: { contaAtual: string },
  tetos: Readonly<Record<string, number>>,
  gastos: ReadonlyMap<string, number>,
  tipoDaConta: (chave: string) => 'assinatura' | 'api',
  jaAvisados: readonly AvisoDaChave[],
): NovoAviso[] {
  const avisos: NovoAviso[] = []
  if (antes.contaAtual !== depois.contaAtual) {
    // sem conta anterior (primeira execução da demanda), conta como assinatura
    const era = antes.contaAtual === null ? 'assinatura' : tipoDaConta(antes.contaAtual)
    const agora = tipoDaConta(depois.contaAtual)
    if (era !== 'api' && agora === 'api') {
      avisos.push({ tipo: 'passou_para_chave', conta: depois.contaAtual })
    }
    if (era === 'api' && agora !== 'api') {
      avisos.push({ tipo: 'voltou_para_assinatura', conta: antes.contaAtual! })
    }
  }
  const conta = depois.contaAtual
  const teto = tetos[conta]
  if (teto !== undefined && teto > 0) {
    const gasto = gastos.get(conta) ?? 0
    const ja = (tipo: TipoDeAviso) => jaFoiAvisado(jaAvisados, { tipo, conta })
    const bateu = gasto >= teto
    if (!bateu && gasto >= teto * FRACAO_DO_AVISO && !ja('chave_80')) {
      avisos.push({ tipo: 'chave_80', conta })
    }
    if (bateu && !ja('teto')) avisos.push({ tipo: 'teto', conta })
  }
  return avisos
}

export const avisoSaiUmaVez = (tipo: TipoDeAviso) => UMA_VEZ.includes(tipo)
