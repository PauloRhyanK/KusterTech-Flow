'use client'

import {
  type FormEvent,
  startTransition,
  useActionState,
  useCallback,
  useEffect,
  useState,
} from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { MensagensDeEstado } from '@/app/(app)/projetos/_componentes/mensagens-de-estado'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import type { CartaoDeCota, CatalogoDeModelos } from '@/modules/fabrica-operacao/cotas'
import { ehVaga } from '@/modules/fabrica-operacao/vagas'
import {
  editarContaAction,
  moverContaAction,
  removerContaAction,
  type EstadoDaConta,
} from './actions'
import { BlocoDaChave } from './bloco-da-chave'

const NOME_DO_EXECUTOR: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Antigravity',
}

const CAMPO = 'mb-1.5 block text-[13px] font-semibold text-text-primary'
const ENTRADA =
  'w-full rounded-compacto border border-border-strong bg-surface-subtle px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
const SETA =
  'grid size-8 place-items-center rounded-compacto border border-border-strong text-text-tertiary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-40'

type Opcao = CatalogoDeModelos[string][number]

/** "Editar" no cartão e a folha lateral "Editar conta" (desenhos 2 e 3); no celular a folha ocupa a tela. */
export function EditarConta({
  cartao,
  opcoes,
  posicao,
  total,
}: {
  cartao: CartaoDeCota
  opcoes: Opcao[]
  posicao: number
  total: number
}) {
  const [aberta, setAberta] = useState(false)
  const fechar = useCallback(() => setAberta(false), [])
  return (
    <>
      <button
        type="button"
        onClick={() => setAberta(true)}
        className="rounded-compacto border border-border-strong px-2 py-1 text-[13px] text-action-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        Editar
      </button>
      <Sheet open={aberta} onOpenChange={setAberta}>
        <SheetContent
          side="right"
          className="overflow-y-auto bg-surface-elevated px-5 pb-6 data-[side=right]:w-full data-[side=right]:sm:max-w-[420px]"
        >
          <FolhaDaConta
            cartao={cartao}
            opcoes={opcoes}
            posicao={posicao}
            total={total}
            aoTerminar={fechar}
          />
        </SheetContent>
      </Sheet>
    </>
  )
}

export function FolhaDaConta({
  cartao,
  opcoes,
  posicao,
  total,
  aoTerminar,
}: {
  cartao: CartaoDeCota
  opcoes: Opcao[]
  posicao: number
  total: number
  aoTerminar: () => void
}) {
  const api = cartao.tipo === 'api'
  // uma só área de mensagens: vale a do último envio
  const [ultimo, setUltimo] = useState<'editar' | 'mover'>('editar')
  const [estado, editar, salvando] = useActionState<EstadoDaConta, FormData>(
    async (anterior, form) => {
      setUltimo('editar')
      return editarContaAction(anterior, form)
    },
    {},
  )
  const [movido, mover, movendo] = useActionState<EstadoDaConta, FormData>(
    async (anterior, form) => {
      setUltimo('mover')
      return moverContaAction(anterior, form)
    },
    {},
  )
  // Sem `action` no <form>: o React 19 reinicia o formulário depois de uma action e os campos
  // voltariam ao valor inicial no DOM, diferentes do estado. Os envios vão por transição.
  const enviarEdicao = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    startTransition(() => editar(form))
  }
  const moverPara = (direcao: 'acima' | 'abaixo') => {
    const form = new FormData()
    form.set('conta', cartao.chave)
    form.set('direcao', direcao)
    startTransition(() => mover(form))
  }
  const [removendoConta, setRemovendoConta] = useState(false)
  // o erro da remoção fica à parte do estado da action: cancelar e reabrir a confirmação o apaga
  const [erroDaRemocao, setErroDaRemocao] = useState<string | undefined>(undefined)
  const [, remover, removendo] = useActionState<EstadoDaConta, FormData>(async (anterior, form) => {
    const r = await removerContaAction(anterior, form)
    setErroDaRemocao(r.erro)
    if (r.sucesso) aoTerminar()
    return r
  }, {})
  const confirmarRemocao = () => {
    const form = new FormData()
    form.set('conta', cartao.chave)
    startTransition(() => remover(form))
  }
  // campos controlados: o envio de "mover" não apaga o que já foi mudado
  const [rotulo, setRotulo] = useState(cartao.rotulo)
  const [modelos, setModelos] = useState<string[]>(cartao.modelos)
  const [padrao, setPadrao] = useState(cartao.modeloPadrao)

  useEffect(() => {
    if (estado.sucesso) aoTerminar()
  }, [estado, aoTerminar])

  // modelo da conta fora do catálogo (dado antigo) continua aparecendo para poder ser tirado
  const todas: Opcao[] = [
    ...opcoes,
    ...cartao.modelos
      .filter((m) => !opcoes.some((o) => o.valor === m))
      .map((m) => ({ valor: m, rotulo: m })),
  ]
  const liberadas = todas.filter((o) => modelos.includes(o.valor))
  const padraoValido = liberadas.some((o) => o.valor === padrao)
    ? padrao
    : (liberadas[0]?.valor ?? '')

  const marcar = (valor: string, sim: boolean) =>
    setModelos((atual) =>
      sim
        ? todas.map((o) => o.valor).filter((v) => v === valor || atual.includes(v))
        : atual.filter((v) => v !== valor),
    )

  const id = (campo: string) => `${campo}-${cartao.chave}`
  const executor = NOME_DO_EXECUTOR[cartao.executor] ?? cartao.executor

  return (
    <div className="space-y-4">
      <SheetHeader className="px-0 pb-0">
        <SheetTitle className="text-base font-semibold text-text-primary">Editar conta</SheetTitle>
        <SheetDescription className="text-xs text-text-tertiary">
          {[cartao.chave, executor, ...(api ? ['paga por uso'] : [])].join(' · ')}
        </SheetDescription>
      </SheetHeader>

      {api ? <BlocoDaChave conta={cartao.chave} chaveApi={cartao.chaveApi} /> : null}

      <form onSubmit={enviarEdicao} className="space-y-4">
        <input type="hidden" name="conta" value={cartao.chave} />
        <div>
          <label htmlFor={id('rotulo')} className={CAMPO}>
            Nome
          </label>
          <input
            id={id('rotulo')}
            name="rotulo"
            value={rotulo}
            onChange={(e) => setRotulo(e.target.value)}
            maxLength={40}
            required
            className={ENTRADA}
          />
        </div>

        <fieldset>
          <legend className={CAMPO}>Modelos liberados</legend>
          <div className="flex flex-wrap gap-2">
            {todas.map((o) => (
              <label
                key={o.valor}
                className={cn(
                  'cursor-pointer rounded-full border border-border-strong px-3 py-1.5 text-[13px] text-text-secondary transition-colors',
                  'has-[input:checked]:border-action-primary has-[input:checked]:bg-tonal-informacao has-[input:checked]:text-text-primary',
                  'has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus-ring',
                )}
              >
                <input
                  type="checkbox"
                  name="modelos"
                  value={o.valor}
                  checked={modelos.includes(o.valor)}
                  onChange={(e) => marcar(o.valor, e.target.checked)}
                  className="sr-only"
                />
                {o.rotulo}
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor={id('padrao')} className={CAMPO}>
            Modelo padrão
          </label>
          <select
            id={id('padrao')}
            name="modeloPadrao"
            value={padraoValido}
            onChange={(e) => setPadrao(e.target.value)}
            disabled={liberadas.length === 0}
            className={ENTRADA}
          >
            {liberadas.map((o) => (
              <option key={o.valor} value={o.valor}>
                {o.rotulo}
              </option>
            ))}
          </select>
        </div>

        <div>
          <p className={CAMPO}>Posição</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => moverPara('acima')}
              aria-label="Subir na fila"
              disabled={movendo || posicao <= 1}
              className={SETA}
            >
              <ArrowUp aria-hidden="true" className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => moverPara('abaixo')}
              aria-label="Descer na fila"
              disabled={movendo || posicao >= total}
              className={SETA}
            >
              <ArrowDown aria-hidden="true" className="size-4" />
            </button>
            <span className="text-xs text-text-tertiary">{`${posicao}ª de ${total}`}</span>
          </div>
        </div>

        <MensagensDeEstado estado={{ erro: (ultimo === 'mover' ? movido : estado).erro }} />

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={aoTerminar}>
            Cancelar
          </Button>
          <Button type="submit" aria-busy={salvando} disabled={salvando || liberadas.length === 0}>
            Salvar
          </Button>
        </div>
      </form>

      {ehVaga(cartao.chave) ? (
        <div className="space-y-2 border-t border-border pt-4">
          {removendoConta ? (
            <div
              role="group"
              aria-label="Confirmar remover a conta"
              className="space-y-2 rounded-xl border border-erro/45 px-3.5 py-3"
            >
              <p className="text-sm font-semibold text-text-primary">{`Remover "${cartao.rotulo}"?`}</p>
              <p className="text-xs text-text-secondary">
                A chave é apagada e a vaga fica livre de novo.
              </p>
              <MensagensDeEstado estado={{ erro: erroDaRemocao }} />
              <div className="flex justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Cancelar remoção"
                  onClick={() => {
                    setErroDaRemocao(undefined)
                    setRemovendoConta(false)
                  }}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  aria-busy={removendo}
                  disabled={removendo}
                  onClick={confirmarRemocao}
                >
                  Remover
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-erro/50 text-erro"
              onClick={() => {
                setErroDaRemocao(undefined)
                setRemovendoConta(true)
              }}
            >
              Remover conta
            </Button>
          )}
        </div>
      ) : null}
    </div>
  )
}
