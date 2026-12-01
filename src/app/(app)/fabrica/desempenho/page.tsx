import { notFound, redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import { obterDesempenho } from '@/modules/fabrica-operacao/queries-do-desempenho'
import { obterMetricasDoEstudio } from '@/modules/estudio/metricas-queries'
import { PainelDeDesempenho } from './painel-de-desempenho'
import { SecaoDoEstudio } from './secao-do-estudio'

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
  const agora = new Date()
  const desempenho = await obterDesempenho(sessao.sujeito, dias, agora)
  // E21: o Estúdio na mesma janela, só com o módulo ligado
  const estudio = moduloAtivo('estudio')
    ? await obterMetricasDoEstudio(sessao.sujeito, dias, agora)
    : null
  return (
    <div className="space-y-5">
      <PainelDeDesempenho d={desempenho} />
      <SecaoDoEstudio m={estudio} />
    </div>
  )
}
