import { BadgeDeEstado, type TomDeEstado } from '@/lib/ui/badge-de-estado'
import { cn } from '@/lib/utils'

export interface CartaoDeOpcaoProps {
  tipo: 'radio' | 'checkbox'
  nome: string
  valor: string
  titulo: string
  ajuda: string
  selo?: { texto: string; tom: TomDeEstado }
  desabilitado?: boolean
  /** Estado inicial (o formulário guarda o valor; a action lê no envio). */
  marcado: boolean
  className?: string
}

/** Cartão clicável com um rádio ou uma caixa escondidos: título, ajuda e um selo opcional no canto. */
export function CartaoDeOpcao({
  tipo,
  nome,
  valor,
  titulo,
  ajuda,
  selo,
  desabilitado = false,
  marcado,
  className,
}: CartaoDeOpcaoProps) {
  return (
    <label
      className={cn(
        'relative block cursor-pointer rounded-padrao border border-border bg-surface px-3 py-[11px] transition-colors',
        'has-[input:checked]:border-action-primary has-[input:checked]:bg-surface-subtle has-[input:checked]:ring-1 has-[input:checked]:ring-action-primary',
        'has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus-ring',
        desabilitado && 'cursor-not-allowed',
        // fixo e marcado ("O que eu mandar") fica com cara de escolhido; desligado fica apagado
        desabilitado && !marcado && 'opacity-60',
        className,
      )}
    >
      <input
        type={tipo}
        name={nome}
        value={valor}
        defaultChecked={marcado}
        disabled={desabilitado}
        className="absolute size-px opacity-0"
      />
      <strong className={cn('block text-[13px] font-semibold text-text-primary', selo && 'pr-24')}>
        {titulo}
      </strong>
      <span className="block text-xs text-text-secondary">{ajuda}</span>
      {selo ? (
        <BadgeDeEstado tom={selo.tom} className="absolute right-2.5 top-2.5">
          {selo.texto}
        </BadgeDeEstado>
      ) : null}
    </label>
  )
}
