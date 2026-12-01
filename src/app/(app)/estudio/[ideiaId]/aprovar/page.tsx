import { notFound, redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { obterAprovacao } from '@/modules/estudio/plano-mestre-queries'
import { AbasDoEstudio } from '../_componentes/abas-do-estudio'
import { Aprovacao } from './_componentes/aprovacao'

export default async function AprovarOPlano({ params }: { params: Promise<{ ideiaId: string }> }) {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const { ideiaId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(ideiaId)) notFound()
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
