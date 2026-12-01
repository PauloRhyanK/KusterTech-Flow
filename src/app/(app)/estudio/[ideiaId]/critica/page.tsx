import { notFound, redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { exigirModulo } from '@/lib/modulos-rota'
import { obterCritica } from '@/modules/estudio/critica-queries'
import { Critica } from './_componentes/critica'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Tela 7 do protótipo: o crítico revisou o plano mestre. */
export default async function CriticaDoPlano({ params }: { params: Promise<{ ideiaId: string }> }) {
  exigirModulo('estudio')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const { ideiaId } = await params
  if (!UUID.test(ideiaId)) notFound()
  // `null` também quando o leitor não pode ver a ideia (`podeVerIdeia`): 404 sem dizer se existe
  const dados = await obterCritica(sessao.sujeito, ideiaId)
  if (dados === null) notFound()
  return <Critica dados={dados} />
}
