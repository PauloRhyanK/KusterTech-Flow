'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { exigirModulo } from '@/lib/modulos-rota'
import { abrirCanvas } from '@/modules/estudio/canvas-service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDoCanvas {
  erro?: string
}

/** Abre o Canvas da ideia (idempotente). */
export async function abrirCanvasAction(
  _e: EstadoDoCanvas,
  form: FormData,
): Promise<EstadoDoCanvas> {
  exigirModulo('estudio')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const lido = z.uuid().safeParse(form.get('ideiaId'))
  if (!lido.success) return { erro: 'Ideia inválida.' }
  try {
    await abrirCanvas(sessao.sujeito, lido.data)
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
    if (erro instanceof ErroDeDominio) return { erro: erro.message }
    log.error({ erro: resumirErroParaLog(erro) }, 'Erro inesperado ao abrir o Canvas.')
    return { erro: 'Não foi possível completar agora. Tente de novo em instantes.' }
  }
  revalidatePath(`/estudio/${lido.data}/canvas`)
  revalidatePath(`/estudio/${lido.data}`)
  return {}
}
