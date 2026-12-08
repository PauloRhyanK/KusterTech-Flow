import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { CabecalhoDePagina } from '@/lib/ui/cabecalho-de-pagina'
import { usaInicioA } from '@/modules/inicio/inicio-a-model'
import { obterInicioA } from '@/modules/inicio/inicio-a'
import { obterInicio } from '@/modules/inicio/queries'
import { EsperaVoce } from './_inicio/espera-voce'
import { EsperaVoceA } from './_inicio/espera-voce-a'
import { PlacarDoDia } from './_inicio/placar-do-dia'
import { PlanosAndando } from './_inicio/planos-andando'
import { SeusProjetos } from './_inicio/seus-projetos'

export const metadata: Metadata = {
  title: 'Início',
}

export default async function PaginaInicio() {
  const sessao = await obterSessao()
  if (!sessao) {
    redirect('/entrar')
  }
  const { sujeito } = sessao

  const agora = new Date()

  // Quem vê só os próprios clientes continua com o Início deles (espera + projetos).
  if (!usaInicioA(sujeito, moduloAtivo('decidir'))) {
    const inicio = await obterInicio(sujeito, agora)
    return (
      <div className="space-y-6">
        <CabecalhoDePagina
          trilhas={[{ rotulo: 'Início' }]}
          titulo="Início"
          contexto="O que espera você nos seus clientes."
        />
        <EsperaVoce espera={inicio.espera} agora={agora} />
        <SeusProjetos resumo={inicio.seusProjetos} />
      </div>
    )
  }

  const inicio = await obterInicioA(sujeito, agora)
  return (
    <div className="space-y-6">
      <CabecalhoDePagina
        trilhas={[{ rotulo: 'Início' }]}
        titulo="Início"
        contexto="O que espera você, o que está andando e como foi o dia."
      />
      <EsperaVoceA itens={inicio.esperaVoce} falhou={inicio.esperaVoceFalhou} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <PlanosAndando
          planos={inicio.planos}
          conversando={inicio.conversando}
          falhou={inicio.planosFalhou}
        />
        <PlacarDoDia placar={inicio.placar} />
      </div>
    </div>
  )
}
