import { redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { listarCuradoria } from '@/modules/conhecimento/queries'
import { fatosDasReunioes } from '@/modules/conhecimento/reunioes'
import { CartaoDaCuradoria } from '../_componentes/cartao-da-curadoria'
import { FatosDaReuniao } from '../_componentes/fatos-da-reuniao'

export default async function CuradoriaDoConhecimento() {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const [itens, reunioes] = await Promise.all([
    listarCuradoria(sessao.sujeito),
    fatosDasReunioes(sessao.sujeito),
  ])
  const podeCurar = autorizar(sessao.sujeito, 'conhecimento.curar')
  if (itens.length === 0 && reunioes.length === 0) {
    return <p className="text-sm text-text-tertiary">Nada precisa de você agora.</p>
  }
  return (
    <div className="space-y-6">
      {reunioes.length > 0 && (
        <section aria-label="Fatos das reuniões" className="space-y-3">
          {reunioes.map((r) => (
            <FatosDaReuniao key={r.fonte.id} reuniao={r} podeCurar={podeCurar} />
          ))}
        </section>
      )}
      {itens.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {itens.map((i) => (
            <CartaoDaCuradoria key={i.id} item={i} podeCurar={podeCurar} />
          ))}
        </div>
      )}
    </div>
  )
}
