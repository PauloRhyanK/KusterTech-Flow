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
}

/** Saem uma vez só por demanda (o `teto` volta se o dono subir o teto: a fila apaga o aviso antigo). */
const UMA_VEZ: readonly TipoDeAviso[] = ['chave_80', 'teto']

/** Fração do teto em que o dono é avisado. */
export const FRACAO_DO_AVISO = 0.8

/**
 * O que avisar entre o antes e o depois de uma tarefa (ou de um custo gravado) da demanda.
 * - Sem conta anterior (primeira execução da demanda) vale como assinatura: cair direto na chave avisa.
 * - `chave_80` e `teto` olham o gasto depois contra o teto e só saem se ainda não foram avisados; se o gasto
 *   já passou do teto, o `chave_80` fica de fora (o `teto` basta).
 * - Sem teto, nenhum aviso de gasto.
 */
export function novosAvisos(
  antes: { contaAtual: string | null; gasto: number },
  depois: { contaAtual: string; gasto: number },
  teto: number | null,
  tipoDaConta: (chave: string) => 'assinatura' | 'api',
  jaAvisados: readonly AvisoDaChave[],
): TipoDeAviso[] {
  const avisos: TipoDeAviso[] = []
  if (antes.contaAtual !== depois.contaAtual) {
    // sem conta anterior (primeira execução da demanda), conta como assinatura
    const era = antes.contaAtual === null ? 'assinatura' : tipoDaConta(antes.contaAtual)
    const agora = tipoDaConta(depois.contaAtual)
    if (era !== 'api' && agora === 'api') avisos.push('passou_para_chave')
    if (era === 'api' && agora !== 'api') avisos.push('voltou_para_assinatura')
  }
  if (teto !== null && teto > 0) {
    const ja = (tipo: TipoDeAviso) => jaAvisados.some((a) => a.tipo === tipo)
    const bateu = depois.gasto >= teto
    if (!bateu && depois.gasto >= teto * FRACAO_DO_AVISO && !ja('chave_80')) avisos.push('chave_80')
    if (bateu && !ja('teto')) avisos.push('teto')
  }
  return avisos
}

export const avisoSaiUmaVez = (tipo: TipoDeAviso) => UMA_VEZ.includes(tipo)
