'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { CircleAlert, CircleCheck, Users } from 'lucide-react'
import {
  aprovarPlanoMestreAction,
  type EstadoDaAprovacao,
} from '@/app/(app)/estudio/[ideiaId]/aprovar/actions'
import { cn } from '@/lib/utils'
import type { AprovacaoNaTela } from '@/modules/estudio/plano-mestre-queries'
import { BOTAO, BOTAO_PRIMARIO, ROTULO } from '../../_componentes/estilos-do-plano'

const BOTAO_FANTASMA =
  'inline-flex items-center rounded-compacto px-2.5 py-[5px] text-xs font-semibold text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'

function Linha({
  tom,
  icone,
  texto,
  detalhe,
  href,
  acao,
}: {
  tom: 'ok' | 'warn'
  icone: 'ok' | 'alerta' | 'cliente'
  texto: string
  detalhe: string
  href: string
  acao: string
}) {
  const Icone = icone === 'ok' ? CircleCheck : icone === 'cliente' ? Users : CircleAlert
  return (
    <li className="grid grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-padrao border border-border bg-surface px-3.5 py-3">
      <Icone
        aria-hidden="true"
        strokeWidth={1.75}
        className={cn('size-5', tom === 'ok' ? 'text-sucesso' : 'text-atencao')}
      />
      <span className="min-w-0 text-sm">
        <strong className="font-semibold text-text-primary">{texto}</strong>
        <br />
        <span className="text-xs text-text-secondary">{detalhe}</span>
      </span>
      <Link href={href} className={BOTAO_FANTASMA}>
        {acao}
        <span className="sr-only">: {texto}</span>
      </Link>
    </li>
  )
}

/**
 * O botão grande e a frase do que acontece depois. Fica num bloco só para virar, no celular, a barra fixa de
 * aprovar (elemento H do protótipo, P3/E18) sem mexer no resto da tela.
 */
function FimDaAprovacao({ tela }: { tela: AprovacaoNaTela }) {
  const [estado, acao, enviando] = useActionState<EstadoDaAprovacao, FormData>(
    aprovarPlanoMestreAction,
    {},
  )
  const motivo = tela.pode.ok ? null : tela.pode.motivo
  return (
    <form action={acao} className="mt-5 flex flex-wrap items-center gap-2.5">
      <input type="hidden" name="ideiaId" value={tela.ideia.id} />
      <input type="hidden" name="revisaoId" value={tela.revisao.id} />
      <input type="hidden" name="hash" value={tela.revisao.hash} />
      <button
        type="submit"
        disabled={motivo !== null || enviando}
        aria-busy={enviando}
        aria-describedby={motivo ? 'aprovar-motivo' : undefined}
        className={cn(
          BOTAO,
          BOTAO_PRIMARIO,
          'w-full px-5 py-3 text-[15px] disabled:cursor-not-allowed sm:w-auto',
        )}
      >
        {tela.botao}
      </button>
      <span className="text-xs text-text-secondary">{tela.depois}</span>
      {motivo ? (
        <p id="aprovar-motivo" className="w-full text-sm text-atencao">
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
 * Tela 8 do protótipo: as quatro conferências com "Ver", a linha "Ideia de cliente" (desenho 9 E), "Quem faz", o
 * botão que aprova exatamente a versão mostrada (revisão e hash, invariante 8) e, depois, o bloco de sucesso.
 */
export function Aprovacao({ tela }: { tela: AprovacaoNaTela }) {
  return (
    <div className="mx-auto max-w-[820px] pb-16 md:pb-0">
      <p className={ROTULO}>{tela.ideia.titulo}</p>
      <h1 className="text-[21px] font-semibold text-text-primary sm:text-[26px]">
        Aprovar o plano
      </h1>
      <ul aria-label="Conferências" className="mt-3.5 grid gap-2">
        {tela.conferencias.map((c) => (
          <Linha
            key={c.href}
            tom={c.tom}
            icone={c.tom === 'ok' ? 'ok' : 'alerta'}
            texto={c.texto}
            detalhe={c.detalhe}
            href={c.href}
            acao="Ver"
          />
        ))}
        {tela.pedidoDoCliente ? (
          <Linha
            tom="warn"
            icone="cliente"
            texto="Ideia de cliente"
            detalhe="Cada demanda passa por você antes de começar."
            href={`/estudio/nova?ideia=${tela.ideia.id}`}
            acao="Mudar"
          />
        ) : null}
      </ul>

      <div className="mt-3.5 rounded-padrao border border-border bg-surface p-4">
        <h2 id="quem-faz" className="text-sm font-semibold text-text-primary">
          Quem faz
        </h2>
        <table aria-labelledby="quem-faz" className="mt-1.5 w-full border-collapse text-[13px]">
          <tbody>
            {(
              [
                ['Implementação', tela.quemFaz.implementacao],
                ['Revisão', tela.quemFaz.revisao],
                ['Se a cota acabar', tela.quemFaz.cota],
              ] as const
            ).map(([rotulo, valor]) => (
              <tr key={rotulo} className="border-b border-border last:border-b-0">
                <td className="w-[38%] py-2 pr-2.5 align-top text-text-secondary">{rotulo}</td>
                <td className="py-2 align-top text-text-primary">{valor}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {tela.aprovado ? (
        <div
          role="status"
          className="mt-[18px] rounded-padrao border border-sucesso/40 bg-sucesso/10 p-4 text-sm text-text-primary"
        >
          <strong className="font-semibold">Aprovado.</strong> A Fábrica recebeu a demanda 1 com as
          decisões, os desenhos e os critérios.
          <p className="mt-1.5 text-xs text-text-secondary">
            O Canvas continua aberto para as próximas evoluções.
          </p>
          <Link href={`/estudio/${tela.ideia.id}/plano`} className={cn(BOTAO, 'mt-3')}>
            Acompanhar o plano
          </Link>
        </div>
      ) : (
        <FimDaAprovacao tela={tela} />
      )}
    </div>
  )
}
