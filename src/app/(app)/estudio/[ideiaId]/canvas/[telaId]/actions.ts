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
import {
  aprovarTodas,
  aprovarVersaoDaTela,
  manterVersaoAprovada,
} from '@/modules/estudio/canvas-service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDaComparacao {
  erro?: string
  /** "v3 aprovada." / "Mantida a v2." / "4 telas aprovadas." */
  feito?: string
}

const versaoSchema = z.object({
  ideiaId: z.uuid({ error: 'Ideia inválida.' }),
  versaoId: z.uuid({ error: 'Versão inválida.' }),
})

async function exigirSessao() {
  exigirModulo('estudio')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  return sessao
}

function traduzirErro(erro: unknown, contexto: string): EstadoDaComparacao {
  if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
  if (erro instanceof ErroDeDominio) return { erro: erro.message }
  log.error({ erro: resumirErroParaLog(erro) }, `Erro inesperado ao ${contexto}.`)
  return { erro: 'Não foi possível completar agora. Tente de novo em instantes.' }
}

function revalidar(ideiaId: string) {
  revalidatePath(`/estudio/${ideiaId}/canvas`, 'layout')
  revalidatePath(`/estudio/${ideiaId}`)
}

/** "Aprovar a vN": só o dono, no Flow; o Doop espelha pela sincronia. */
export async function aprovarVersaoAction(
  _e: EstadoDaComparacao,
  form: FormData,
): Promise<EstadoDaComparacao> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = versaoSchema.safeParse(Object.fromEntries(form))
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Pedido inválido.' }
  try {
    const r = await aprovarVersaoDaTela(sessao.sujeito, lido.data.versaoId)
    revalidar(lido.data.ideiaId)
    return { feito: `v${r.numero} aprovada.` }
  } catch (erro) {
    return traduzirErro(erro, 'aprovar a versão da tela')
  }
}

/** "Manter a vN": a proposta é recusada e a aprovada volta a valer (e ao Doop, pela sincronia). */
export async function manterVersaoAction(
  _e: EstadoDaComparacao,
  form: FormData,
): Promise<EstadoDaComparacao> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = versaoSchema.safeParse(Object.fromEntries(form))
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Pedido inválido.' }
  try {
    const r = await manterVersaoAprovada(sessao.sujeito, lido.data.versaoId)
    revalidar(lido.data.ideiaId)
    return { feito: `Mantida a v${r.numero}.` }
  } catch (erro) {
    return traduzirErro(erro, 'manter a versão aprovada')
  }
}

const canvasSchema = z.object({
  ideiaId: z.uuid({ error: 'Ideia inválida.' }),
  canvasId: z.uuid({ error: 'Canvas inválido.' }),
})

/** "Aprovar todas" (só com Desenhos: aprovar o conjunto). */
export async function aprovarTodasAction(
  _e: EstadoDaComparacao,
  form: FormData,
): Promise<EstadoDaComparacao> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = canvasSchema.safeParse(Object.fromEntries(form))
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Pedido inválido.' }
  try {
    const { aprovadas } = await aprovarTodas(sessao.sujeito, lido.data.canvasId)
    revalidar(lido.data.ideiaId)
    return { feito: aprovadas === 1 ? '1 tela aprovada.' : `${aprovadas} telas aprovadas.` }
  } catch (erro) {
    return traduzirErro(erro, 'aprovar todas as telas')
  }
}
