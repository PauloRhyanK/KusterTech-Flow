import { notFound, redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { obterComparacao } from '@/modules/estudio/canvas-queries'
import { Comparar } from './_componentes/comparar'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const numero = (v: string | string[] | undefined): number | undefined => {
  const n = typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : NaN
  return Number.isInteger(n) && n > 0 ? n : undefined
}

/** Tela 5 do protótipo: comparar versões de uma tela e aprovar. */
export default async function CompararVersoes({
  params,
  searchParams,
}: {
  params: Promise<{ ideiaId: string; telaId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const { ideiaId, telaId } = await params
  if (!UUID.test(ideiaId) || !UUID.test(telaId)) notFound()
  const q = await searchParams
  // `null` também quando o leitor não pode ver a ideia (`podeVerIdeia`): 404 sem dizer se existe
  const dados = await obterComparacao(sessao.sujeito, ideiaId, telaId, {
    a: numero(q.a),
    b: numero(q.b),
  })
  if (dados === null) notFound()
  return <Comparar dados={dados} />
}
