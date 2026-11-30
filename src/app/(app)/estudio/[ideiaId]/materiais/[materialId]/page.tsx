import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { obterDiagrama } from '@/modules/estudio/desenhos-queries'

/**
 * O diagrama da conversa dentro de uma página do Flow (E9): o HTML do Archify roda num `<iframe sandbox>` só
 * com `allow-scripts` (origem opaca, sem navegar a janela, sem formulário nem pop-up); a rota do HTML ainda
 * manda o próprio CSP e só aceita ser embutida pelo Flow.
 */
export default async function DiagramaDaIdeia({
  params,
}: {
  params: Promise<{ ideiaId: string; materialId: string }>
}) {
  if (!moduloAtivo('estudio')) notFound()
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const { ideiaId, materialId } = await params
  const diagrama = await obterDiagrama(sessao.sujeito, ideiaId, materialId)
  if (diagrama === null) notFound()
  return (
    <div className="-m-6 flex min-h-[calc(100dvh-3.5rem)] flex-col md:min-h-dvh">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3 sm:px-6">
        <Link
          href={`/estudio/${ideiaId}`}
          aria-label="Voltar à conversa"
          className="inline-flex size-8 items-center justify-center rounded-compacto text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="truncate text-[17px] font-semibold text-text-primary">
            {diagrama.titulo}
          </h1>
          <p className="text-xs text-text-secondary">Archify · diagrama da conversa</p>
        </div>
      </header>
      <iframe
        title={diagrama.titulo}
        src={`/estudio/${ideiaId}/materiais/${materialId}/html`}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className="min-h-[70dvh] w-full flex-1 border-0 bg-surface"
      />
    </div>
  )
}
