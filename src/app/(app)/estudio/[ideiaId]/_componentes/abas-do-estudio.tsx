import Link from 'next/link'
import { ClipboardList, Lightbulb, MessageSquare, PanelsTopLeft } from 'lucide-react'
import { cn } from '@/lib/utils'

export type AbaDoEstudio = 'estudio' | 'conversa' | 'canvas' | 'plano'

/**
 * As abas de baixo do celular (protótipo: Estúdio, Conversa, Canvas, Plano). "Plano" cobre o plano mestre, o
 * crítico e a aprovação. No computador some (a navegação é a lateral e os botões de cada tela). Quem usa deixa
 * espaço embaixo (`pb-16 md:pb-0`).
 */
export function AbasDoEstudio({ ideiaId, atual }: { ideiaId: string; atual: AbaDoEstudio }) {
  const abas = [
    { aba: 'estudio', rotulo: 'Estúdio', href: '/estudio', Icone: Lightbulb },
    { aba: 'conversa', rotulo: 'Conversa', href: `/estudio/${ideiaId}`, Icone: MessageSquare },
    { aba: 'canvas', rotulo: 'Canvas', href: `/estudio/${ideiaId}/canvas`, Icone: PanelsTopLeft },
    { aba: 'plano', rotulo: 'Plano', href: `/estudio/${ideiaId}/plano`, Icone: ClipboardList },
  ] as const
  return (
    <nav
      aria-label="Seções da ideia"
      className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {abas.map(({ aba, rotulo, href, Icone }) => (
        <Link
          key={aba}
          href={href}
          aria-current={aba === atual ? 'page' : undefined}
          className={cn(
            'flex flex-col items-center gap-0.5 pt-2 pb-2.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            aba === atual ? 'font-semibold text-context-active' : 'text-text-tertiary',
          )}
        >
          <Icone aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />
          {rotulo}
        </Link>
      ))}
    </nav>
  )
}
