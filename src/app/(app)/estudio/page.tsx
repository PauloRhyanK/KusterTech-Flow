import { redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { rotuloDoParceiro } from '@/modules/estudio/model'
import { listarDemandasEmAndamento, listarIdeias } from '@/modules/estudio/queries'
import { formatarIdade } from '@/modules/inicio/model'
import { Central } from './_componentes/central'

export default async function CentralDoEstudio() {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const agora = new Date()
  const [ideias, demandas] = await Promise.all([
    listarIdeias(sessao.sujeito, agora),
    listarDemandasEmAndamento(sessao.sujeito),
  ])
  return (
    <Central
      ideias={ideias.map((i) => ({
        id: i.id,
        titulo: i.titulo,
        origem: i.origem,
        estado: i.estado,
        projeto: i.projeto,
        parceiro: rotuloDoParceiro(i.parceiro),
        selo: i.resumo.selo,
        linha: i.resumo.linha,
        ha: formatarIdade(i.atualizadaEm, agora),
        demanda: i.demanda,
      }))}
      demandas={demandas.map((d) => ({
        id: d.id,
        titulo: d.titulo,
        projeto: d.projeto,
        situacao: d.situacao,
        ha: formatarIdade(d.atualizadaEm, agora),
      }))}
    />
  )
}
