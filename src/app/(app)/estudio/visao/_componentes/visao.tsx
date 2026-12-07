'use client'

import Link from 'next/link'
import { useState } from 'react'
import { BadgeDeEstado, type TomDeEstado } from '@/lib/ui/badge-de-estado'
import { EstadoVazio } from '@/lib/ui/estado-vazio'
import { cn } from '@/lib/utils'
import { formatarIdade } from '@/modules/inicio/model'
import {
  DIAS_NO_AR_NA_TELA,
  type ContadoresDaVisao,
  type FeatureDaVisao,
  type FilhaDaVisao,
  type GrupoDaVisao,
  type SituacaoDaFilha,
} from '@/modules/estudio/visao'
import { Atualizar } from '../../[ideiaId]/plano/_componentes/atualizar'

type Filtro = 'travada' | 'espera_voce' | 'em_execucao' | 'no_ar_recente'

const SELO: Record<SituacaoDaFilha, { tom: TomDeEstado; texto: string; barra: string }> = {
  no_ar: { tom: 'sucesso', texto: 'No ar', barra: 'bg-sucesso' },
  travada: { tom: 'erro', texto: 'Travada', barra: 'bg-erro' },
  espera_voce: { tom: 'atencao', texto: 'Esperando você', barra: 'bg-atencao' },
  em_execucao: { tom: 'execucao', texto: 'Em execução', barra: 'bg-execucao' },
  nao_liberada: { tom: 'neutro', texto: 'Não liberada', barra: 'bg-tonal-neutro' },
  encerrada: { tom: 'neutro', texto: 'Encerrada', barra: 'bg-tonal-neutro' },
}

const GRUPOS: { grupo: GrupoDaVisao; titulo: string }[] = [
  { grupo: 'atencao', titulo: 'Pedem atenção' },
  { grupo: 'andamento', titulo: 'Em andamento' },
  { grupo: 'no_ar', titulo: 'No ar nos últimos 7 dias' },
]

const BOTOES: {
  filtro: Filtro
  rotulo: string
  campo: keyof ContadoresDaVisao
  cor: string
}[] = [
  { filtro: 'travada', rotulo: 'Travadas', campo: 'travadas', cor: 'text-erro' },
  { filtro: 'espera_voce', rotulo: 'Esperando você', campo: 'esperandoVoce', cor: 'text-atencao' },
  { filtro: 'em_execucao', rotulo: 'Em andamento', campo: 'emAndamento', cor: 'text-execucao' },
  { filtro: 'no_ar_recente', rotulo: 'No ar em 7 dias', campo: 'noArRecente', cor: 'text-sucesso' },
]

function passaNoFiltro(f: FeatureDaVisao, filtro: Filtro | null, agora: Date): boolean {
  if (filtro === null) return true
  return f.filhas.some((x) =>
    filtro === 'no_ar_recente'
      ? x.situacao === 'no_ar' &&
        x.desde !== null &&
        x.desde.getTime() >= agora.getTime() - DIAS_NO_AR_NA_TELA * 86_400_000
      : x.situacao === filtro,
  )
}

function descricaoDaBarra(filhas: readonly FilhaDaVisao[]): string {
  const conta = (s: SituacaoDaFilha) => filhas.filter((f) => f.situacao === s).length
  const partes: [number, string][] = [
    [conta('no_ar'), 'no ar'],
    [conta('em_execucao'), 'em execução'],
    [conta('espera_voce'), 'esperando você'],
    [conta('travada'), conta('travada') === 1 ? 'travada' : 'travadas'],
    [conta('nao_liberada'), conta('nao_liberada') === 1 ? 'não liberada' : 'não liberadas'],
    [conta('encerrada'), conta('encerrada') === 1 ? 'encerrada' : 'encerradas'],
  ]
  return partes
    .filter(([n]) => n > 0)
    .map(([n, t]) => `${n} ${t}`)
    .join(', ')
}

function LinhaDaFilha({ f, agora }: { f: FilhaDaVisao; agora: Date }) {
  const selo = SELO[f.situacao]
  const acao =
    f.situacao === 'travada' ? 'Abrir demanda' : f.situacao === 'espera_voce' ? 'Decidir' : null
  const para = f.situacao === 'travada' || f.situacao === 'espera_voce'
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 border-b border-border py-2.5 last:border-b-0">
      <span className="text-xs font-semibold text-text-tertiary">d{f.ordem}</span>
      <span className="min-w-0 break-words text-sm text-text-primary">{f.titulo}</span>
      <BadgeDeEstado tom={selo.tom}>{selo.texto}</BadgeDeEstado>
      {f.detalhe ? (
        <span
          className={cn(
            'col-start-2 col-end-4 text-xs',
            f.situacao === 'travada'
              ? 'text-erro'
              : f.situacao === 'espera_voce'
                ? 'text-atencao'
                : 'text-text-secondary',
          )}
        >
          {f.detalhe}
          {para && f.desde ? ` · ${formatarIdade(f.desde, agora)}` : ''}
        </span>
      ) : null}
      {acao ? (
        <Link
          href={f.href}
          className="col-start-2 col-end-4 mt-1 w-fit rounded-compacto border border-border-strong px-2.5 py-1 text-xs font-medium text-text-primary hover:border-action-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {acao}
        </Link>
      ) : null}
    </li>
  )
}

function CartaoDaFeature({
  feature: f,
  aberta,
  aoAlternar,
  agora,
}: {
  feature: FeatureDaVisao
  aberta: boolean
  aoAlternar: (aberta: boolean) => void
  agora: Date
}) {
  const motivo = f.motivo
  return (
    <details
      data-testid={`feature-${f.planoId}`}
      open={aberta}
      onToggle={(e) => aoAlternar(e.currentTarget.open)}
      className="rounded-padrao border border-border bg-surface open:border-border-strong"
    >
      <summary className="grid cursor-pointer list-none grid-cols-1 gap-x-3 gap-y-1.5 rounded-padrao px-4 py-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:grid-cols-[minmax(0,1fr)_auto] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span data-testid="nome-da-feature" className="block font-semibold text-text-primary">
            {f.titulo}
          </span>
          <span className="block text-xs text-text-tertiary">
            {f.projeto}
            {f.etapa ? (
              <>
                {' · '}
                <span data-testid="etapa-da-feature">Etapa {f.etapa}</span>
              </>
            ) : null}
            {' · '}plano aprovado em{' '}
            {f.aprovadaEm.toLocaleDateString('pt-BR', {
              day: '2-digit',
              month: '2-digit',
              timeZone: 'America/Sao_Paulo',
            })}
          </span>
        </span>
        <span className="text-xs tabular-nums text-text-secondary sm:text-right">
          {f.noAr} de {f.total} no ar
        </span>
        <span
          role="img"
          aria-label={descricaoDaBarra(f.filhas)}
          className="flex h-2 gap-[3px] sm:col-span-2"
        >
          {f.filhas.map((x) => (
            <i key={x.id} className={cn('block flex-1 rounded-[2px]', SELO[x.situacao].barra)} />
          ))}
        </span>
        {motivo ? (
          <span className="flex flex-wrap items-baseline gap-2 text-[13px] sm:col-span-2">
            <BadgeDeEstado tom={SELO[motivo.situacao].tom}>
              {SELO[motivo.situacao].texto}
            </BadgeDeEstado>
            <span className="text-text-primary">{motivo.texto}</span>
            {motivo.desde ? (
              <span className="text-xs text-text-tertiary">
                {formatarIdade(motivo.desde, agora)}
              </span>
            ) : null}
          </span>
        ) : null}
      </summary>
      <ul className="border-t border-border px-4 pb-2 pt-1">
        {f.filhas.map((x) => (
          <LinhaDaFilha key={x.id} f={x} agora={agora} />
        ))}
      </ul>
    </details>
  )
}

export function Visao({
  features,
  contadores,
  agora,
}: {
  features: { grupo: GrupoDaVisao; feature: FeatureDaVisao }[]
  contadores: ContadoresDaVisao
  agora: Date
}) {
  const [filtro, setFiltro] = useState<Filtro | null>(null)
  // aberto/fechado por plano: sobrevive à atualização a cada 15 s e à troca de filtro
  const [abertas, setAbertas] = useState<Record<string, boolean>>({})
  const alternar = (planoId: string, aberta: boolean) =>
    setAbertas((atual) => (atual[planoId] === aberta ? atual : { ...atual, [planoId]: aberta }))
  const mostradas = features.filter((x) => passaNoFiltro(x.feature, filtro, agora))
  return (
    <div className="mx-auto max-w-[880px]">
      <Atualizar cadaMs={15_000} />
      <h1 className="text-[21px] font-semibold text-text-primary sm:text-[26px]">
        Visão das features
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        Tudo o que o Estúdio mandou para a Fábrica, do que está no ar ao que está parado.
      </p>

      <div
        role="group"
        aria-label="Filtrar por situação"
        className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4"
      >
        {BOTOES.map((b) => (
          <button
            key={b.filtro}
            type="button"
            aria-pressed={filtro === b.filtro}
            onClick={() => setFiltro(filtro === b.filtro ? null : b.filtro)}
            className="flex flex-col gap-0.5 rounded-padrao border border-border bg-surface px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring aria-pressed:border-action-primary aria-pressed:ring-1 aria-pressed:ring-action-primary"
          >
            <b className={cn('text-2xl font-semibold tabular-nums', b.cor)}>
              {contadores[b.campo]}
            </b>
            <span className="text-xs text-text-secondary">{b.rotulo}</span>
          </button>
        ))}
      </div>

      {features.length === 0 ? (
        <EstadoVazio
          tipo="nenhum-registro"
          titulo="Nenhuma feature aprovada ainda."
          descricao="Quando um plano mestre for aprovado, ele aparece aqui."
          className="mt-5"
        />
      ) : mostradas.length === 0 ? (
        <EstadoVazio
          tipo="nenhum-registro"
          titulo="Nenhuma feature nesse filtro."
          descricao="Toque no contador de novo para ver todas."
          className="mt-5"
        />
      ) : (
        GRUPOS.map(({ grupo, titulo }) => {
          const doGrupo = mostradas.filter((x) => x.grupo === grupo)
          if (doGrupo.length === 0) return null
          return (
            <section key={grupo} aria-labelledby={`visao-${grupo}`} className="mt-6">
              <h2
                id={`visao-${grupo}`}
                className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-tertiary"
              >
                {titulo}
              </h2>
              <div className="grid gap-2">
                {doGrupo.map((x) => (
                  <CartaoDaFeature
                    key={x.feature.planoId}
                    feature={x.feature}
                    aberta={abertas[x.feature.planoId] ?? grupo === 'atencao'}
                    aoAlternar={(aberta) => alternar(x.feature.planoId, aberta)}
                    agora={agora}
                  />
                ))}
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}
