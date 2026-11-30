import { notFound, redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { obterConsolidacao, obterConversa } from '@/modules/estudio/queries'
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
  return <Conversa tela={tela} consolidacao={consolidacao} />
}
