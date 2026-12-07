import { redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { obterVisaoDasFeatures } from '@/modules/estudio/visao-queries'
import { Visao } from './_componentes/visao'

export default async function VisaoDasFeatures() {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const agora = new Date()
  const v = await obterVisaoDasFeatures(sessao.sujeito, agora)
  return <Visao features={v.features} contadores={v.contadores} agora={agora} />
}
