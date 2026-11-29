import { notFound, redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import { obterDesempenho } from '@/modules/fabrica-operacao/queries-do-desempenho'
import { PainelDeDesempenho } from './painel-de-desempenho'

export const dynamic = 'force-dynamic'

export default async function PaginaDeDesempenho({
  searchParams,
}: {
  searchParams: Promise<{ dias?: string }>
}) {
  if (!moduloAtivo('fabrica-operacao')) notFound()
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  if (!autorizar(sessao.sujeito, 'desenvolvimento.ler')) return <SemPermissao />
  const dias = (await searchParams).dias === '30' ? 30 : 7
  const desempenho = await obterDesempenho(sessao.sujeito, dias, new Date())
  return <PainelDeDesempenho d={desempenho} />
}
