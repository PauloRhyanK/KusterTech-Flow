'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { recusaEmConsulta } from '@/lib/modo-consulta'
import { exigirModulo } from '@/lib/modulos-rota'
import { elementoSchema } from '@/modules/estudio/canvas'
import { abrirCanvas, pedirMudancaNaTela } from '@/modules/estudio/canvas-service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDoCanvas {
  erro?: string
}

/** Abre o Canvas da ideia (idempotente). */
export async function abrirCanvasAction(
  _e: EstadoDoCanvas,
  form: FormData,
): Promise<EstadoDoCanvas> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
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

export interface EstadoDoInspetor {
  erro?: string
  /** O pedido foi para o parceiro: a próxima versão (vN) da tela n. */
  enviado?: { versao: number; tela: number }
}

const pedidoSchema = z.object({
  ideiaId: z.uuid({ error: 'Ideia inválida.' }),
  telaId: z.uuid({ error: 'Tela inválida.' }),
  versaoBaseId: z.uuid({ error: 'Versão inválida.' }),
  texto: z.string().max(1000, { error: 'O pedido ficou longo demais.' }),
  elemento: z.string().max(2000),
})

/** "Pedir ao parceiro": o pedido de mudança num elemento de uma tela (o turno `desenhar` gera a versão nova). */
export async function pedirMudancaAction(
  _e: EstadoDoInspetor,
  form: FormData,
): Promise<EstadoDoInspetor> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('estudio')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const lido = pedidoSchema.safeParse(Object.fromEntries(form))
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Pedido inválido.' }
  let elemento: unknown
  try {
    elemento = JSON.parse(lido.data.elemento)
  } catch {
    elemento = null
  }
  const el = elementoSchema.safeParse(elemento)
  if (!el.success) return { erro: 'Escolha de novo o elemento da tela.' }
  const { ideiaId, telaId, versaoBaseId, texto } = lido.data
  let r: Awaited<ReturnType<typeof pedirMudancaNaTela>>
  try {
    r = await pedirMudancaNaTela(sessao.sujeito, telaId, { versaoBaseId, elemento: el.data, texto })
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
    if (erro instanceof ErroDeDominio) return { erro: erro.message }
    log.error({ erro: resumirErroParaLog(erro) }, 'Erro inesperado ao pedir mudança na tela.')
    return { erro: 'Não foi possível completar agora. Tente de novo em instantes.' }
  }
  revalidatePath(`/estudio/${ideiaId}/canvas`)
  revalidatePath(`/estudio/${ideiaId}`)
  return { enviado: { versao: r.proximaVersao, tela: r.tela } }
}
