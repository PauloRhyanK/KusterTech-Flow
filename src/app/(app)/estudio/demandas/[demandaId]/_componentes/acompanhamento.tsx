'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { BadgeDeEstado, type TomDeEstado } from '@/lib/ui/badge-de-estado'
import { CabecalhoDePagina } from '@/lib/ui/cabecalho-de-pagina'
import type { Acompanhamento as Dados } from '@/modules/estudio/acompanhamento-queries'
import {
  aprovarNoAcompanhamentoAction,
  responderNoAcompanhamentoAction,
  type EstadoDoAcompanhamento,
} from '../actions'

const BOTAO =
  'inline-flex items-center justify-center rounded-compacto border border-border-strong bg-surface px-3.5 py-2 text-[13px] font-semibold text-text-primary transition-colors hover:border-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'
const BOTAO_PRIMARIO =
  'border-action-primary bg-action-primary text-action-foreground hover:border-action-hover hover:bg-action-hover'
const LINK =
  'font-medium text-text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
const CARTAO = 'rounded-padrao border border-border bg-surface p-4'
const TITULO = 'text-[11px] font-[650] uppercase tracking-[.08em] text-text-tertiary'

const ROTULO_DA_SITUACAO = {
  pronta: 'Pronta',
  em_andamento: 'Em andamento',
  nao_comecou: 'Não começou',
  travada: 'Travada',
} as const
const TOM_DA_SITUACAO: Record<keyof typeof ROTULO_DA_SITUACAO, TomDeEstado> = {
  pronta: 'sucesso',
  em_andamento: 'execucao',
  nao_comecou: 'neutro',
  travada: 'erro',
}
const ROTULO_DA_ETAPA: Record<string, string> = {
  pendente: 'Aguardando a vez',
  executando: 'Em execução',
  aguardando_gates: 'Conferindo o PR',
  aguardando_dono: 'Espera você',
  mergeada: 'Entregue',
  concluida: 'Concluída',
  bloqueada: 'Travada',
  cancelada: 'Cancelada',
}
const SITUACAO_DO_GATE = {
  ok: { rotulo: 'Passou', tom: 'sucesso' },
  falhou: { rotulo: 'Falhou', tom: 'erro' },
  sem_resultado: { rotulo: 'Sem resultado', tom: 'neutro' },
} as const

const DATA = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

function Mensagem({ estado }: { estado: EstadoDoAcompanhamento }) {
  if (estado.erro)
    return (
      <p role="alert" className="mt-2 text-sm text-erro">
        {estado.erro}
      </p>
    )
  if (estado.sucesso)
    return (
      <p role="status" className="mt-2 text-sm text-sucesso">
        {estado.sucesso}
      </p>
    )
  return null
}

function Pergunta({
  demandaId,
  pergunta,
  podeAgir,
}: {
  demandaId: string
  pergunta: NonNullable<Dados['planejamento']['tela']['pergunta']>
  podeAgir: boolean
}) {
  const [estado, responder, enviando] = useActionState(responderNoAcompanhamentoAction, {})
  return (
    <form action={responder} className="space-y-2.5" aria-label="Responder a pergunta">
      <input type="hidden" name="demandaId" value={demandaId} />
      <p className="text-sm font-semibold text-text-primary">{pergunta.texto}</p>
      {pergunta.pergunta.contexto ? (
        <p className="text-sm text-text-secondary">{pergunta.pergunta.contexto}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {pergunta.pergunta.opcoes.map((o) => (
          <button
            key={o.rotulo}
            type="submit"
            name="opcao"
            value={o.rotulo}
            disabled={enviando || !podeAgir}
            className={BOTAO}
            title={o.consequencia || undefined}
          >
            {o.rotulo}
            {o.recomendada ? ' (recomendada)' : ''}
          </button>
        ))}
      </div>
      <label className="grid gap-1 text-xs text-text-secondary">
        Ou responda com as suas palavras
        <textarea
          name="texto"
          rows={3}
          maxLength={4000}
          disabled={enviando || !podeAgir}
          className="rounded-compacto border border-border-strong bg-surface p-2 text-sm text-text-primary"
        />
      </label>
      <button type="submit" disabled={enviando || !podeAgir} className={BOTAO}>
        Enviar resposta
      </button>
      <Mensagem estado={estado} />
    </form>
  )
}

function Aprovar({
  demandaId,
  aprovar,
  podeAgir,
}: {
  demandaId: string
  aprovar: NonNullable<Dados['planejamento']['tela']['aprovar']>
  podeAgir: boolean
}) {
  const [estado, acao, enviando] = useActionState(aprovarNoAcompanhamentoAction, {})
  return (
    <form action={acao} className="space-y-2" aria-label="Aprovar a versão do plano">
      <input type="hidden" name="demandaId" value={demandaId} />
      <input type="hidden" name="revisaoId" value={aprovar.revisaoId} />
      <input type="hidden" name="hash" value={aprovar.hash} />
      <button
        type="submit"
        disabled={enviando || !podeAgir}
        className={`${BOTAO} ${BOTAO_PRIMARIO}`}
      >
        Aprovar a versão {aprovar.numero}
      </button>
      <Mensagem estado={estado} />
    </form>
  )
}

export function Acompanhamento({
  dados,
  demandaId,
  podeAgir,
}: {
  dados: Dados
  demandaId: string
  podeAgir: boolean
}) {
  const { planejamento, andamento, etapaAtual, verificacao, evidencias, espera, entregue } = dados
  const { demanda, tela } = planejamento
  const comPergunta = !tela.pensando && !tela.encerrada && tela.pergunta !== null
  const comAprovar = !tela.pensando && !tela.encerrada && tela.aprovar !== null
  return (
    <div className="space-y-5">
      <CabecalhoDePagina
        trilhas={[
          { rotulo: 'Estúdio', href: '/estudio' },
          { rotulo: demanda.projeto },
          { rotulo: 'Acompanhamento' },
        ]}
        titulo={demanda.titulo}
        contexto={demanda.projeto}
        situacao={
          <BadgeDeEstado tom={demanda.encerrada ? 'neutro' : 'execucao'}>
            {demanda.encerrada ? 'Encerrada' : 'Em andamento'}
          </BadgeDeEstado>
        }
        acoes={
          <>
            <Link href={`/demandas/${demandaId}`} className={BOTAO}>
              Página da demanda
            </Link>
            <Link href={`/fabrica/planejar/${demandaId}`} className={BOTAO}>
              Planejar comigo
            </Link>
          </>
        }
      />

      <section className={CARTAO} aria-labelledby="espera-titulo">
        <h2 id="espera-titulo" className={TITULO}>
          O que espera de mim
        </h2>
        <p className="mt-1 text-sm text-text-primary">{espera.frase}</p>
        {espera.itens.length > 0 ? (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-text-secondary">
            {espera.itens.map((i) => (
              <li key={i.texto}>
                {i.href ? (
                  <Link href={i.href} className={LINK}>
                    {i.texto}
                  </Link>
                ) : (
                  i.texto
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {comPergunta && tela.pergunta ? (
          <div className="mt-4 border-t border-border pt-4">
            <Pergunta demandaId={demandaId} pergunta={tela.pergunta} podeAgir={podeAgir} />
          </div>
        ) : null}
        {comAprovar && tela.aprovar ? (
          <div className="mt-4 border-t border-border pt-4">
            <Aprovar demandaId={demandaId} aprovar={tela.aprovar} podeAgir={podeAgir} />
          </div>
        ) : null}
      </section>

      <section className={CARTAO} aria-labelledby="etapa-titulo">
        <h2 id="etapa-titulo" className={TITULO}>
          Etapa atual
        </h2>
        {etapaAtual ? (
          <p className="mt-1 text-sm text-text-primary">
            <strong className="font-semibold">{etapaAtual.chave}</strong> ·{' '}
            {ROTULO_DA_ETAPA[etapaAtual.estado] ?? etapaAtual.estado}
            {etapaAtual.prUrl ? (
              <>
                {' · '}
                <a
                  href={etapaAtual.prUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="underline"
                >
                  Abrir o PR
                </a>
              </>
            ) : null}
          </p>
        ) : entregue ? (
          <p className="mt-1 text-sm text-text-primary">
            Tudo entregue.{' '}
            <Link href={`/demandas/${demandaId}`} className={LINK}>
              Ver a entrega
            </Link>
          </p>
        ) : (
          <p className="mt-1 text-sm text-text-secondary">
            {andamento === null ? 'Ainda não há plano aprovado.' : 'Nenhuma etapa em curso.'}
          </p>
        )}
        {andamento && andamento.length > 0 ? (
          <ol className="mt-3 grid gap-1.5">
            {andamento.map((a) => (
              <li key={a.chave} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-text-primary">{a.chave}</span>
                <BadgeDeEstado tom={TOM_DA_SITUACAO[a.situacao]}>
                  {ROTULO_DA_SITUACAO[a.situacao]}
                </BadgeDeEstado>
              </li>
            ))}
          </ol>
        ) : null}
      </section>

      <section className={CARTAO} aria-labelledby="verificar-titulo">
        <h2 id="verificar-titulo" className={TITULO}>
          Última verificação
        </h2>
        {verificacao ? (
          <div className="mt-1 space-y-2 text-sm">
            <p className="flex flex-wrap items-center gap-2 text-text-primary">
              <BadgeDeEstado tom={SITUACAO_DO_GATE[verificacao.situacao].tom}>
                {SITUACAO_DO_GATE[verificacao.situacao].rotulo}
              </BadgeDeEstado>
              <span>
                etapa {verificacao.etapa} · {DATA.format(verificacao.em)}
              </span>
            </p>
            {verificacao.saida ? (
              <pre className="max-h-64 overflow-auto rounded-compacto bg-surface-subtle p-2 text-xs text-text-secondary">
                {verificacao.saida}
              </pre>
            ) : null}
          </div>
        ) : (
          <p className="mt-1 text-sm text-text-secondary">Ainda não rodou.</p>
        )}
      </section>

      <section className={CARTAO} aria-labelledby="evidencias-titulo">
        <h2 id="evidencias-titulo" className={TITULO}>
          Evidências
        </h2>
        {evidencias.length === 0 ? (
          <p className="mt-1 text-sm text-text-secondary">Nenhuma evidência ainda.</p>
        ) : (
          <ul className="mt-2 grid gap-1.5">
            {evidencias.map((e) => (
              <li
                key={`${e.etapa}-${e.tipo}-${e.sha}`}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span className="text-text-primary">
                  {e.etapa} · {e.tipo === 'verificacao' ? 'verificação' : 'revisão'} ·{' '}
                  <code className="text-xs">{e.sha.slice(0, 7)}</code>
                </span>
                <BadgeDeEstado tom={SITUACAO_DO_GATE[e.situacao].tom}>
                  {SITUACAO_DO_GATE[e.situacao].rotulo}
                </BadgeDeEstado>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
