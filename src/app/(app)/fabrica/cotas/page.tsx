import { notFound, redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import { obterCotas } from '@/modules/fabrica-operacao/queries-das-cotas'
import { PainelDeCotas } from './painel-de-cotas'

export const dynamic = 'force-dynamic'

export default async function PaginaDeCotas() {
  if (!moduloAtivo('fabrica-operacao')) notFound()
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  if (!autorizar(sessao.sujeito, 'desenvolvimento.ler')) return <SemPermissao />
  const agora = new Date()
  return <PainelDeCotas cotas={await obterCotas(sessao.sujeito, agora)} agora={agora} />
}
