import { notFound, redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import {
  obterMudancaDaDemanda,
  obterTelaDoPlanejamento,
} from '@/modules/fabrica-operacao/queries-do-planejamento'
import { fontesUsadasNaTela, reunioesDoProjeto } from '@/modules/conhecimento/reunioes'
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
  // reuniões (K2): só com o módulo do conhecimento e para quem lê o conhecimento
  const comReunioes = moduloAtivo('conhecimento') && autorizar(sessao.sujeito, 'conhecimento.ler')
  const [reunioes, fontesUsadas] = comReunioes
    ? await Promise.all([
        reunioesDoProjeto(sessao.sujeito, dados.demanda.projetoId, dados.anexadas),
        fontesUsadasNaTela(sessao.sujeito, dados.demanda.projetoId, dados.tela.plano?.fontes ?? []),
      ])
    : [null, []]
  return (
    <PlanejarComigo
      {...dados}
      mudanca={mudanca}
      reunioes={reunioes}
      fontesUsadas={fontesUsadas}
      podeAgir={autorizar(sessao.sujeito, 'configuracoes.gerenciar')}
    />
  )
}
