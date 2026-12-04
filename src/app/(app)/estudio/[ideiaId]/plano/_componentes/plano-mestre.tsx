'use client'

import Link from 'next/link'
import { useActionState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Clock, Play, Zap } from 'lucide-react'
import {
  consolidarDeNovoAction,
  type EstadoDoPlano,
} from '@/app/(app)/estudio/[ideiaId]/plano/actions'
import { cn } from '@/lib/utils'
import { BOTAO, BOTAO_PRIMARIO, ROTULO } from '../../_componentes/estilos-do-plano'
import type { DemandaNaTela, PlanoMestreNaTela } from '@/modules/estudio/plano-mestre-queries'

const BOTAO_PEQUENO = 'px-2.5 py-[5px] text-xs'
const ICONE = 'size-3.5 shrink-0'

/** A linha de aviso no topo da tela 6 (desenho 9 B): montando, inválido, desatualizado, uma demanda. */
function LinhaDeEstado({
  tom = 'neutro',
  icone,
  children,
  status = false,
}: {
  tom?: 'neutro' | 'erro' | 'aviso'
  icone: ReactNode
  children: ReactNode
  status?: boolean
}) {
  return (
    <div
      role={status ? 'status' : undefined}
      className={cn(
        'mb-3 flex flex-wrap items-center gap-2.5 rounded-padrao border px-3 py-2.5 text-[13px] text-text-primary',
        tom === 'neutro' && 'border-border bg-surface [&>svg]:text-text-secondary',
        tom === 'erro' && 'border-erro/35 bg-erro/5 [&>svg]:text-erro',
        tom === 'aviso' && 'border-atencao/40 bg-atencao/10 [&>svg]:text-atencao',
      )}
    >
      {icone}
      {children}
    </div>
  )
}

function Selo({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-[5px] self-start rounded-full bg-atencao/10 px-2 py-0.5 text-[11px] font-[650] tracking-[.02em] text-atencao before:size-1.5 before:rounded-full before:bg-current before:content-['']">
      {children}
    </span>
  )
}

function ConsolidarDeNovo({ tela }: { tela: PlanoMestreNaTela }) {
  const [estado, acao, enviando] = useActionState<EstadoDoPlano, FormData>(
    consolidarDeNovoAction,
    {},
  )
  const r = tela.refazer
  return (
    <form action={acao} className="ml-auto flex flex-wrap items-center gap-2">
      <input type="hidden" name="ideiaId" value={tela.ideia.id} />
      <input type="hidden" name="projetoId" value={r.projetoId} />
      <input type="hidden" name="repositorioId" value={r.repositorioId ?? ''} />
      <input type="hidden" name="titulo" value={r.titulo} />
      <input type="hidden" name="temTela" value={r.temTela ? 'sim' : 'nao'} />
      {r.telas.map((t) => (
        <input key={t} type="hidden" name="telas" value={t} />
      ))}
      {estado.erro ? (
        <span role="alert" className="text-xs text-erro">
          {estado.erro}
        </span>
      ) : null}
      <button
        type="submit"
        disabled={enviando}
        aria-busy={enviando}
        className={cn(BOTAO, BOTAO_PEQUENO)}
      >
        Consolidar de novo
      </button>
    </form>
  )
}

function Liberacao({ d }: { d: DemandaNaTela }) {
  const a = d.andamento
  if (a === null) {
    return (
      <span className="flex items-center gap-1.5 text-xs text-text-secondary">
        {d.comeca ? (
          <Play aria-hidden="true" className={cn(ICONE, 'text-context-active')} />
        ) : (
          <Clock aria-hidden="true" className={cn(ICONE, 'text-context-active')} />
        )}
        {d.liberacao}
      </span>
    )
  }
  if (a.tipo === 'espera_pendencia' || a.tipo === 'espera_voce') return <Selo>{a.rotulo}</Selo>
  const Icone = a.tipo === 'no_ar' ? CircleCheck : a.tipo === 'na_fabrica' ? Play : Clock
  return (
    <span
      className={cn(
        'flex items-center gap-1.5 text-xs',
        a.tipo === 'no_ar' ? 'font-semibold text-sucesso' : 'text-text-secondary',
      )}
    >
      <Icone
        aria-hidden="true"
        className={cn(ICONE, a.tipo === 'no_ar' ? 'text-sucesso' : 'text-context-active')}
      />
      {a.rotulo}
    </span>
  )
}

function Cartao({ d, meio }: { d: DemandaNaTela; meio: boolean }) {
  const espera = d.andamento === null && d.espera !== null
  return (
    <article
      aria-labelledby={`demanda-${d.numero}`}
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-padrao border border-border bg-surface p-3.5',
        espera && 'border-dashed',
        meio && 'md:col-start-2',
      )}
    >
      <span className="font-mono text-[11px] text-text-tertiary">DEMANDA {d.numero}</span>
      <h3 id={`demanda-${d.numero}`} className="text-sm font-semibold text-text-primary">
        {d.andamento ? (
          <Link
            href={d.andamento.href}
            className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {d.titulo}
          </Link>
        ) : (
          d.titulo
        )}
      </h3>
      {espera ? <Selo>{d.espera}</Selo> : null}
      <Liberacao d={d} />
      {d.andamento?.acompanhar ? (
        <Link
          href={d.andamento.acompanhar}
          className="self-start text-xs font-semibold text-text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          Acompanhar no Estúdio
          <span className="sr-only">: {d.titulo}</span>
        </Link>
      ) : null}
      {espera ? null : (
        <>
          <span className="inline-flex items-center self-start rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs text-text-secondary">
            {d.chip}
          </span>
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-text-link">
              {d.criterios.length} {d.criterios.length === 1 ? 'critério' : 'critérios'} de aceite
            </summary>
            <ul className="mt-1.5 list-disc pl-[18px] text-xs text-text-secondary">
              {d.criterios.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </details>
        </>
      )}
    </article>
  )
}

function Traco({ numero }: { numero: number }) {
  return (
    <div className="col-span-full flex items-center gap-2 text-xs text-text-secondary">
      <span
        aria-hidden="true"
        className="h-0.5 flex-1 bg-gradient-to-r from-context-active to-transparent"
      />
      a demanda {numero} espera uma decisão sua
      <span
        aria-hidden="true"
        className="h-0.5 flex-1 bg-gradient-to-l from-context-active to-transparent"
      />
    </div>
  )
}

/**
 * Tela 6 do protótipo: o plano mestre que o parceiro montou (cartões em ordem, liberação, chips e critérios) e o
 * que vai para a Fábrica; os quatro estados do desenho 9 B numa linha no topo; depois de aprovado, cada cartão
 * mostra o andamento vivo da filha e leva a ela (Task 24).
 */
export function PlanoMestre({ tela }: { tela: PlanoMestreNaTela }) {
  const id = tela.ideia.id
  const aprovado = tela.aprovado !== null
  const pedirCritico =
    !aprovado &&
    !tela.desatualizado &&
    tela.estado !== 'uma_demanda' &&
    tela.esperando === null &&
    tela.problemas.length === 0 &&
    tela.esperaVoce.length === 0 &&
    tela.demandas.length > 0
  const n = tela.problemas.length

  return (
    <div className="mx-auto max-w-[1100px] pb-16 md:pb-0">
      <div className="mb-[18px] flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
        <div className="min-w-0">
          <p className={ROTULO}>{tela.rotulo}</p>
          <h1 className="text-[21px] font-semibold text-text-primary sm:text-[26px]">
            {tela.titulo}
          </h1>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto [&>a]:flex-1 sm:[&>a]:flex-none">
          <Link href={`/estudio/${id}`} className={BOTAO}>
            Voltar à conversa
          </Link>
          {pedirCritico ? (
            <Link href={`/estudio/${id}/critica`} className={cn(BOTAO, BOTAO_PRIMARIO)}>
              Pedir revisão do crítico
            </Link>
          ) : null}
        </div>
      </div>

      {tela.esperando ? (
        <LinhaDeEstado status icone={<Clock aria-hidden="true" className={ICONE} />}>
          {tela.esperando}
        </LinhaDeEstado>
      ) : null}
      {n > 0 ? (
        <LinhaDeEstado tom="erro" icone={<CircleAlert aria-hidden="true" className={ICONE} />}>
          <span>
            O plano voltou com {n} {n === 1 ? 'problema' : 'problemas'}. O parceiro está refazendo.
          </span>
          <details className="ml-auto">
            <summary className="cursor-pointer text-xs text-text-link">Ver problemas</summary>
            <ul className="mt-1.5 list-disc pl-[18px] text-xs text-text-secondary">
              {tela.problemas.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          </details>
        </LinhaDeEstado>
      ) : null}
      {tela.esperaVoce.map((p, i) => (
        <LinhaDeEstado
          key={i}
          tom="aviso"
          icone={<CircleAlert aria-hidden="true" className={ICONE} />}
        >
          <span>Espera você: {p}</span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Link href={`/estudio/${id}`} className={cn(BOTAO, BOTAO_PEQUENO)}>
              Responder no painel
            </Link>
            {i === 0 ? <ConsolidarDeNovo tela={tela} /> : null}
          </span>
        </LinhaDeEstado>
      ))}
      {tela.desatualizado ? (
        <LinhaDeEstado tom="aviso" icone={<CircleAlert aria-hidden="true" className={ICONE} />}>
          O painel mudou depois desta versão.
          <ConsolidarDeNovo tela={tela} />
        </LinhaDeEstado>
      ) : null}
      {tela.umaDemanda ? (
        <LinhaDeEstado icone={<Zap aria-hidden="true" className={ICONE} />}>
          É pequeno: vai como uma demanda só.
          {tela.umaDemanda.demandaId ? (
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <Link
                href={`/estudio/demandas/${tela.umaDemanda.demandaId}`}
                className={cn(BOTAO, BOTAO_PEQUENO)}
              >
                Acompanhar
              </Link>
              <Link
                href={`/demandas/${tela.umaDemanda.demandaId}`}
                className={cn(BOTAO, BOTAO_PEQUENO)}
              >
                Abrir a demanda
              </Link>
            </span>
          ) : null}
        </LinhaDeEstado>
      ) : null}
      {tela.aprovado?.pendencias.map((p) => (
        <LinhaDeEstado
          key={p.id}
          tom="aviso"
          icone={<CircleAlert aria-hidden="true" className={ICONE} />}
        >
          <span>
            <strong className="font-semibold">{p.texto}</strong> · {p.rotulo}
          </span>
          <Link href={`/estudio/${id}`} className={cn(BOTAO, BOTAO_PEQUENO, 'ml-auto')}>
            Responder no painel
          </Link>
        </LinhaDeEstado>
      ))}

      {tela.resumo ? (
        <p className="max-w-[640px] text-sm text-text-secondary">{tela.resumo}</p>
      ) : null}

      {tela.demandas.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-3">
          {tela.demandas.map((d, i) => {
            const traco = !aprovado && d.espera !== null
            return (
              <FragmentoDaDemanda key={d.chave} traco={traco} numero={d.numero}>
                <Cartao d={d} meio={traco && i === tela.demandas.length - 1} />
              </FragmentoDaDemanda>
            )
          })}
        </div>
      ) : null}

      {tela.leva ? (
        <section aria-labelledby="plano-leva">
          <h2 id="plano-leva" className="mt-[26px] text-base font-semibold text-text-primary">
            O que vai para a Fábrica
          </h2>
          <div className="mt-2.5 grid grid-cols-2 gap-2 md:grid-cols-4">
            {(
              [
                [tela.leva.decisoes, 'decisões aprovadas'],
                [tela.leva.desenhos, 'desenhos aprovados'],
                [tela.leva.criterios, 'critérios de aceite'],
                [tela.leva.materiais, 'materiais de referência'],
              ] as const
            ).map(([numero, texto]) => (
              <div
                key={texto}
                className="rounded-padrao border border-border bg-surface px-3 py-2.5"
              >
                <b className="block text-xl font-[650] tabular-nums text-text-primary">{numero}</b>
                <span className="text-xs text-text-secondary">{texto}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="mt-3.5 flex items-center gap-2.5 rounded-padrao border border-dashed border-border-strong px-3.5 py-2.5 text-[13px] text-text-secondary">
        <Zap aria-hidden="true" className={ICONE} />
        Pedido pequeno continua simples: sai uma demanda só, sem plano mestre.
      </div>
    </div>
  )
}

function FragmentoDaDemanda({
  traco,
  numero,
  children,
}: {
  traco: boolean
  numero: number
  children: ReactNode
}) {
  return (
    <>
      {traco ? <Traco numero={numero} /> : null}
      {children}
    </>
  )
}
