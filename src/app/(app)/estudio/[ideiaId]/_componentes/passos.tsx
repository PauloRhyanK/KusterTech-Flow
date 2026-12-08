import { cn } from '@/lib/utils'
import type { EstadoDoPasso } from '@/modules/estudio/resposta-ao-vivo'

export interface Passo {
  rotulo: string
  estado: EstadoDoPasso
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
const conta = (passos: readonly Passo[], prefixo: RegExp) =>
  passos.filter((p) => prefixo.test(p.rotulo)).length

/**
 * "leu 3 arquivos, desenhou 1 tela, propôs 1 decisão", contado pelo prefixo do rótulo. A tela publicada no
 * Canvas conta uma vez (o "Desenhou" do arquivo é a mesma tela); sem Canvas, conta o "Desenhou".
 */
export function resumoDosPassos(passos: readonly Passo[]): string {
  const lidos = conta(passos, /^(Leu|Lendo)\b/)
  const publicadas = conta(passos, /^Publicou no Canvas/)
  const telas = publicadas > 0 ? publicadas : conta(passos, /^Desenh(ou|ando)\b/)
  const decisoes = conta(passos, /^Propôs a decisão/)
  return [
    lidos > 0 ? `leu ${plural(lidos, 'arquivo', 'arquivos')}` : null,
    telas > 0 ? `desenhou ${plural(telas, 'tela', 'telas')}` : null,
    decisoes > 0 ? `propôs ${plural(decisoes, 'decisão', 'decisões')}` : null,
  ]
    .filter((p) => p !== null)
    .join(', ')
}

const MARCA: Record<EstadoDoPasso, { sinal: string; classe: string; leitura: string }> = {
  feito: { sinal: '✓', classe: 'text-sucesso', leitura: 'feito' },
  erro: { sinal: '✕', classe: 'text-erro', leitura: 'falhou' },
  em_curso: { sinal: '●', classe: 'text-context-active', leitura: 'em curso' },
}

/**
 * Os passos de uma resposta do parceiro, recolhíveis. `detalhe`: na mensagem gravada, a contagem; sem sinal, o
 * último passo; ao vivo, nada (a lista já está aberta).
 */
export function Passos({
  passos,
  aberto = false,
  detalhe = 'contagem',
}: {
  passos: readonly Passo[]
  aberto?: boolean
  detalhe?: 'contagem' | 'ultimo' | null
}) {
  const resumo = detalhe === 'contagem' ? resumoDosPassos(passos) : ''
  const ultimo = detalhe === 'ultimo' ? passos.at(-1)?.rotulo : undefined
  return (
    <details
      open={aberto}
      className="group mt-1.5 rounded-padrao border border-border bg-surface-subtle text-xs"
    >
      <summary className="cursor-pointer list-none px-3 py-1.5 text-text-secondary before:mr-1 before:content-['▸'] group-open:before:content-['▾'] [&::-webkit-details-marker]:hidden">
        Passos ({passos.length}){resumo ? ` · ${resumo}` : ''}
        {ultimo ? ` · último: ${ultimo}` : ''}
      </summary>
      <ol className="grid gap-1 px-3 pb-2.5 pl-4">
        {passos.map((p, i) => {
          const m = MARCA[p.estado]
          return (
            <li
              key={i}
              data-estado={p.estado}
              className={cn(
                'flex gap-1.5 break-words',
                p.estado === 'em_curso' ? 'text-text-primary' : 'text-text-secondary',
              )}
            >
              <span aria-hidden="true" className={cn('shrink-0', m.classe)}>
                {m.sinal}
              </span>
              <span className="sr-only">{m.leitura}: </span>
              <span className="min-w-0">{p.rotulo}</span>
            </li>
          )
        })}
      </ol>
    </details>
  )
}
