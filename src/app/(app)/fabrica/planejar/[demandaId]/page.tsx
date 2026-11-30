import { notFound, redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import {
  obterMudancaDaDemanda,
  obterTelaDoPlanejamento,
} from '@/modules/fabrica-operacao/queries-do-planejamento'
import { PlanejarComigo } from './planejar-comigo'

export const dynamic = 'force-dynamic'

export default async function PaginaDoPlanejamento({
  params,
}: {
  params: Promise<{ demandaId: string }>
}) {
  if (!moduloAtivo('fabrica-operacao')) notFound()
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  if (!autorizar(sessao.sujeito, 'desenvolvimento.ler')) return <SemPermissao />
  const { demandaId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(demandaId)) notFound()
  const dados = await obterTelaDoPlanejamento(sessao.sujeito, demandaId)
  if (dados === null) notFound()
  const mudanca = await obterMudancaDaDemanda(sessao.sujeito, demandaId)
  return (
    <PlanejarComigo
      {...dados}
      mudanca={mudanca}
      podeAgir={autorizar(sessao.sujeito, 'configuracoes.gerenciar')}
    />
  )
}
