'use client'

import type { OpcaoDaFila } from '@/modules/fabrica-operacao/contas'

const CLASSE_ACAO =
  'grid size-7 place-items-center rounded-compacto border border-border-strong text-[13px] text-text-tertiary hover:text-text-primary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'

/** Selo da conta: assinatura ou chave de API (paga por uso). */
export function SeloDaConta({ tipo }: { tipo: OpcaoDaFila['tipo'] }) {
  return tipo === 'api' ? (
    <span className="whitespace-nowrap rounded-full border border-atencao/60 px-2.5 py-0.5 text-xs text-atencao">
      paga por uso
    </span>
  ) : (
    <span className="whitespace-nowrap rounded-full border border-border-strong px-2.5 py-0.5 text-xs text-text-secondary">
      assinatura
    </span>
  )
}

/**
 * "Contas, em ordem": adicionar, tirar e reordenar as contas do executor do modelo escolhido. O teto da chave
 * só aparece com a chave na fila (e é obrigatório). Envia `contas` (na ordem) e `tetoApiUsd`.
 */
export function CampoDaFila({
  id,
  opcoes,
  contas,
  aoMudarContas,
  teto,
  aoMudarTeto,
}: {
  id: string
  opcoes: readonly OpcaoDaFila[]
  contas: readonly string[]
  aoMudarContas: (contas: string[]) => void
  teto: string
  aoMudarTeto: (teto: string) => void
}) {
  const escolhidas = contas
    .map((c) => opcoes.find((o) => o.chave === c))
    .filter((o): o is OpcaoDaFila => o !== undefined)
  const sobram = opcoes.filter((o) => !contas.includes(o.chave))
  const temChave = escolhidas.some((o) => o.tipo === 'api')

  const mover = (de: number, para: number) => {
    const nova = [...contas]
    const [c] = nova.splice(de, 1)
    nova.splice(para, 0, c!)
    aoMudarContas(nova)
  }

  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1.5 block text-sm font-medium text-text-primary">
        Contas, em ordem
      </legend>
      {escolhidas.length > 0 && (
        <ol className="divide-y divide-border rounded-compacto border border-border-strong bg-surface-subtle p-1.5">
          {escolhidas.map((o, i) => (
            <li
              key={o.chave}
              className="grid grid-cols-[22px_1fr_auto] items-center gap-x-2.5 gap-y-1.5 px-2.5 py-2 sm:grid-cols-[22px_1fr_auto_auto]"
            >
              <input type="hidden" name="contas" value={o.chave} />
              <span className="text-center text-xs text-text-tertiary">{i + 1}</span>
              <span className="min-w-0 truncate text-sm text-text-primary">{o.rotulo}</span>
              <SeloDaConta tipo={o.tipo} />
              <span className="col-start-2 flex gap-1 sm:col-start-auto">
                <button
                  type="button"
                  aria-label={`Subir ${o.rotulo}`}
                  disabled={i === 0}
                  onClick={() => mover(i, i - 1)}
                  className={CLASSE_ACAO}
                >
                  <span aria-hidden="true">↑</span>
                </button>
                <button
                  type="button"
                  aria-label={`Descer ${o.rotulo}`}
                  disabled={i === escolhidas.length - 1}
                  onClick={() => mover(i, i + 1)}
                  className={CLASSE_ACAO}
                >
                  <span aria-hidden="true">↓</span>
                </button>
                <button
                  type="button"
                  aria-label={`Tirar ${o.rotulo}`}
                  onClick={() => aoMudarContas(contas.filter((c) => c !== o.chave))}
                  className={CLASSE_ACAO}
                >
                  <span aria-hidden="true">✕</span>
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      {sobram.length > 0 && (
        <select
          aria-label="Adicionar conta"
          value=""
          onChange={(e) => {
            if (e.target.value) aoMudarContas([...contas, e.target.value])
          }}
          className="rounded-compacto bg-transparent px-2.5 py-1.5 text-[13px] text-text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <option value="">+ Adicionar conta</option>
          {sobram.map((o) => (
            <option key={o.chave} value={o.chave}>
              {o.rotulo}
            </option>
          ))}
        </select>
      )}
      <p className="text-xs text-text-secondary">
        {contas.length === 0
          ? 'Sem fila, a Fábrica usa as contas de sempre.'
          : 'Usa a primeira com cota. Quando ela volta, volta para ela.'}
      </p>
      {temChave && (
        <div className="mt-2.5 grid grid-cols-[1fr_120px] items-center gap-2.5 rounded-compacto border border-atencao/45 bg-tonal-atencao px-3 py-2.5">
          <label htmlFor={`${id}-teto`} className="text-sm text-text-primary">
            Gastar até <span className="text-xs text-text-tertiary">(chave de API, US$)</span>
          </label>
          <input
            id={`${id}-teto`}
            name="tetoApiUsd"
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            required
            value={teto}
            onChange={(e) => aoMudarTeto(e.target.value)}
            placeholder="50"
            className="w-full rounded-compacto border border-border bg-surface px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>
      )}
    </fieldset>
  )
}
