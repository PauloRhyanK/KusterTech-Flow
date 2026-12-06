'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ItemDaPilha } from '@/modules/decidir/model'
import { iconeDoTipo } from '@/modules/demandas/apresentacao'
import { IconeDoTipo } from '../../demandas/_componentes/icone-do-tipo'

/** "3 de 7 · faltam 5": quantos ainda esperam, contando o atual. */
export function textoDaPosicao(posicao: number, total: number): string {
  return `${posicao} de ${total} · faltam ${total - posicao + 1}`
}

/** A demanda mostra o próprio tipo; a issue da Fábrica (fim de fase, decisão) leva o "F" da Fábrica. */
export function iconeDoItem(item: ItemDaPilha): {
  icone: ReturnType<typeof iconeDoTipo>
  nome?: string
} {
  if (item.ref.tipo === 'issue') return { icone: { letra: 'F', tom: 'execucao' }, nome: 'Fábrica' }
  if (item.ref.tipo === 'publicacao') {
    return { icone: { letra: 'P', tom: item.ref.tom }, nome: 'Publicação' }
  }
  if (item.ref.tipo === 'planejamento') {
    return { icone: { letra: '?', tom: 'informacao' }, nome: 'Planejamento' }
  }
  if (item.ref.tipo === 'etapa') {
    return { icone: { letra: '!', tom: 'atencao' }, nome: 'Etapa do Estúdio' }
  }
  if (item.ref.tipo === 'reuniao')
    return { icone: { letra: 'R', tom: 'informacao' }, nome: 'Reunião' }
  if (item.ref.tipo === 'conflito') {
    return { icone: { letra: '!', tom: 'atencao' }, nome: 'Duas reuniões discordam' }
  }
  return { icone: iconeDoTipo(item.ref.tipoDeDemanda) }
}

export function Guardados({
  guardados,
  onTrazerDeVolta,
  pendente = false,
}: {
  guardados: readonly ItemDaPilha[]
  onTrazerDeVolta: (chave: string) => void
  pendente?: boolean
}) {
  const [aberto, setAberto] = useState(false)
  if (guardados.length === 0) return null
  return (
    <div className="mt-4 space-y-2">
      <button
        type="button"
        aria-expanded={aberto}
        onClick={() => setAberto((a) => !a)}
        className="text-[12.5px] font-[600] text-text-secondary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        {`Guardados (${guardados.length})`}
      </button>
      {aberto && (
        <ul className="space-y-1.5">
          {guardados.map((g) => (
            <li
              key={g.chave}
              className="flex items-center gap-2 rounded-padrao border border-border bg-surface px-3 py-2 text-[12.5px] text-text-secondary"
            >
              <span className="min-w-0 flex-1 break-words">{g.titulo}</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={pendente}
                onClick={() => onTrazerDeVolta(g.chave)}
              >
                Trazer de volta
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A coluna da pilha (só a partir de 768 px; no celular vira a `FaixaDoCelular`). */
export function Pilha({
  itens,
  atual,
  guardados,
  onEscolher,
  onTrazerDeVolta,
  pendente = false,
  resolvidasSemVoce = 0,
  resolvidosSozinhosHoje = 0,
}: {
  itens: readonly ItemDaPilha[]
  atual: number
  guardados: readonly ItemDaPilha[]
  onEscolher: (indice: number) => void
  onTrazerDeVolta: (chave: string) => void
  pendente?: boolean
  /** Perguntas técnicas que a Fábrica resolveu sozinha nos últimos 7 dias. */
  resolvidasSemVoce?: number
  /** Falhas da máquina hoje que a Fábrica resolveu tentando de novo (D9). */
  resolvidosSozinhosHoje?: number
}) {
  const total = itens.length
  const texto = textoDaPosicao(atual + 1, total)
  const percentual = total === 0 ? 0 : Math.round((atual / total) * 100)
  return (
    <nav aria-label="Pilha do Decidir" className="hidden w-[220px] shrink-0 md:block">
      <div
        role="progressbar"
        aria-label={texto}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={atual}
        className="mb-3.5 mt-1 h-1.5 overflow-hidden rounded-full bg-border"
      >
        <div className="h-full bg-marca-flow" style={{ width: `${percentual}%` }} />
      </div>
      <ol className="space-y-1.5">
        {itens.map((item, i) => (
          <li key={item.chave}>
            <button
              type="button"
              aria-current={i === atual ? 'true' : undefined}
              onClick={() => onEscolher(i)}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-padrao border bg-surface px-3 py-2.5 text-left text-[13px] font-[600] leading-snug text-text-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                i === atual ? 'border-2 border-text-primary' : 'border-border',
                i < atual && 'opacity-55',
              )}
            >
              <IconeDoTipo {...iconeDoItem(item)} />
              <span className="line-clamp-2 min-w-0 break-words">{item.titulo}</span>
            </button>
          </li>
        ))}
      </ol>
      <Guardados guardados={guardados} onTrazerDeVolta={onTrazerDeVolta} pendente={pendente} />
      {resolvidosSozinhosHoje > 0 && (
        <p
          title="Disco, Docker, rede ou demora: a Fábrica esperou e tentou de novo sem chamar você."
          className="mt-3.5 flex items-center gap-2 border-t border-border pt-3 text-[12.5px] leading-snug text-text-secondary"
        >
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-sucesso" />
          {resolvidosSozinhosHoje === 1
            ? '1 falha da máquina resolvida sozinha hoje'
            : `${resolvidosSozinhosHoje} falhas da máquina resolvidas sozinhas hoje`}
        </p>
      )}
      {resolvidasSemVoce > 0 && (
        <p className="mt-3.5 border-t border-border pt-3 text-[12.5px] leading-snug text-text-secondary">
          {`A Fábrica resolveu ${resolvidasSemVoce} sem você nesta semana. `}
          <Link
            href="/fabrica/avisos"
            className="font-[600] text-text-link underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            Ver o que foi decidido →
          </Link>
        </p>
      )}
    </nav>
  )
}

/** No celular: "‹ 3 de 7 ›" e o título do item, no topo. */
export function FaixaDoCelular({
  posicao,
  total,
  titulo,
  onAnterior,
  onProximo,
}: {
  posicao: number
  total: number
  titulo: string
  onAnterior: () => void
  onProximo: () => void
}) {
  const seta =
    'grid size-9 shrink-0 place-items-center rounded-compacto border border-border bg-surface text-lg text-text-primary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
  return (
    <div className="flex items-center gap-2 rounded-padrao border border-border bg-surface px-2 py-2 md:hidden">
      <button
        type="button"
        aria-label="Item anterior"
        disabled={posicao <= 1}
        onClick={onAnterior}
        className={seta}
      >
        ‹
      </button>
      <span className="shrink-0 text-[13px] font-[650] text-text-primary">{`${posicao} de ${total}`}</span>
      <button
        type="button"
        aria-label="Próximo item"
        disabled={posicao >= total}
        onClick={onProximo}
        className={seta}
      >
        ›
      </button>
      <span className="min-w-0 flex-1 truncate text-[13px] text-text-secondary">{titulo}</span>
    </div>
  )
}
