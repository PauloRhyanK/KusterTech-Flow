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
import { ACOES_NO_ACHADO } from '@/modules/estudio/plano-mestre'
import { decidirAchado, pedirCorrecao } from '@/modules/estudio/plano-mestre-service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDaCritica {
  erro?: string
  /** Muda a cada decisão gravada (a folha da nota fecha). */
  feitoEm?: number
}

function traduzirErro(erro: unknown, contexto: string): EstadoDaCritica {
  if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
  if (erro instanceof ErroDeDominio) return { erro: erro.message }
  log.error({ erro: resumirErroParaLog(erro) }, `Erro inesperado ao ${contexto}.`)
  return { erro: 'Não foi possível completar agora. Tente de novo em instantes.' }
}

async function exigirSessao() {
  exigirModulo('estudio')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  return sessao
}

const id = z.uuid({ error: 'Ideia inválida.' })

const decisaoSchema = z.object({
  ideiaId: id,
  revisaoId: z.uuid({ error: 'Versão inválida.' }),
  indice: z.coerce.number().int().min(0).max(99),
  acao: z.enum(ACOES_NO_ACHADO, { error: 'Esta ação não vale para este achado.' }),
  nota: z.string().max(1000, { error: 'A nota é longa demais.' }),
})

/** Corrigir, discordar ou aceitar como risco um achado do crítico (tela 7). */
export async function decidirAchadoAction(
  _e: EstadoDaCritica,
  form: FormData,
): Promise<EstadoDaCritica> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = decisaoSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    revisaoId: form.get('revisaoId'),
    indice: form.get('indice'),
    acao: form.get('acao'),
    nota: form.get('nota') ?? '',
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Decisão inválida.' }
  const { ideiaId, revisaoId, ...e } = lido.data
  try {
    await decidirAchado(sessao.sujeito, revisaoId, {
      indice: e.indice,
      acao: e.acao,
      ...(e.nota.trim() !== '' ? { nota: e.nota.trim() } : {}),
    })
  } catch (erro) {
    return traduzirErro(erro, 'decidir o achado')
  }
  revalidatePath(`/estudio/${ideiaId}/critica`)
  revalidatePath(`/estudio/${ideiaId}`)
  return { feitoEm: Date.now() }
}

const correcaoSchema = z.object({
  ideiaId: id,
  texto: z
    .string()
    .trim()
    .min(1, { error: 'Escreva o que o planejador deve corrigir.' })
    .max(4000, { error: 'O pedido passou do limite.' }),
})

/** "Pedir correção ao planejador" depois da 3ª rodada: rodada nova com o pedido do dono. */
export async function pedirCorrecaoAction(
  _e: EstadoDaCritica,
  form: FormData,
): Promise<EstadoDaCritica> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = correcaoSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    texto: form.get('texto') ?? '',
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Pedido inválido.' }
  try {
    await pedirCorrecao(sessao.sujeito, lido.data.ideiaId, lido.data.texto)
  } catch (erro) {
    return traduzirErro(erro, 'pedir a correção')
  }
  revalidatePath(`/estudio/${lido.data.ideiaId}/critica`)
  return { feitoEm: Date.now() }
}
