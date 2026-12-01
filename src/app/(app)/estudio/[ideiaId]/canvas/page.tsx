import { notFound, redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { obterCanvas } from '@/modules/estudio/canvas-queries'
import { Canvas } from './_componentes/canvas'

export default async function CanvasDaIdeia({
  params,
  searchParams,
}: {
  params: Promise<{ ideiaId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const { ideiaId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(ideiaId)) notFound()
  // `null` também quando o leitor não pode ver a ideia (`podeVerIdeia`): 404 sem dizer se existe
  const dados = await obterCanvas(sessao.sujeito, ideiaId)
  if (dados === null) notFound()
  const { tela } = await searchParams
  return <Canvas dados={dados} telaInicial={typeof tela === 'string' ? tela : null} />
}
