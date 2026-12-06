'use client'

import { useActionState } from 'react'
import { CircleAlert, CircleCheck } from 'lucide-react'
import {
  aprovarRoteiroAction,
  type EstadoDaAprovacao,
} from '@/app/(app)/estudio/[ideiaId]/aprovar/actions'
import { cn } from '@/lib/utils'
import type { RoteiroNaTela } from '@/modules/estudio/roteiro-queries'
import { BOTAO, BOTAO_PRIMARIO, ROTULO } from '../../_componentes/estilos-do-plano'

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

const lista = (itens: string[]) =>
  itens.length <= 1 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}`

/** Rótulo curto das telas e da dependência: o que a etapa depende e o que ela entrega no desenho. */
const CHIP =
  'inline-flex items-center rounded-compacto bg-tonal-neutro px-2 py-0.5 text-[11px] font-[650] text-neutro'

function Etapa({ e }: { e: RoteiroNaTela['etapas'][number] }) {
  return (
    <li className="grid grid-cols-[30px_minmax(0,1fr)] gap-x-2.5 gap-y-1 rounded-padrao border border-border bg-surface px-3.5 py-3">
      <span className="row-span-3 pt-px font-mono text-xs font-semibold text-contexto">
        {e.chave}
      </span>
      <strong className="text-sm font-semibold text-text-primary">{e.titulo}</strong>
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-text-secondary">
        {e.depois}
        {' · '}
        {e.telas.length === 0 ? (
          'sem tela'
        ) : (
          <span className="flex flex-wrap gap-1.5">
            {e.telas.map((t) => (
              <span key={t.id} className={CHIP}>
                {t.nome}
              </span>
            ))}
          </span>
        )}
      </span>
      <details>
        <summary className="cursor-pointer text-xs font-semibold text-action-primary">
          {plural(e.criterios.length, 'critério de saída', 'critérios de saída')}
        </summary>
        <ul className="mt-1.5 list-disc pl-[18px] text-xs text-text-secondary">
          {e.criterios.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </details>
    </li>
  )
}

function ArquivosFora({ itens }: { itens: RoteiroNaTela['arquivosFora'] }) {
  const titulo = `${itens.length} ${itens.length === 1 ? 'arquivo fica fora' : 'arquivos ficam fora'}`
  return (
    <section
      aria-labelledby="arquivos-fora"
      className="mt-3.5 rounded-padrao border border-atencao/45 bg-tonal-atencao px-4 py-3.5"
    >
      <h2
        id="arquivos-fora"
        className="flex items-center gap-2 text-sm font-semibold text-text-primary"
      >
        <CircleAlert aria-hidden="true" strokeWidth={1.75} className="size-[18px] text-atencao" />
        {titulo}
      </h2>
      <ul className="mt-2.5 grid gap-2">
        {itens.map((a) => (
          <li key={a.caminho} className="grid gap-px text-[13px]">
            <span className="break-words font-mono text-text-primary">{a.caminho}</span>
            <span className="text-xs text-text-secondary">{a.motivo}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Fim({ tela }: { tela: RoteiroNaTela }) {
  const [estado, acao, enviando] = useActionState<EstadoDaAprovacao, FormData>(
    aprovarRoteiroAction,
    {},
  )
  const motivo = tela.pode.ok ? null : tela.pode.motivo
  const comeca =
    tela.comecam.length === 1
      ? `A ${tela.comecam[0]} começa a detalhar na hora.`
      : `As etapas ${lista(tela.comecam)} começam a detalhar na hora.`
  return (
    <form action={acao} className="mt-5 flex flex-wrap items-center gap-2.5">
      <input type="hidden" name="ideiaId" value={tela.ideia.id} />
      <input type="hidden" name="roteiroId" value={tela.roteiroId} />
      <input type="hidden" name="revisaoId" value={tela.revisaoId} />
      <button
        type="submit"
        disabled={motivo !== null || enviando}
        aria-busy={enviando}
        aria-describedby={motivo ? 'roteiro-motivo' : undefined}
        className={cn(
          BOTAO,
          BOTAO_PRIMARIO,
          'w-full px-5 py-3 text-[15px] disabled:cursor-not-allowed sm:w-auto',
        )}
      >
        Aprovar roteiro
      </button>
      {tela.comecam.length > 0 ? (
        <span className="text-xs text-text-secondary">{comeca}</span>
      ) : null}
      {motivo ? (
        <p id="roteiro-motivo" className="w-full text-sm text-atencao">
          {motivo}
        </p>
      ) : null}
      {estado.erro ? (
        <p role="alert" className="w-full text-sm text-erro">
          {estado.erro}
        </p>
      ) : null}
    </form>
  )
}

/**
 * Tela 12 do protótipo: o roteiro de etapas que o dono aprova de uma vez (etapas em ordem com dependências, telas
 * e critérios de saída recolhidos), os arquivos que ficam fora em destaque, a linha do crítico com a cobertura e o
 * botão que aprova exatamente a versão mostrada. Versão mais nova inválida: problemas à vista, botão desligado e a
 * última válida esmaecida.
 */
export function AprovacaoDoRoteiro({ tela }: { tela: RoteiroNaTela }) {
  const inv = tela.invalida
  const n = tela.etapas.length
  return (
    <div className="mx-auto max-w-[820px] pb-16 md:pb-0">
      <p className={ROTULO}>
        {tela.ideia.titulo}
        {tela.versao !== null ? ` · roteiro v${tela.versao}` : ''}
      </p>
      <h1 className="text-[21px] font-semibold text-text-primary sm:text-[26px]">
        Aprovar o roteiro
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        {n > 0 ? `${plural(n, 'etapa', 'etapas')}. ` : ''}Depois do seu ok, cada uma detalha sozinha
        quando a base estiver no ar.
      </p>

      {inv ? (
        <div
          role="alert"
          className="mt-3.5 flex items-start gap-2.5 rounded-padrao border border-erro/40 bg-tonal-erro px-3.5 py-3 text-sm text-text-primary"
        >
          <CircleAlert
            aria-hidden="true"
            strokeWidth={1.75}
            className="mt-0.5 size-5 shrink-0 text-erro"
          />
          <div className="grid min-w-0 flex-1 gap-1.5">
            <span>
              A v{inv.numero} voltou com {plural(inv.problemas.length, 'problema', 'problemas')}. O
              parceiro está refazendo.
              {tela.versao !== null ? ` Abaixo, a v${tela.versao}.` : ''}
            </span>
            <ul className="list-disc pl-[18px] text-xs text-text-secondary">
              {inv.problemas.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <div
        data-testid="roteiro-valido"
        data-esmaecido={inv ? 'true' : 'false'}
        className={cn(inv && 'opacity-55')}
      >
        {tela.arquivosFora.length > 0 ? <ArquivosFora itens={tela.arquivosFora} /> : null}
        <ol aria-label="Etapas" className="mt-2.5 grid gap-2">
          {tela.etapas.map((e) => (
            <Etapa key={e.chave} e={e} />
          ))}
        </ol>
      </div>

      {tela.versao !== null ? (
        <div className="mt-3.5 grid grid-cols-[26px_minmax(0,1fr)] items-center gap-2.5 rounded-padrao border border-border bg-surface px-3.5 py-3">
          <CircleCheck
            aria-hidden="true"
            strokeWidth={1.75}
            className={cn('size-5', tela.critica.tom === 'ok' ? 'text-sucesso' : 'text-atencao')}
          />
          <span className="min-w-0 text-sm">
            <strong className="font-semibold text-text-primary">{tela.critica.texto}</strong>
            {tela.critica.cobertura ? (
              <>
                <br />
                <span className="text-xs text-text-secondary">{tela.critica.cobertura}</span>
              </>
            ) : null}
          </span>
        </div>
      ) : null}

      {tela.aprovado ? (
        <div
          role="status"
          className="mt-[18px] rounded-padrao border border-sucesso/40 bg-sucesso/10 p-4 text-sm text-text-primary"
        >
          <strong className="font-semibold">Roteiro aprovado.</strong>{' '}
          {tela.comecam.length === 0
            ? null
            : tela.comecam.length === 1
              ? `A ${tela.comecam[0]} está detalhando. `
              : `As etapas ${lista(tela.comecam)} estão detalhando. `}
          Você volta a ser chamado só se uma etapa parar.
        </div>
      ) : (
        <Fim tela={tela} />
      )}
    </div>
  )
}
