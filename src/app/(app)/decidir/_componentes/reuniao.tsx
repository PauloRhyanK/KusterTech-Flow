'use client'

// Reuniões no Decidir (K2; desenho aprovado em docs/superpowers/specs/2026-11-30-k2-reunioes-curadoria-desenho.html,
// quadros 1, 2 e 5): uma proposta por vez com o trecho para ouvir, e o conflito entre duas reuniões.
import { useRouter } from 'next/navigation'
import { useEffect, useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { CartaoDeOpcao } from '@/lib/ui/cartao-de-opcao'
import { diaDaReuniao, type ItemDaPilha } from '@/modules/decidir/model'
import { TrechoDaReuniao } from '../../conhecimento/_componentes/trecho-da-reuniao'
import { decidirPropostaAcao, resolverConflitoAcao } from '../actions'
import { CabecalhoDoItem } from './cabecalho-do-item'

type RefDaReuniao = Extract<ItemDaPilha['ref'], { tipo: 'reuniao' }>
type RefDoConflito = Extract<ItemDaPilha['ref'], { tipo: 'conflito' }>
type Fonte = RefDaReuniao['fonte']

const LIMITE_DA_CONTESTACAO = 300

function duracao(seg: number | null): string | null {
  if (seg === null || seg <= 0) return null
  const min = Math.max(1, Math.round(seg / 60))
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`
}

/** "Alinhamento do portal · 18/11 · 52 min". */
export function linhaDaFonte(f: Fonte): string {
  return [f.titulo, diaDaReuniao(new Date(f.data)), duracao(f.duracaoSeg)]
    .filter(Boolean)
    .join(' · ')
}

/** Seta não troca de proposta quando a pessoa está escrevendo. */
function escrevendo(alvo: EventTarget | null): boolean {
  return (
    alvo instanceof HTMLTextAreaElement ||
    alvo instanceof HTMLInputElement ||
    (alvo instanceof HTMLElement && alvo.isContentEditable)
  )
}

const BARRA_DE_ACOES =
  'flex flex-wrap items-center gap-2 border-t border-border bg-surface p-4 md:px-6 max-md:sticky max-md:bottom-0 max-md:z-10 max-md:pb-[max(1rem,env(safe-area-inset-bottom))]'

/** Uma reunião com decisões e regras a confirmar: uma proposta por vez (← → troca). */
export function ItemDaReuniao({
  item,
  podeAgir,
  aposSair,
}: {
  item: ItemDaPilha & { ref: RefDaReuniao }
  podeAgir: boolean
  aposSair: (proxima: string | null) => void
}) {
  const router = useRouter()
  const propostas = item.ref.propostas
  const [indice, setIndice] = useState(0)
  const [contestando, setContestando] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [pendente, iniciar] = useTransition()
  const atual = Math.min(indice, propostas.length - 1)
  const p = propostas[atual]!

  useEffect(() => {
    const teclar = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      if (e.altKey || e.ctrlKey || e.metaKey || escrevendo(e.target)) return
      e.preventDefault()
      setErro(null)
      setContestando(false)
      setIndice((i) =>
        Math.max(0, Math.min(propostas.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1))),
      )
    }
    window.addEventListener('keydown', teclar)
    return () => window.removeEventListener('keydown', teclar)
  }, [propostas.length])

  const decidir = (acao: 'confirmar' | 'contestar' | 'rejeitar') =>
    iniciar(async () => {
      setErro(null)
      const r = await decidirPropostaAcao(p.itemId, acao, acao === 'contestar' ? motivo : '')
      if (r.erro) {
        setErro(r.erro)
        // outra aba pode ter decidido: relê a pilha para não ficar presa nesta proposta
        router.refresh()
        return
      }
      setContestando(false)
      setMotivo('')
      if (propostas.length === 1) aposSair(null)
      else router.refresh()
    })

  const cabecalho: ItemDaPilha = {
    ...item,
    titulo: p.titulo,
    linha: `${linhaDaFonte(item.ref.fonte)} · ${atual + 1} de ${propostas.length}`,
  }
  return (
    <article
      aria-label={`Reunião: ${item.ref.fonte.titulo}`}
      className="min-w-0 overflow-clip rounded-amplo border border-border bg-surface"
    >
      <CabecalhoDoItem item={cabecalho} />
      <div className="space-y-4 bg-background p-4 md:p-6">
        {p.resumo.trim() !== p.titulo.trim() && (
          <p className="break-words text-sm text-text-secondary">{p.resumo}</p>
        )}
        {p.trecho ? (
          <TrechoDaReuniao trecho={p.trecho} />
        ) : (
          <p className="text-sm text-text-tertiary">Esta proposta não tem trecho para mostrar.</p>
        )}
        {contestando && (
          <div className="space-y-1.5">
            <label htmlFor="contestar" className="text-sm font-[600] text-text-primary">
              O que está errado?
            </label>
            <textarea
              id="contestar"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              maxLength={LIMITE_DA_CONTESTACAO}
              rows={2}
              autoFocus
              placeholder='Ex.: "só vale para preços"'
              className="w-full rounded-padrao border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
        )}
        {erro && (
          <p role="alert" className="break-words text-sm font-[550] text-erro">
            {erro}
          </p>
        )}
      </div>
      {podeAgir && (
        <div className={BARRA_DE_ACOES}>
          {contestando ? (
            <>
              <Button
                size="lg"
                disabled={pendente || motivo.trim() === ''}
                onClick={() => decidir('contestar')}
              >
                Enviar contestação
              </Button>
              <Button
                size="lg"
                variant="outline"
                disabled={pendente}
                onClick={() => setContestando(false)}
              >
                Voltar
              </Button>
            </>
          ) : (
            <>
              <Button size="lg" disabled={pendente} onClick={() => decidir('confirmar')}>
                Confirmar
              </Button>
              <Button
                size="lg"
                variant="outline"
                disabled={pendente}
                onClick={() => setContestando(true)}
              >
                Contestar
              </Button>
              <Button
                size="lg"
                variant="destructive"
                disabled={pendente}
                onClick={() => decidir('rejeitar')}
              >
                Rejeitar
              </Button>
            </>
          )}
          {propostas.length > 1 && (
            <span className="ml-auto flex items-center gap-1 max-md:hidden">
              <Button
                size="sm"
                variant="ghost"
                aria-label="Proposta anterior"
                disabled={atual === 0}
                onClick={() => setIndice(atual - 1)}
              >
                ←
              </Button>
              <span className="text-[12px] text-text-tertiary">próxima</span>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Próxima proposta"
                disabled={atual === propostas.length - 1}
                onClick={() => setIndice(atual + 1)}
              >
                →
              </Button>
            </span>
          )}
        </div>
      )}
    </article>
  )
}

const VIGENTE: Record<string, string> = {
  confirmado: 'vigente',
  proposta: 'proposta',
  contestado: 'contestada',
  em_revisao: 'em revisão',
  hipotese: 'hipótese',
}

type Lado = RefDoConflito['nova']

function rotuloDoLado(l: Lado): string {
  return l.fonte ? `Vale a de ${diaDaReuniao(new Date(l.fonte.data))}` : `Vale “${l.titulo}”`
}

function LadoDoConflito({ lado }: { lado: Lado }) {
  return (
    <section
      aria-label={lado.fonte?.titulo ?? lado.titulo}
      className="min-w-0 space-y-2 rounded-padrao border border-border bg-surface p-3.5"
    >
      <p className="flex flex-wrap items-center gap-2 text-[12.5px] text-text-secondary">
        <span className="break-words">
          {lado.fonte
            ? `${diaDaReuniao(new Date(lado.fonte.data))} · ${lado.fonte.titulo}`
            : 'Sem reunião de origem'}
        </span>
        <span className="rounded-compacto border border-border px-1.5 py-px text-[11.5px]">
          {VIGENTE[lado.situacao] ?? lado.situacao}
        </span>
      </p>
      <p className="break-words text-sm font-[600] text-text-primary">{lado.titulo}</p>
      {lado.trecho ? (
        <TrechoDaReuniao trecho={lado.trecho} className="bg-background" />
      ) : (
        <p className="break-words text-sm text-text-secondary">{lado.resumo}</p>
      )}
    </section>
  )
}

/** Duas reuniões discordam (AC22): o dono escolhe qual vale, ou escreve a regra com as palavras dele. */
export function ItemDoConflito({
  item,
  podeAgir,
  aposSair,
}: {
  item: ItemDaPilha & { ref: RefDoConflito }
  podeAgir: boolean
  aposSair: (proxima: string | null) => void
}) {
  const { nova, existente, relacaoId } = item.ref
  const [escolha, setEscolha] = useState<'nova' | 'existente'>('nova')
  const [propria, setPropria] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [pendente, iniciar] = useTransition()
  // a mais recente primeiro, como no desenho
  const lados = [
    { chave: 'nova' as const, lado: nova },
    { chave: 'existente' as const, lado: existente },
  ].sort(
    (a, b) =>
      new Date(b.lado.fonte?.data ?? 0).getTime() - new Date(a.lado.fonte?.data ?? 0).getTime(),
  )

  const resolver = (e: 'nova' | 'existente' | 'propria') =>
    iniciar(async () => {
      setErro(null)
      const r = await resolverConflitoAcao(relacaoId, e, e === 'propria' ? (propria ?? '') : '')
      if (r.erro) setErro(r.erro)
      else aposSair(null)
    })

  return (
    <article
      aria-label="Duas reuniões discordam"
      className="min-w-0 overflow-clip rounded-amplo border border-border bg-surface"
    >
      <CabecalhoDoItem item={item} />
      <div className="space-y-4 bg-background p-4 md:p-6">
        <div className="grid gap-3 md:grid-cols-2">
          {[...lados].reverse().map(({ chave, lado }) => (
            <LadoDoConflito key={chave} lado={lado} />
          ))}
        </div>
        {propria === null ? (
          <fieldset className="grid gap-2" aria-label="Qual vale">
            {lados.map(({ chave, lado }) => (
              <div key={chave} onChange={() => setEscolha(chave)}>
                <CartaoDeOpcao
                  tipo="radio"
                  nome={`conflito-${relacaoId}`}
                  valor={chave}
                  titulo={rotuloDoLado(lado)}
                  ajuda={lado.resumo}
                  marcado={escolha === chave}
                  desabilitado={!podeAgir}
                />
              </div>
            ))}
          </fieldset>
        ) : (
          <div className="space-y-1.5">
            <label htmlFor="propria" className="text-sm font-[600] text-text-primary">
              O que vale daqui para frente?
            </label>
            <textarea
              id="propria"
              value={propria}
              onChange={(e) => setPropria(e.target.value)}
              maxLength={2000}
              rows={3}
              autoFocus
              placeholder="Ex.: Preço sobe direto; o resto passa pela Marta."
              className="w-full rounded-padrao border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
        )}
        <p className="text-[12.5px] text-text-tertiary">
          Nenhuma reunião apaga a outra sozinha. A que você escolher vira a regra vigente; a outra
          fica no histórico.
        </p>
        {erro && (
          <p role="alert" className="break-words text-sm font-[550] text-erro">
            {erro}
          </p>
        )}
      </div>
      {podeAgir && (
        <div className={BARRA_DE_ACOES}>
          {propria === null ? (
            <>
              <Button size="lg" disabled={pendente} onClick={() => resolver(escolha)}>
                Escolher
              </Button>
              <Button
                size="lg"
                variant="outline"
                disabled={pendente}
                onClick={() => setPropria('')}
              >
                Responder com as minhas palavras
              </Button>
            </>
          ) : (
            <>
              <Button
                size="lg"
                disabled={pendente || propria.trim() === ''}
                onClick={() => resolver('propria')}
              >
                Vale este texto
              </Button>
              <Button
                size="lg"
                variant="outline"
                disabled={pendente}
                onClick={() => setPropria(null)}
              >
                Voltar
              </Button>
            </>
          )}
        </div>
      )}
    </article>
  )
}
