// Modo consulta (D101): o Flow volta só para receber relatos e triar tickets. Com FLOW_MODO_CONSULTA ligada, só
// gravam a sessão, os sistemas conectados e a triagem; o resto é recusado na entrada (ação ou rota) e de novo em
// `exigirPermissao`. O teste `modo-consulta.spec.ts` percorre todas as ações e rotas e reprova a que escapar.
import { ErroDeDominio } from '@/lib/erros'

export const MENSAGEM_DO_MODO_CONSULTA =
  'O Flow está em modo consulta: aqui só dá para ler. Só os sistemas conectados e os tickets podem ser alterados.'

export class ErroDeModoConsulta extends ErroDeDominio {
  constructor() {
    super(MENSAGEM_DO_MODO_CONSULTA)
    this.name = 'ErroDeModoConsulta'
  }
}

/** Vazia ou `0` = desligado. Qualquer outro valor liga: um erro de digitação nunca libera escrita. */
export function modoConsulta(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const valor = env.FLOW_MODO_CONSULTA?.trim() ?? ''
  return valor !== '' && valor !== '0'
}

/** Primeira linha de toda Server Action que grava fora do que o modo consulta libera. */
export function recusaEmConsulta(): { erro: string } | null {
  return modoConsulta() ? { erro: MENSAGEM_DO_MODO_CONSULTA } : null
}

/** Igual, para a ação de formulário que não devolve estado. */
export function exigirForaDaConsulta(): void {
  if (modoConsulta()) throw new ErroDeModoConsulta()
}
