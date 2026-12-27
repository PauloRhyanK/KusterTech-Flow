'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { recusaEmConsulta } from '@/lib/modo-consulta'
import { moduloAtivo } from '@/lib/modulos'
import { exigirModulo } from '@/lib/modulos-rota'
import { ArmazenamentoNaoConfigurado } from '@/modules/demandas/arquivos'
import { NIVEIS } from '@/modules/demandas/contrato'
import { criarDemanda } from '@/modules/demandas/service'
import { criarIdeiaDaDemanda } from '@/modules/estudio/service'
import { resumirErroParaLog } from '@/modules/github/model'
import { lerTetos } from '@/modules/fabrica-operacao/fila'

export interface EstadoDaNovaDemanda {
  erro?: string
}

const MENSAGEM_SEM_PERMISSAO = 'Sem permissão para criar demandas.'
const MENSAGEM_GENERICA =
  'Não foi possível completar a operação agora. Tente novamente em instantes.'
const DADOS_INVALIDOS = 'Dados inválidos.'
const MAXIMO_DE_ANEXOS = 3

const schema = z.object({
  paperclip: z.literal('sim').nullable(),
  projetoId: z.uuid({ error: 'Escolha o projeto.' }),
  repositorioId: z.uuid({ error: 'Repositório inválido.' }).nullable(),
  titulo: z
    .string({ error: DADOS_INVALIDOS })
    .trim()
    .min(1, 'Informe o que você quer.')
    .max(120, 'O título pode ter até 120 caracteres.'),
  descricao: z
    .string({ error: DADOS_INVALIDOS })
    .max(4000, 'Os detalhes podem ter até 4000 caracteres.'),
  nivel: z.enum(NIVEIS, { error: 'Escolha quanto você quer acompanhar.' }),
  temTela: z.enum(['sim', 'nao'], { error: 'Diga se a demanda tem tela.' }),
  // Caixa marcada chega como 'sim'; desmarcada não chega.
  planejamentoPesado: z.literal('sim', { error: DADOS_INVALIDOS }).nullable(),
  // "A Fábrica escolhe" chega vazio; o service confere se a conta do modelo está ligada.
  modeloEscolhido: z
    .string({ error: DADOS_INVALIDOS })
    .regex(/^(claude|codex|agy):[A-Za-z0-9._-]{1,64}$/, DADOS_INVALIDOS)
    .nullable(),
  // Fila de contas (na ordem); o teto de cada chave vem em `teto:<conta>` e o service confere tudo.
  contas: z.array(z.string().trim().min(1, 'Conta inválida.')).max(10, 'Fila grande demais.'),
  // Vinda do "Resolver".
  resolver: z.uuid({ error: DADOS_INVALIDOS }).nullable(),
})

export async function criarDemandaAction(
  _estado: EstadoDaNovaDemanda,
  form: FormData,
): Promise<EstadoDaNovaDemanda> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('demandas')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')

  const repositorio = form.get('repositorioId')
  const parse = schema.safeParse({
    paperclip: form.get('paperclip'),
    projetoId: form.get('projetoId'),
    repositorioId: typeof repositorio === 'string' && repositorio !== '' ? repositorio : null,
    titulo: form.get('titulo'),
    descricao: form.get('descricao') ?? '',
    nivel: form.get('nivel'),
    temTela: form.get('temTela'),
    planejamentoPesado: form.get('planejamentoPesado'),
    modeloEscolhido: form.get('modeloEscolhido') || null,
    contas: form.getAll('contas').map(String),
    resolver: form.get('resolver'),
  })
  if (!parse.success) return { erro: parse.error.issues[0]?.message ?? DADOS_INVALIDOS }
  const tetos = lerTetos(form, parse.data.contas)

  // Campo de arquivo vazio chega como um arquivo sem nome e sem bytes.
  const anexos = form.getAll('anexos').filter((a): a is File => a instanceof File && a.size > 0)
  if (anexos.length > MAXIMO_DE_ANEXOS) return { erro: 'Envie até 3 anexos.' }

  // "Planejar comigo" com o Estúdio ligado: a conversa acontece lá e a demanda nasce ao consolidar.
  // As entradas automáticas (tickets, relatos, API do kit) continuam na tela antiga.
  if (
    parse.data.paperclip === null &&
    parse.data.nivel === 'planejar_comigo' &&
    parse.data.resolver === null &&
    moduloAtivo('estudio')
  ) {
    let ideiaId: string
    try {
      ;({ ideiaId } = await criarIdeiaDaDemanda(sessao.sujeito, {
        projetoId: parse.data.projetoId,
        titulo: parse.data.titulo,
        descricao: parse.data.descricao,
        anexos,
        temTela: parse.data.temTela === 'sim',
        planejamentoPesado: parse.data.planejamentoPesado === 'sim',
        modeloEscolhido: parse.data.modeloEscolhido,
        filaDeContas: parse.data.contas,
        tetosApiUsd: tetos,
      }))
    } catch (erro) {
      if (erro instanceof ErroDeAutorizacao) return { erro: MENSAGEM_SEM_PERMISSAO }
      if (erro instanceof ErroDeDominio) return { erro: erro.message }
      log.error({ erro: resumirErroParaLog(erro) }, 'Erro inesperado ao abrir a ideia no Estúdio.')
      return { erro: MENSAGEM_GENERICA }
    }
    revalidatePath('/estudio')
    redirect(`/estudio/nova?ideia=${ideiaId}`)
  }

  let id: string
  try {
    ;({ id } = await criarDemanda(sessao.sujeito, {
      ...(parse.data.paperclip ? { paperclip: true } : {}),
      projetoId: parse.data.projetoId,
      repositorioId: parse.data.repositorioId,
      titulo: parse.data.titulo,
      descricao: parse.data.descricao,
      nivel: parse.data.nivel,
      planejamentoPesado: parse.data.planejamentoPesado === 'sim',
      modeloEscolhido: parse.data.modeloEscolhido,
      filaDeContas: parse.data.contas,
      tetosApiUsd: tetos,
      temTela: parse.data.temTela === 'sim',
      anexos,
      resolve: parse.data.resolver,
    }))
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return { erro: MENSAGEM_SEM_PERMISSAO }
    if (erro instanceof ErroDeDominio) return { erro: erro.message }
    if (erro instanceof ArmazenamentoNaoConfigurado) return { erro: erro.message }
    log.error({ erro: resumirErroParaLog(erro) }, 'Erro inesperado ao criar a demanda.')
    return { erro: MENSAGEM_GENERICA }
  }
  revalidatePath('/demandas')
  redirect(`/demandas/${id}`)
}
