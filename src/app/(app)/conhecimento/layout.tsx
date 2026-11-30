import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { Abas } from '@/lib/ui/abas'
import { CabecalhoDePagina } from '@/lib/ui/cabecalho-de-pagina'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import { listarCuradoria } from '@/modules/conhecimento/queries'

export const metadata: Metadata = { title: 'Conhecimento' }
export const dynamic = 'force-dynamic'

export default async function LayoutDoConhecimento({ children }: { children: ReactNode }) {
  if (!moduloAtivo('conhecimento')) notFound()
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  if (!autorizar(sessao.sujeito, 'conhecimento.ler')) return <SemPermissao />
  const curadoria = (await listarCuradoria(sessao.sujeito)).length
  return (
    <div className="space-y-5">
      <CabecalhoDePagina
        trilhas={[{ rotulo: 'Conhecimento' }]}
        titulo="Conhecimento"
        contexto="Regras, decisões e fontes de cada projeto."
      />
      <Abas
        rotulo="Seções do Conhecimento"
        abas={[
          { rotulo: 'Visão', href: '/conhecimento', disponivel: true },
          { rotulo: 'Busca', href: '/conhecimento/busca', disponivel: true },
          { rotulo: 'Fontes', href: '/conhecimento/fontes', disponivel: true },
          {
            rotulo: 'Curadoria',
            href: '/conhecimento/curadoria',
            disponivel: true,
            contador: curadoria,
          },
        ]}
      />
      {children}
    </div>
  )
}
