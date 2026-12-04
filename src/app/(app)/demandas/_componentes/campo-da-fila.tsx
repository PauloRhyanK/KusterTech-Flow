'use client'

import type { OpcaoDaFila } from '@/modules/fabrica-operacao/contas'
import { TETO_MAXIMO_USD } from '@/modules/fabrica-operacao/fila'

const CLASSE_ACAO =
  'grid size-7 place-items-center rounded-compacto border border-border-strong text-[13px] text-text-tertiary hover:text-text-primary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'

const SELO_BASE = 'whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs'

/** Classes dos selos das contas: neutro, chave de API (atenção) e ativa (sucesso). */
export const CLASSE_DO_SELO = {
  neutro: `${SELO_BASE} border-border-strong text-text-secondary`,
  chave: `${SELO_BASE} border-atencao/60 text-atencao`,
  agora: `${SELO_BASE} border-sucesso/60 text-sucesso`,
} as const

/** Selo da conta: assinatura, chave de API (paga por uso) ou desligada (na fila, mas não é mais opção). */
export function SeloDaConta({
  tipo,
  desligada = false,
}: {
  tipo: OpcaoDaFila['tipo']
  desligada?: boolean
}) {
  if (desligada) return <span className={CLASSE_DO_SELO.neutro}>desligada</span>
  return tipo === 'api' ? (
    <span className={CLASSE_DO_SELO.chave}>paga por uso</span>
  ) : (
    <span className={CLASSE_DO_SELO.neutro}>assinatura</span>
  )
}

/**
 * "Contas, em ordem": adicionar, tirar e reordenar as contas do executor do modelo escolhido. Cada chave de API
 * na fila tem o seu "até US$" (obrigatório), ao lado dela; assinatura não tem teto. Envia `contas` (na ordem) e
 * um `teto:<conta>` por chave de API.
 * Conta da fila que não é mais opção (desligada, ou sem o modelo) continua na fila, marcada "desligada", até o
 * dono tirá-la: `conhecidas` dá o rótulo e o tipo dela.
 */
export function CampoDaFila({
  id,
  opcoes,
  contas,
  aoMudarContas,
  tetos,
  aoMudarTeto,
  conhecidas = [],
}: {
  id: string
  opcoes: readonly OpcaoDaFila[]
  /** Rótulo e tipo das contas que já estão na fila (as que deixaram de ser opção também). */
  conhecidas?: readonly OpcaoDaFila[]
  contas: readonly string[]
  aoMudarContas: (contas: string[]) => void
  /** O teto digitado de cada chave de API da fila, por conta (texto do campo). */
  tetos: Readonly<Record<string, string>>
  aoMudarTeto: (conta: string, teto: string) => void
}) {
  // uma linha por conta da fila, na ordem: os inputs, o mover e o teto saem desta mesma lista
  const escolhidas = contas.map((chave) => {
    const opcao = opcoes.find((o) => o.chave === chave)
    if (opcao) return { ...opcao, desligada: false }
    const conhecida = conhecidas.find((o) => o.chave === chave)
    return {
      chave,
      rotulo: conhecida?.rotulo ?? chave,
      tipo: conhecida?.tipo ?? ('assinatura' as const),
      desligada: true,
    }
  })
  const sobram = opcoes.filter((o) => !contas.includes(o.chave))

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
              {o.tipo === 'api' ? (
                <span className="flex items-center gap-1.5 text-xs text-text-tertiary">
                  {o.desligada && <SeloDaConta tipo={o.tipo} desligada />}
                  até
                  <span aria-hidden="true">US$</span>
                  <input
                    id={`${id}-teto-${o.chave}`}
                    name={`teto:${o.chave}`}
                    aria-label={`Teto de ${o.rotulo}`}
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    max={TETO_MAXIMO_USD}
                    step="0.01"
                    required
                    value={tetos[o.chave] ?? ''}
                    onChange={(e) => aoMudarTeto(o.chave, e.target.value)}
                    placeholder="50"
                    className="w-20 rounded-compacto border border-border bg-surface px-2 py-1 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </span>
              ) : (
                <SeloDaConta tipo={o.tipo} desligada={o.desligada} />
              )}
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
    </fieldset>
  )
}
