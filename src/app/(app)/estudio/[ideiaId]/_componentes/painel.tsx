'use client'

import { useActionState, useState } from 'react'
import {
  decidirAction,
  resolverAction,
  type EstadoDaConversa,
} from '@/app/(app)/estudio/[ideiaId]/actions'
import { CitacaoDaFonte } from '@/lib/ui/anexar-reuniao'
import { BadgeDeEstado } from '@/lib/ui/badge-de-estado'
import { cn } from '@/lib/utils'
import type { DesenhosDaConversa } from '@/modules/estudio/canvas-queries'
import { GastoDaIdeia } from './gasto-da-ideia'
import type { RegistroNoPainel, TelaDaConversa } from '@/modules/estudio/queries'
import { Desenhos } from './desenhos'
import { irParaMensagem } from './ir-para-mensagem'

type Aba = 'decisoes' | 'pendencias' | 'materiais' | 'desenhos'

const BOTAO =
  'inline-flex items-center rounded-compacto border border-border-strong bg-surface px-2.5 py-1 text-xs font-semibold text-text-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'
const BOTAO_FANTASMA =
  'inline-flex items-center rounded-compacto px-2.5 py-1 text-xs text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'

const MAX_DO_RESUMO = 110

/**
 * A primeira frase do registro, para bater o olho; o texto inteiro fica em "Ver tudo". Frase acima do limite é
 * cortada na última palavra que cabe.
 */
export function resumoDoRegistro(texto: string): string {
  const limpo = texto.replace(/\s+/g, ' ').trim()
  if (limpo.length <= MAX_DO_RESUMO) return limpo
  const fim = limpo.search(/[.!?](\s|$)/)
  const frase = fim < 0 ? limpo : limpo.slice(0, fim + 1)
  if (frase.length <= MAX_DO_RESUMO) return frase
  const corte = frase.slice(0, MAX_DO_RESUMO)
  return `${corte.slice(0, Math.max(corte.lastIndexOf(' '), 1)).trimEnd()}…`
}

function Linha({
  texto,
  selo,
  detalhe,
  fonte = null,
  mensagemId = null,
  aoIrParaConversa,
  children,
}: {
  texto: string
  selo: { texto: string; tom: RegistroNoPainel['selo']['tom'] }
  detalhe: string | null
  /** A reunião citada (E16): "reunião 12/11 · min 14", tocar abre o trecho. */
  fonte?: RegistroNoPainel['fonte']
  /** A mensagem de onde o registro veio: "ver na conversa" rola até ela. */
  mensagemId?: string | null
  /** No celular o painel é uma folha por cima da conversa: quem a abriu fecha antes de rolar até a mensagem. */
  aoIrParaConversa?: (mensagemId: string) => void
  children?: React.ReactNode
}) {
  const resumo = resumoDoRegistro(texto)
  const temMais = resumo !== texto.replace(/\s+/g, ' ').trim()
  return (
    <li className="border-b border-border py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-[13px] font-medium text-text-primary">{resumo}</p>
        <BadgeDeEstado tom={selo.tom} className="shrink-0">
          {selo.texto}
        </BadgeDeEstado>
      </div>
      {temMais ? (
        <details className="mt-1 text-[13px] text-text-secondary">
          <summary className="cursor-pointer text-xs text-text-tertiary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
            Ver tudo
          </summary>
          <p className="mt-1 whitespace-pre-line">{texto}</p>
        </details>
      ) : null}
      {detalhe || fonte || mensagemId ? (
        <div className="mt-1 text-xs text-text-tertiary">
          {detalhe ? <span className="text-text-tertiary">{detalhe}</span> : null}
          {detalhe && fonte ? ' · ' : null}
          {fonte ? <CitacaoDaFonte rotulo={fonte.rotulo} trecho={fonte.trecho} /> : null}
          {mensagemId ? (
            <>
              {detalhe || fonte ? ' · ' : null}
              <a
                href={`#mensagem-${mensagemId}`}
                onClick={(e) => {
                  e.preventDefault()
                  ;(aoIrParaConversa ?? irParaMensagem)(mensagemId)
                }}
                className="underline-offset-2 hover:text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                ver na conversa
              </a>
            </>
          ) : null}
        </div>
      ) : null}
      {children}
    </li>
  )
}

function Decidir({ ideiaId, registro }: { ideiaId: string; registro: RegistroNoPainel }) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(decidirAction, {})
  return (
    <form action={acao} className="mt-2 flex flex-wrap items-center gap-2">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <input type="hidden" name="registroId" value={registro.id} />
      <button type="submit" name="decisao" value="aprovar" disabled={enviando} className={BOTAO}>
        Aprovar
      </button>
      <button
        type="submit"
        name="decisao"
        value="recusar"
        disabled={enviando}
        className={BOTAO_FANTASMA}
      >
        Recusar
      </button>
      {estado.erro ? (
        <p role="alert" className="w-full text-xs text-erro">
          {estado.erro}
        </p>
      ) : null}
    </form>
  )
}

function Resolver({ ideiaId, registro }: { ideiaId: string; registro: RegistroNoPainel }) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(resolverAction, {})
  return (
    <form action={acao} className="mt-2 flex flex-wrap items-center gap-2">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <input type="hidden" name="registroId" value={registro.id} />
      <button type="submit" disabled={enviando} className={BOTAO_FANTASMA}>
        Marcar como resolvida
      </button>
      {estado.erro ? (
        <p role="alert" className="w-full text-xs text-erro">
          {estado.erro}
        </p>
      ) : null}
    </form>
  )
}

function Vazio({ children }: { children: string }) {
  return <p className="py-4 text-[13px] text-text-secondary">{children}</p>
}

/** Uma linha no topo da aba dizendo para que ela serve. */
function Ajuda({ children }: { children: string }) {
  return <p className="pt-3 text-xs text-text-tertiary">{children}</p>
}

/** Decisões, pendências e materiais da ideia; Desenhos quando a ideia tem Canvas. */
export function Painel({
  ideiaId,
  painel,
  desenhos = null,
  aoIrParaConversa,
}: {
  ideiaId: string
  painel: TelaDaConversa['painel']
  desenhos?: DesenhosDaConversa | null
  /** Ver `Linha`: a folha do celular fecha antes de rolar até a mensagem. */
  aoIrParaConversa?: (mensagemId: string) => void
}) {
  const [aba, setAba] = useState<Aba>('decisoes')
  const abas: { id: Aba; rotulo: string; n: number }[] = [
    { id: 'decisoes', rotulo: 'Decisões', n: painel.decisoes.length },
    { id: 'pendencias', rotulo: 'Pendências', n: painel.pendencias.length },
    { id: 'materiais', rotulo: 'Materiais', n: painel.materiais.length },
    ...(desenhos ? [{ id: 'desenhos' as const, rotulo: 'Desenhos', n: desenhos.telas }] : []),
  ]
  return (
    <div>
      <GastoDaIdeia gasto={painel.custo} />
      <div
        role="tablist"
        aria-label="Painel do planejamento"
        className="flex overflow-x-auto border-b border-border"
      >
        {abas.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            id={`painel-aba-${a.id}`}
            aria-selected={aba === a.id}
            aria-controls={`painel-${a.id}`}
            onClick={() => setAba(a.id)}
            className={cn(
              'inline-flex flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-2 py-2.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring',
              aba === a.id
                ? 'border-action-primary font-semibold text-text-primary'
                : 'border-transparent text-text-secondary hover:text-text-primary',
            )}
          >
            {a.rotulo}
            <b className="text-xs font-semibold text-text-tertiary">{a.n}</b>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`painel-${aba}`} aria-labelledby={`painel-aba-${aba}`}>
        {aba === 'decisoes' ? (
          painel.decisoes.length === 0 ? (
            <Vazio>Nada decidido ainda.</Vazio>
          ) : (
            <>
              {painel.decisoes.some((r) => r.decidir) ? (
                <Ajuda>
                  O parceiro propõe; você decide. Aprovar faz valer no plano. Recusar descarta.
                </Ajuda>
              ) : null}
              <ul>
                {painel.decisoes.map((r) => (
                  <Linha
                    key={r.id}
                    texto={r.texto}
                    selo={r.selo}
                    detalhe={r.detalhe}
                    fonte={r.fonte ?? null}
                    mensagemId={r.mensagemId ?? null}
                    aoIrParaConversa={aoIrParaConversa}
                  >
                    {r.decidir ? <Decidir ideiaId={ideiaId} registro={r} /> : null}
                  </Linha>
                ))}
              </ul>
            </>
          )
        ) : null}
        {aba === 'pendencias' ? (
          painel.pendencias.length === 0 ? (
            <Vazio>Nada esperando você.</Vazio>
          ) : (
            <>
              <Ajuda>O que o parceiro ainda precisa saber de você ou fazer.</Ajuda>
              <ul>
                {painel.pendencias.map((r) => (
                  <Linha
                    key={r.id}
                    texto={r.texto}
                    selo={r.selo}
                    detalhe={r.detalhe}
                    mensagemId={r.mensagemId ?? null}
                    aoIrParaConversa={aoIrParaConversa}
                  >
                    {r.resolver ? <Resolver ideiaId={ideiaId} registro={r} /> : null}
                  </Linha>
                ))}
              </ul>
            </>
          )
        ) : null}
        {aba === 'materiais' ? (
          painel.materiais.length === 0 ? (
            <Vazio>Nenhum material ainda.</Vazio>
          ) : (
            <ul>
              {painel.materiais.map((m) => (
                <Linha
                  key={m.id}
                  texto={m.titulo}
                  selo={{ texto: m.selo, tom: 'neutro' }}
                  detalhe={null}
                />
              ))}
            </ul>
          )
        ) : null}
        {aba === 'desenhos' && desenhos ? <Desenhos ideiaId={ideiaId} desenhos={desenhos} /> : null}
      </div>
    </div>
  )
}
