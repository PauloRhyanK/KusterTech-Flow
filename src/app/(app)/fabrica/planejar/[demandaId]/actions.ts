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
import { responderNoPlanejamento } from '@/modules/fabrica-operacao/planejamento'
import { aprovarRevisao } from '@/modules/fabrica-operacao/service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDoPlanejamento {
  erro?: string
  sucesso?: string
}

function traduzirErro(erro: unknown, contexto: string): EstadoDoPlanejamento {
  if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
  if (erro instanceof ErroDeDominio) return { erro: erro.message }
  log.error({ erro: resumirErroParaLog(erro) }, `Erro inesperado ao ${contexto}.`)
  return { erro: 'Não foi possível completar agora. Tente de novo em instantes.' }
}

async function exigirSessao() {
  exigirModulo('fabrica-operacao')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  return sessao
}

const respostaSchema = z.object({
  demandaId: z.uuid({ error: 'Demanda inválida.' }),
  texto: z.string().max(4000).optional().default(''),
  opcao: z.string().max(120).optional(),
  fonteId: z.uuid({ error: 'Reunião inválida.' }).optional(),
})

/** Responder a pergunta (por opção ou texto) ou pedir ajuste no plano. */
export async function responderAction(
  _estado: EstadoDoPlanejamento,
  form: FormData,
): Promise<EstadoDoPlanejamento> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = respostaSchema.safeParse({
    demandaId: form.get('demandaId'),
    texto: form.get('texto') ?? undefined,
    opcao: form.get('opcao') ?? undefined,
    fonteId: form.get('fonteId') || undefined,
  })
  if (!lido.success) return { erro: 'Resposta inválida.' }
  try {
    await responderNoPlanejamento(sessao.sujeito, lido.data.demandaId, {
      texto: lido.data.texto,
      opcao: lido.data.opcao ?? null,
      fonteId: lido.data.fonteId ?? null,
    })
    revalidatePath(`/fabrica/planejar/${lido.data.demandaId}`)
    revalidatePath(`/demandas/${lido.data.demandaId}`)
    return { sucesso: 'Recebido.' }
  } catch (erro) {
    return traduzirErro(erro, 'responder no planejamento')
  }
}

const aprovarSchema = z.object({
  demandaId: z.uuid({ error: 'Demanda inválida.' }),
  revisaoId: z.uuid({ error: 'Versão inválida.' }),
  hash: z.string().regex(/^[0-9a-f]{64}$/, { error: 'Versão inválida.' }),
})

/** Aprova exatamente a versão mostrada (o hash vai no formulário). */
export async function aprovarVersaoAction(
  _estado: EstadoDoPlanejamento,
  form: FormData,
): Promise<EstadoDoPlanejamento> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = aprovarSchema.safeParse({
    demandaId: form.get('demandaId'),
    revisaoId: form.get('revisaoId'),
    hash: form.get('hash'),
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    await aprovarRevisao(sessao.sujeito, { revisaoId: lido.data.revisaoId, hash: lido.data.hash })
    revalidatePath(`/fabrica/planejar/${lido.data.demandaId}`)
    revalidatePath(`/demandas/${lido.data.demandaId}`)
    revalidatePath('/fabrica/operacao')
    return { sucesso: 'Aprovado. A Fábrica começou.' }
  } catch (erro) {
    return traduzirErro(erro, 'aprovar a versão do plano')
  }
}
