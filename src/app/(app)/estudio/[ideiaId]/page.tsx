import { notFound, redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { temPlanoMestre } from '@/modules/estudio/plano-mestre-queries'
import { obterConsolidacao, obterConversa } from '@/modules/estudio/queries'
import { metricasDaIdeia } from '@/modules/estudio/metricas-queries'
import { reunioesParaAnexarNaIdeia } from '@/modules/estudio/reunioes-da-ideia'
import { faixaDoRoteiro, roteiroDaIdeiaEmAndamento } from '@/modules/estudio/roteiro-queries'
import { Conversa } from './_componentes/conversa'

export default async function ConversaDaIdeia({
  params,
}: {
  params: Promise<{ ideiaId: string }>
}) {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const { ideiaId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(ideiaId)) notFound()
  // `null` também quando a ideia é de um cliente fora do escopo do leitor (`podeVerIdeia`)
  const tela = await obterConversa(sessao.sujeito, ideiaId)
  if (tela === null) notFound()
  if (tela.ideia.estado === 'rascunho') redirect(`/estudio/nova?ideia=${ideiaId}`)
  const consolidacao = await obterConsolidacao(sessao.sujeito, ideiaId)
  const planoMestre = await temPlanoMestre(sessao.sujeito, ideiaId)
  // reuniões do projeto para o clipe (E16): só com projeto e para quem lê o conhecimento
  const reunioes =
    tela.ideia.projeto !== null && autorizar(sessao.sujeito, 'conhecimento.ler')
      ? await reunioesParaAnexarNaIdeia(sessao.sujeito, ideiaId)
      : null
  // "Gasto até agora" (E21): null sem o módulo ou sem acesso (a leitura confere `podeVerIdeia` de novo)
  const custo = await metricasDaIdeia(sessao.sujeito, ideiaId)
  // o roteiro aprovado em etapas (pacotes grandes): null sem roteiro, sem o módulo ou sem acesso
  const faixa = await faixaDoRoteiro(sessao.sujeito, ideiaId)
  const roteiro = await roteiroDaIdeiaEmAndamento(sessao.sujeito, ideiaId)
  return (
    <Conversa
      tela={{ ...tela, painel: { ...tela.painel, custo } }}
      consolidacao={consolidacao}
      reunioes={reunioes}
      planoMestre={planoMestre}
      roteiro={roteiro}
      faixa={faixa}
    />
  )
}
