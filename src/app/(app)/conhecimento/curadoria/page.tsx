import { redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { listarCuradoria } from '@/modules/conhecimento/queries'
import { CartaoDaCuradoria } from '../_componentes/cartao-da-curadoria'

export default async function CuradoriaDoConhecimento() {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const itens = await listarCuradoria(sessao.sujeito)
  const podeCurar = autorizar(sessao.sujeito, 'conhecimento.curar')
  if (itens.length === 0) {
    return <p className="text-sm text-text-tertiary">Nada precisa de você agora.</p>
  }
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {itens.map((i) => (
        <CartaoDaCuradoria key={i.id} item={i} podeCurar={podeCurar} />
      ))}
    </div>
  )
}
