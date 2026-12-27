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
import { FERRAMENTAS_DO_PARCEIRO, MODOS_DA_FERRAMENTA } from '@/modules/estudio/ferramentas'
import { APROVACOES_VISUAIS, AUTONOMIAS, NIVEIS_DE_EXECUCAO } from '@/modules/estudio/model'
import { configurarIdeia } from '@/modules/estudio/service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDaConfiguracao {
  erro?: string
}

const id = z.string().trim().min(1).max(64)

const configuracaoSchema = z.object({
  ideiaId: id,
  parceiro: z.string({ error: 'Escolha um parceiro ligado.' }).max(64),
  autonomiaDoPlanejamento: z.enum(AUTONOMIAS, { error: 'Escolha a autonomia.' }),
  aprovacaoVisual: z.enum(APROVACOES_VISUAIS, { error: 'Escolha como aprovar os desenhos.' }),
  nivelDeExecucao: z.enum(NIVEIS_DE_EXECUCAO, {
    error: 'Escolha o que acontece depois do plano.',
  }),
  clientes: z.array(id).max(200),
  projetos: z.array(id).max(200),
  padroes: z.boolean(),
  ferramentas: z.record(z.string(), z.enum(MODOS_DA_FERRAMENTA)),
  projetoId: id.nullable(),
  pedidoDoCliente: z.enum(['sim', 'nao']).optional(),
})

/** "Começar a conversa" / "Salvar": guarda a configuração e abre a conversa. */
export async function configurarIdeiaAction(
  _e: EstadoDaConfiguracao,
  form: FormData,
): Promise<EstadoDaConfiguracao> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('estudio')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const ferramentas: Record<string, FormDataEntryValue | null> = {}
  for (const f of FERRAMENTAS_DO_PARCEIRO.filter((x) => x.naConfiguracao)) {
    const v = form.get(`ferramenta.${f.nome}`)
    if (v !== null) ferramentas[f.nome] = v
  }
  const projetoId = form.get('projetoId')
  const lido = configuracaoSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    parceiro: form.get('parceiro') ?? undefined,
    autonomiaDoPlanejamento: form.get('autonomiaDoPlanejamento'),
    aprovacaoVisual: form.get('aprovacaoVisual'),
    nivelDeExecucao: form.get('nivelDeExecucao'),
    clientes: form.getAll('clientes'),
    projetos: form.getAll('projetos'),
    padroes: form.get('padroes') === 'sim',
    ferramentas,
    projetoId: typeof projetoId === 'string' && projetoId !== '' ? projetoId : null,
    pedidoDoCliente: form.get('pedidoDoCliente') ?? undefined,
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  const { ideiaId, clientes, projetos, padroes, pedidoDoCliente, ...resto } = lido.data
  try {
    await configurarIdeia(sessao.sujeito, ideiaId, {
      ...resto,
      ...(pedidoDoCliente ? { pedidoDoCliente: pedidoDoCliente === 'sim' } : {}),
      escopo: { clientes, projetos, padroes },
    })
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
    if (erro instanceof ErroDeDominio) return { erro: erro.message }
    log.error({ erro: resumirErroParaLog(erro) }, 'Erro inesperado ao configurar a ideia.')
    return { erro: 'Não foi possível completar agora. Tente de novo em instantes.' }
  }
  revalidatePath('/estudio')
  redirect(`/estudio/${ideiaId}`)
}
