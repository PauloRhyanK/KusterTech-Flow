import { redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import { listarProjetosDoLeitor } from '@/modules/conhecimento/queries'
import { FormularioDaFonte } from '../../_componentes/formulario-da-fonte'

export default async function NovaFonte() {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  if (!autorizar(sessao.sujeito, 'conhecimento.importar')) return <SemPermissao />
  const projetos = await listarProjetosDoLeitor(sessao.sujeito)
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold text-text-primary">Adicionar fonte</h2>
      <FormularioDaFonte projetos={projetos} />
    </div>
  )
}
