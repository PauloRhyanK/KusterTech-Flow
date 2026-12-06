import { notFound, redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import { obterAcompanhamento } from '@/modules/estudio/acompanhamento-queries'
import { Acompanhamento } from './_componentes/acompanhamento'

export const dynamic = 'force-dynamic'

export default async function PaginaDoAcompanhamento({
  params,
}: {
  params: Promise<{ demandaId: string }>
}) {
  if (!moduloAtivo('estudio') || !moduloAtivo('fabrica-operacao')) notFound()
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  if (!autorizar(sessao.sujeito, 'desenvolvimento.ler')) return <SemPermissao />
  const { demandaId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(demandaId)) notFound()
  const dados = await obterAcompanhamento(sessao.sujeito, demandaId)
  if (dados === null) notFound()
  return (
    <Acompanhamento
      dados={dados}
      demandaId={demandaId}
      podeAgir={autorizar(sessao.sujeito, 'configuracoes.gerenciar')}
    />
  )
}
