import { notFound, redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { obterAprovacao } from '@/modules/estudio/plano-mestre-queries'
import { roteiroParaAprovar } from '@/modules/estudio/roteiro-queries'
import { AbasDoEstudio } from '../_componentes/abas-do-estudio'
import { Aprovacao } from './_componentes/aprovacao'
import { AprovacaoDoRoteiro } from './_componentes/aprovacao-do-roteiro'

export default async function AprovarOPlano({ params }: { params: Promise<{ ideiaId: string }> }) {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const { ideiaId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(ideiaId)) notFound()
  // ideia grande: o roteiro esperando o dono (ou com versão nova inválida) toma o lugar do plano mestre
  const roteiro = await roteiroParaAprovar(sessao.sujeito, ideiaId)
  if (roteiro !== null) {
    return (
      <>
        <AprovacaoDoRoteiro tela={roteiro} />
        <AbasDoEstudio ideiaId={ideiaId} atual="plano" />
      </>
    )
  }
  // `null` também sem plano mestre ou quando o leitor não pode ver a ideia (`podeVerIdeia`): 404
  const tela = await obterAprovacao(sessao.sujeito, ideiaId)
  if (tela === null) notFound()
  return (
    <>
      <Aprovacao tela={tela} />
      <AbasDoEstudio ideiaId={ideiaId} atual="plano" />
    </>
  )
}
