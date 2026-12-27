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
import { adicionarFonte, removerFonte } from '@/modules/conhecimento/fontes'
import { mudarSituacao } from '@/modules/conhecimento/itens'
import { confirmarFatosEmLote, decidirProposta } from '@/modules/conhecimento/reunioes'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDoConhecimento {
  erro?: string
  sucesso?: string
}

function traduzir(erro: unknown, contexto: string): EstadoDoConhecimento {
  if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
  if (erro instanceof ErroDeDominio) return { erro: erro.message }
  log.error({ erro: resumirErroParaLog(erro) }, `Erro inesperado ao ${contexto}.`)
  return { erro: 'Não foi possível completar agora. Tente de novo em instantes.' }
}

async function sessao() {
  exigirModulo('conhecimento')
  const s = await obterSessao()
  if (!s) redirect('/entrar')
  return s
}

const textoSchema = z.object({
  titulo: z.string().trim().min(1).max(200),
  projetoId: z.uuid({ error: 'Escolha o projeto.' }),
  dataDoDocumento: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal('')),
  classificacao: z.enum(['interna', 'confidencial', 'restrita']),
  texto: z.string().min(1, { error: 'Cole o texto.' }).max(1_000_000),
})

/** Fonte de texto colado (arquivos vão pela rota com streaming). */
export async function adicionarTextoAction(
  _e: EstadoDoConhecimento,
  form: FormData,
): Promise<EstadoDoConhecimento> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const s = await sessao()
  const lido = textoSchema.safeParse(Object.fromEntries(form))
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    const r = await adicionarFonte(s.sujeito, {
      titulo: lido.data.titulo,
      tipo: 'texto',
      projetoId: lido.data.projetoId,
      classificacao: lido.data.classificacao,
      // a data do documento é um dia: meio-dia UTC não muda de dia no fuso de Brasília
      dataDoDocumento: lido.data.dataDoDocumento
        ? new Date(`${lido.data.dataDoDocumento}T12:00:00Z`)
        : null,
      texto: lido.data.texto,
    })
    revalidatePath('/conhecimento/fontes')
    return { sucesso: r.nova ? 'Fonte adicionada.' : 'Essa fonte já estava aqui, igual.' }
  } catch (erro) {
    return traduzir(erro, 'adicionar a fonte')
  }
}

const removerSchema = z.object({
  fonteId: z.uuid(),
  motivo: z.string().trim().min(1, { error: 'Diga por que a fonte sai.' }).max(500),
})

export async function removerFonteAction(
  _e: EstadoDoConhecimento,
  form: FormData,
): Promise<EstadoDoConhecimento> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const s = await sessao()
  const lido = removerSchema.safeParse(Object.fromEntries(form))
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    const r = await removerFonte(s.sujeito, lido.data.fonteId, lido.data.motivo)
    revalidatePath('/conhecimento', 'layout')
    return {
      sucesso:
        r.itensAfetados.length > 0
          ? `Fonte removida. ${r.itensAfetados.length} item(ns) foram para a curadoria.`
          : 'Fonte removida.',
    }
  } catch (erro) {
    return traduzir(erro, 'remover a fonte')
  }
}

const situacaoSchema = z.object({
  itemId: z.uuid(),
  para: z.enum(['confirmado', 'rejeitado', 'arquivado']),
})

export async function decidirItemAction(
  _e: EstadoDoConhecimento,
  form: FormData,
): Promise<EstadoDoConhecimento> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const s = await sessao()
  const lido = situacaoSchema.safeParse(Object.fromEntries(form))
  if (!lido.success) return { erro: 'Dados inválidos.' }
  try {
    await mudarSituacao(s.sujeito, lido.data.itemId, lido.data.para, { motivo: 'curadoria' })
    revalidatePath('/conhecimento', 'layout')
    return { sucesso: 'Feito.' }
  } catch (erro) {
    return traduzir(erro, 'decidir o item')
  }
}

const loteSchema = z.object({
  fonteId: z.uuid(),
  itemIds: z.array(z.uuid()).min(1).max(100),
})

/** Confirma de uma vez os fatos simples de uma reunião (K2); cada um é conferido de novo no servidor. */
export async function confirmarFatosAction(
  fonteId: string,
  itemIds: string[],
): Promise<EstadoDoConhecimento> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const s = await sessao()
  const lido = loteSchema.safeParse({ fonteId, itemIds })
  if (!lido.success) return { erro: 'Dados inválidos.' }
  try {
    const r = await confirmarFatosEmLote(s.sujeito, lido.data.fonteId, lido.data.itemIds)
    revalidatePath('/conhecimento', 'layout')
    revalidatePath('/decidir')
    return {
      sucesso:
        r.ficaram === 0
          ? `Confirmados: ${r.confirmados}.`
          : `Confirmados: ${r.confirmados}. Já tinham mudado e ficaram como estavam: ${r.ficaram}.`,
    }
  } catch (erro) {
    return traduzir(erro, 'confirmar os fatos da reunião')
  }
}

const fatoSchema = z.object({ itemId: z.uuid(), acao: z.enum(['confirmar', 'rejeitar']) })

/** Confirmar ou rejeitar um fato simples de reunião. */
export async function decidirFatoAction(
  itemId: string,
  acao: string,
): Promise<EstadoDoConhecimento> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const s = await sessao()
  const lido = fatoSchema.safeParse({ itemId, acao })
  if (!lido.success) return { erro: 'Dados inválidos.' }
  try {
    await decidirProposta(s.sujeito, lido.data.itemId, lido.data.acao)
    revalidatePath('/conhecimento', 'layout')
    revalidatePath('/decidir')
    return { sucesso: lido.data.acao === 'confirmar' ? 'Confirmado.' : 'Rejeitado.' }
  } catch (erro) {
    return traduzir(erro, 'decidir o fato da reunião')
  }
}
