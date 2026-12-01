import { notFound, redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { obterPlanoMestre } from '@/modules/estudio/plano-mestre-queries'
import { AbasDoEstudio } from '../_componentes/abas-do-estudio'
import { Atualizar } from './_componentes/atualizar'
import { PlanoMestre } from './_componentes/plano-mestre'

export default async function PlanoMestreDaIdeia({
  params,
}: {
  params: Promise<{ ideiaId: string }>
}) {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const { ideiaId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(ideiaId)) notFound()
  // `null` também quando o leitor não pode ver a ideia (`podeVerIdeia`): 404 sem dizer se existe
  const tela = await obterPlanoMestre(sessao.sujeito, ideiaId)
  if (tela === null) notFound()
  return (
    <>
      {/* enquanto o parceiro monta ou refaz, a tela se atualiza sozinha */}
      {tela.esperando !== null || tela.problemas.length > 0 ? <Atualizar /> : null}
      <PlanoMestre tela={tela} />
      <AbasDoEstudio ideiaId={ideiaId} atual="plano" />
    </>
  )
}
