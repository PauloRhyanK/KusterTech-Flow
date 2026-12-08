import { notFound, redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { configuracaoAberta } from '@/modules/estudio/model'
import { obterConfiguracao } from '@/modules/estudio/queries'
import { ComoTrabalhar } from './_componentes/como-trabalhar'

export default async function ComoVamosTrabalhar({
  searchParams,
}: {
  searchParams: Promise<{ ideia?: string | string[] }>
}) {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const { ideia } = await searchParams
  if (typeof ideia !== 'string' || ideia === '') redirect('/estudio')
  // `null` também quando a ideia é de um cliente fora do escopo do leitor (`podeVerIdeia`)
  const configuracao = await obterConfiguracao(sessao.sujeito, ideia)
  if (configuracao === null || !configuracaoAberta(configuracao.ideia.estado)) notFound()
  const { ideia: i, clientes, projetos, parceiros } = configuracao
  return (
    <ComoTrabalhar
      ideia={{
        id: i.id,
        origem: i.origem,
        estado: i.estado,
        projetoId: i.projetoId,
        parceiro: i.parceiro,
        autonomiaDoPlanejamento: i.autonomiaDoPlanejamento,
        aprovacaoVisual: i.aprovacaoVisual,
        nivelDeExecucao: i.nivelDeExecucao,
        escopo: i.escopo,
        ferramentas: i.ferramentas,
        pedidoDoCliente: i.pedidoDoCliente,
        pedidoDoClienteFixo: i.origemExterna !== null,
        sessaoAoVivo: i.sessaoAoVivo,
      }}
      clientes={clientes}
      projetos={projetos}
      parceiros={parceiros}
    />
  )
}
