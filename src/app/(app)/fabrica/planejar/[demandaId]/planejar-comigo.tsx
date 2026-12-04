'use client'
// Tela "Planejar comigo" (desenho aprovado em docs/superpowers/specs/2026-11-28-planejar-comigo-desenho.html).
// Estilos em globals.css (classes pc-*); cores só pelos tokens.
import { useRouter } from 'next/navigation'
import { useActionState, useCallback, useEffect, useState, type ReactNode } from 'react'
import type { TelaDoPlanejamento } from '@/modules/fabrica-operacao/queries-do-planejamento'
import {
  PASSOS,
  type PassoDaTrilha,
  type Tela,
} from '@/modules/fabrica-operacao/tela-do-planejamento'
import { aprovarVersaoAction, responderAction, type EstadoDoPlanejamento } from './actions'
import { OndeEntraAMudanca } from '../../_componentes/onde-entra-a-mudanca'
import type { MudancaNaTela } from '@/modules/fabrica-operacao/mudanca'
import {
  detalheDaReuniao,
  diaDa,
  FontesUsadas,
  SeletorDeReuniao,
  type FonteUsadaNoPlano,
  type ReuniaoNaLista,
} from '@/lib/ui/anexar-reuniao'

const ROTULO_DO_PASSO: Record<PassoDaTrilha, string> = {
  entender: 'Entender',
  decidir: 'Decidir',
  plano: 'Plano',
  critica: 'Crítica',
  aprovar: 'Aprovar',
}
const COTA: Record<string, string> = { baixa: 'baixo', media: 'médio', alta: 'alto' }
/** Enquanto a Fábrica pensa, a tela se atualiza sozinha. */
const ATUALIZAR_A_CADA_MS = 5_000
/** Depois de 10 min sem mudança, para de atualizar e oferece o botão. */
const MAX_ATUALIZACOES = 120

function Trilha({ passo }: { passo: Tela['passo'] }) {
  const atual = passo === 'aprovado' ? PASSOS.length : PASSOS.indexOf(passo)
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label="Etapas do planejamento">
      {PASSOS.map((p, i) => {
        const estado = i < atual ? 'feito' : i === atual ? 'agora' : 'depois'
        return (
          <li
            key={p}
            className="pc-passo"
            data-estado={estado}
            aria-current={estado === 'agora' ? 'step' : undefined}
          >
            <i aria-hidden />
            {ROTULO_DO_PASSO[p]}
          </li>
        )
      })}
    </ol>
  )
}

function Mensagem({ estado }: { estado: EstadoDoPlanejamento }) {
  return (
    <p role="status" aria-live="polite" className="min-h-5 text-sm">
      {estado.erro ? <span className="text-erro">{estado.erro}</span> : estado.sucesso}
    </p>
  )
}

function Selos({ respondidas }: { respondidas: Tela['respondidas'] }) {
  if (respondidas.length === 0) return null
  return (
    <ul className="mb-4 flex flex-wrap gap-2" aria-label="Respostas já dadas">
      {respondidas.map((r, i) => (
        <li key={i} className="pc-selo" title={r.pergunta}>
          <b aria-hidden>✓</b> {r.resposta}
        </li>
      ))}
    </ul>
  )
}

function Pensando({ parado, atualizar }: { parado: boolean; atualizar: () => void }) {
  return (
    <p
      role="status"
      className="pc-pensando mt-4 flex items-center gap-2.5 text-sm text-text-secondary"
    >
      {parado ? (
        <>
          A Fábrica ainda não respondeu.{' '}
          <button type="button" className="text-text-link hover:underline" onClick={atualizar}>
            Atualizar
          </button>
        </>
      ) : (
        <>
          <i aria-hidden />A Fábrica está pensando…
        </>
      )}
    </p>
  )
}

interface PropsDaParte {
  demandaId: string
  tela: Tela
  /** Quem só lê não vê botões de responder nem de aprovar. */
  podeAgir: boolean
}

/** As reuniões anexadas na conversa (K2). */
function Anexadas({ reunioes }: { reunioes: readonly ReuniaoNaLista[] }) {
  if (reunioes.length === 0) return null
  return (
    <ul className="mb-4 flex flex-wrap gap-2" aria-label="Reuniões anexadas">
      {reunioes.map((r) => (
        <li key={r.id} className="pc-selo">
          <b aria-hidden>▶</b> {r.titulo} · {diaDa(r.data)}
        </li>
      ))}
    </ul>
  )
}

function Conversa({
  demandaId,
  tela,
  podeAgir,
  parado,
  atualizar,
  reunioes,
  anexadas,
}: PropsDaParte & {
  parado: boolean
  atualizar: () => void
  /** Reuniões do projeto para anexar; `null` sem o módulo do conhecimento ou sem leitura. */
  reunioes: readonly ReuniaoNaLista[] | null
  anexadas: readonly ReuniaoNaLista[]
}) {
  const [estado, responder, enviando] = useActionState(responderAction, {})
  const [anexo, setAnexo] = useState<ReuniaoNaLista | null>(null)
  const [escolhendo, setEscolhendo] = useState(false)
  const fechar = useCallback(() => setEscolhendo(false), [])
  // enviado com sucesso: o anexo já foi junto
  const [estadoVisto, setEstadoVisto] = useState(estado)
  if (estado !== estadoVisto) {
    setEstadoVisto(estado)
    if (estado.sucesso) setAnexo(null)
  }
  const p = tela.pergunta
  return (
    <section className="pc-cartao" aria-label="Conversa">
      <Selos respondidas={tela.respondidas} />
      <Anexadas reunioes={anexadas} />
      {tela.ultimoAviso && (
        <div className="pc-preciso mb-4" role="status">
          <span className="pc-icone" aria-hidden>
            !
          </span>
          <div>
            <small>O que preciso de você</small>
            {tela.ultimoAviso}
          </div>
        </div>
      )}
      {p ? (
        <>
          <h2 className="mb-3.5 text-lg font-semibold leading-snug">{p.texto}</h2>
          <div className="pc-preciso mb-4">
            <span className="pc-icone" aria-hidden>
              ?
            </span>
            <div>
              <small>O que preciso de você</small>
              Escolher uma opção ou responder com as suas palavras.
            </div>
          </div>
          {p.pergunta.contexto && <p className="mb-4 text-text-secondary">{p.pergunta.contexto}</p>}
          <form action={responder} className="grid gap-2.5 md:grid-cols-3">
            <input type="hidden" name="demandaId" value={demandaId} />
            {/* quem só lê vê as opções, sem poder escolher */}
            {p.pergunta.opcoes.map((o, i) => (
              <button
                key={i}
                type="submit"
                name="opcao"
                value={o.rotulo}
                disabled={enviando || !podeAgir || tela.encerrada}
                className="pc-opcao"
                data-recomendada={o.recomendada || undefined}
              >
                {o.recomendada && <span className="pc-recomendada">Recomendada</span>}
                <strong>{o.rotulo}</strong>
                {o.consequencia && <span>{o.consequencia}</span>}
              </button>
            ))}
          </form>
        </>
      ) : tela.passo === 'aprovar' ? (
        <>
          <h2 className="mb-2 text-lg font-semibold">Está tudo decidido.</h2>
          <p className="mb-2 text-text-secondary">
            O plano ao lado é o que a Fábrica vai fazer. Se aprovar, ela começa agora e só volta a
            chamar você se algo sair do que está aqui.
          </p>
        </>
      ) : tela.passo === 'aprovado' ? (
        <h2 className="mb-2 text-lg font-semibold">Plano aprovado. A Fábrica está trabalhando.</h2>
      ) : (
        !tela.pensando &&
        !tela.avisoQuePara && (
          <p className="text-text-secondary">A Fábrica vai continuar em instantes.</p>
        )
      )}
      {tela.pensando && <Pensando parado={parado} atualizar={atualizar} />}
      {podeAgir &&
        !tela.encerrada &&
        (tela.passo === 'aprovado' || tela.pensando || p || tela.aprovar || tela.ultimoAviso) && (
          <form action={responder} className="relative mt-3.5 grid gap-2">
            <input type="hidden" name="demandaId" value={demandaId} />
            {anexo && (
              <div className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="fonteId" value={anexo.id} />
                <span className="pc-selo">
                  <b aria-hidden>▶</b> {anexo.titulo} · {detalheDaReuniao(anexo)}
                  <button
                    type="button"
                    className="ml-1 text-text-tertiary hover:text-text-primary"
                    aria-label={`Tirar a reunião ${anexo.titulo}`}
                    onClick={() => setAnexo(null)}
                  >
                    ×
                  </button>
                </span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {reunioes !== null && (
                <button
                  type="button"
                  className="pc-botao shrink-0"
                  aria-expanded={escolhendo}
                  onClick={() => setEscolhendo((a) => !a)}
                >
                  ＋ Reunião
                </button>
              )}
              <label className="sr-only" htmlFor="pc-texto">
                {p ? 'Sua resposta' : 'Pedir ajuste'}
              </label>
              <input
                id="pc-texto"
                name="texto"
                required={anexo === null}
                maxLength={4000}
                className="pc-campo basis-48"
                placeholder={
                  anexo
                    ? 'Diga o que olhar na reunião (opcional)'
                    : p
                      ? reunioes !== null
                        ? 'Responda ou anexe uma reunião'
                        : 'Ou responda com as suas palavras'
                      : 'Quer mudar alguma coisa? Escreva aqui'
                }
              />
              <button type="submit" className="pc-botao" disabled={enviando}>
                {p || anexo ? 'Enviar' : 'Pedir ajuste'}
              </button>
            </div>
            {escolhendo && reunioes !== null && (
              <SeletorDeReuniao
                reunioes={reunioes}
                onFechar={fechar}
                onEscolher={(r) => {
                  setAnexo(r)
                  setEscolhendo(false)
                }}
              />
            )}
          </form>
        )}
      <Mensagem estado={estado} />
    </section>
  )
}

function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="mb-3.5">
      <small className="pc-rotulo">{titulo}</small>
      {children}
    </div>
  )
}

function Plano({
  demandaId,
  tela,
  podeAgir,
  fontes,
}: PropsDaParte & { fontes: readonly FonteUsadaNoPlano[] }) {
  const [estado, aprovar, aprovando] = useActionState(aprovarVersaoAction, {})
  const plano = tela.plano
  return (
    <section className="pc-cartao" aria-label="Plano">
      <div className="mb-3.5 flex items-center justify-between">
        <h2 className="text-base font-semibold">
          {plano?.rascunho !== false ? 'Plano em construção' : 'Plano'}
        </h2>
        <span className="text-xs text-text-tertiary">
          {plano && plano.numero > 0
            ? plano.rascunho
              ? `rascunho · versão ${plano.numero}`
              : `versão ${plano.numero}`
            : 'rascunho'}
        </span>
      </div>
      {!plano ? (
        <p className="text-text-tertiary italic">O plano aparece aqui conforme você responde.</p>
      ) : (
        <>
          {plano.objetivo && <p className="mb-4 text-base font-semibold">{plano.objetivo}</p>}
          {plano.numeros && (
            <div className="mb-3.5 grid grid-cols-3 gap-2">
              <div className="pc-numero">
                <b>{plano.numeros.etapas}</b>
                <span>etapas</span>
              </div>
              <div className="pc-numero">
                <b>{plano.numeros.horas !== null ? `~${plano.numeros.horas} h` : '—'}</b>
                <span>de trabalho</span>
              </div>
              <div className="pc-numero">
                <b>{plano.numeros.cota ? (COTA[plano.numeros.cota] ?? plano.numeros.cota) : '—'}</b>
                <span>uso da cota</span>
              </div>
            </div>
          )}
          {plano.etapas.length > 0 && (
            <Bloco titulo="Como vai ser feito">
              <ol className="flex flex-wrap items-center gap-1.5">
                {plano.etapas.map((e, i) => (
                  <li key={i} className="flex items-center gap-1.5">
                    {i > 0 && (
                      <span aria-hidden className="text-text-tertiary">
                        →
                      </span>
                    )}
                    <span className="pc-etapa" data-tela={e.tela || undefined}>
                      {e.chave}
                    </span>
                  </li>
                ))}
              </ol>
            </Bloco>
          )}
          {(plano.entregas.length > 0 || plano.dependeDaResposta) && (
            <Bloco titulo="O que vai ser entregue">
              <ul className="list-disc pl-5 text-text-secondary">
                {plano.entregas.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
                {plano.dependeDaResposta && (
                  <li className="text-text-tertiary italic">… depende da sua resposta ao lado</li>
                )}
              </ul>
            </Bloco>
          )}
          <FontesUsadas fontes={fontes} />
          {plano.foraDoEscopo.length > 0 && (
            <Bloco titulo="Fica de fora">
              <ul className="list-disc pl-5 text-text-tertiary">
                {plano.foraDoEscopo.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </Bloco>
          )}
          {plano.riscos.length > 0 && (
            <Bloco titulo="Riscos">
              {plano.riscos.map((r, i) => (
                <p key={i} className="pc-risco">
                  <span aria-hidden>⚠</span> {r}
                </p>
              ))}
            </Bloco>
          )}
          {plano.problemas.length > 0 && (
            <Bloco titulo="A conferência automática apontou">
              {plano.problemas.map((r, i) => (
                <p key={i} className="pc-risco">
                  {r}
                </p>
              ))}
            </Bloco>
          )}
          {plano.critica === 'aprovada' ? (
            <div className="pc-critica" data-estado="ok">
              <span className="pc-icone" aria-hidden>
                ✓
              </span>
              <div>
                <b>Crítica independente aprovou</b>
                {plano.achados.length > 0 && (
                  <ul className="text-xs text-text-secondary">
                    {plano.achados.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : plano.critica === 'ajustar' ? (
            <div className="pc-critica" data-estado="ajustar">
              <div>
                <b>O crítico pediu ajustes</b>
                <ul className="text-xs text-text-secondary">
                  {plano.achados.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <div className="pc-critica" data-estado="espera">
              A crítica independente roda quando o plano estiver completo.
            </div>
          )}
        </>
      )}
      {podeAgir && tela.aprovar && (
        <form action={aprovar}>
          <input type="hidden" name="demandaId" value={demandaId} />
          <input type="hidden" name="revisaoId" value={tela.aprovar.revisaoId} />
          <input type="hidden" name="hash" value={tela.aprovar.hash} />
          <button type="submit" className="pc-botao w-full" data-principal disabled={aprovando}>
            {tela.mudou
              ? `Aprovar a versão ${tela.aprovar.numero}`
              : 'Aprovar esta versão e começar'}
          </button>
          <p className="mt-2 text-xs text-text-tertiary">
            Aprova exatamente a versão {tela.aprovar.numero}. Sem clique, nada começa.
          </p>
        </form>
      )}
      <Mensagem estado={estado} />
    </section>
  )
}

function Mudou({
  demandaId,
  mudou,
  aprovarVersao,
  podeAgir,
}: {
  demandaId: string
  mudou: NonNullable<Tela['mudou']>
  aprovarVersao: Tela['aprovar']
  podeAgir: boolean
}) {
  const [estado, aprovar, aprovando] = useActionState(aprovarVersaoAction, {})
  return (
    <section className="pc-aviso mb-4" aria-label="O plano mudou">
      <span className="pc-icone" aria-hidden>
        !
      </span>
      <div className="min-w-0">
        <h2 className="text-base font-semibold">
          O plano mudou: a Fábrica parou até você aprovar a versão {mudou.nova}
        </h2>
        <p className="text-text-secondary">
          Você aprovou a versão {mudou.aprovada}. A mudança mexe no que você aprovou.
        </p>
        {(mudou.saiu.length > 0 || mudou.entrou.length > 0) && (
          <ul className="mt-3 grid gap-1.5" aria-label="O que mudou">
            {mudou.saiu.map((l, i) => (
              <li key={`saiu-${i}`} className="pc-diff" data-tipo="saiu">
                <span className="sr-only">Saiu: </span>
                {l}
              </li>
            ))}
            {mudou.entrou.map((l, i) => (
              <li key={`entrou-${i}`} className="pc-diff" data-tipo="entrou">
                <span className="sr-only">Entrou: </span>
                {l}
              </li>
            ))}
          </ul>
        )}
        <Mensagem estado={estado} />
      </div>
      {podeAgir && aprovarVersao && (
        <form action={aprovar} className="ml-auto flex-none self-center">
          <input type="hidden" name="demandaId" value={demandaId} />
          <input type="hidden" name="revisaoId" value={aprovarVersao.revisaoId} />
          <input type="hidden" name="hash" value={aprovarVersao.hash} />
          <button type="submit" className="pc-botao" data-principal disabled={aprovando}>
            Aprovar a versão {aprovarVersao.numero}
          </button>
        </form>
      )}
    </section>
  )
}

export function PlanejarComigo({
  demanda,
  tela,
  podeAgir,
  mudanca = null,
  anexadas = [],
  reunioes = null,
  fontesUsadas = [],
}: Omit<TelaDoPlanejamento, 'anexadas'> & {
  podeAgir: boolean
  mudanca?: MudancaNaTela | null
  /** Ids das reuniões anexadas na conversa (K2). */
  anexadas?: readonly string[]
  /** Reuniões do projeto para anexar; `null` sem o módulo do conhecimento. */
  reunioes?: readonly ReuniaoNaLista[] | null
  /** As fontes que o plano citou, prontas para tocar. */
  fontesUsadas?: readonly FonteUsadaNoPlano[]
}) {
  const router = useRouter()
  // no celular, quando é hora de aprovar, abre direto no plano (onde fica o botão)
  const [aba, setAba] = useState<'conversa' | 'plano'>(
    tela.passo === 'aprovar' ? 'plano' : 'conversa',
  )
  const [tentativas, setTentativas] = useState(0)
  const parado = tentativas >= MAX_ATUALIZACOES
  useEffect(() => {
    if (!tela.pensando || parado) return
    const t = setInterval(() => {
      // aba escondida não consome o servidor
      if (document.hidden) return
      // turno rodando é trabalho de verdade (pode passar de 10 min): só conta a espera sem turno
      if (!tela.trabalhando) setTentativas((n) => n + 1)
      router.refresh()
    }, ATUALIZAR_A_CADA_MS)
    return () => clearInterval(t)
  }, [tela.pensando, tela.trabalhando, parado, router])
  // cada mudança de estado recomeça a contagem
  const chave = `${tela.passo}:${tela.respondidas.length}:${tela.plano?.numero ?? ''}:${tela.pensando}`
  const [chaveVista, setChaveVista] = useState(chave)
  if (chave !== chaveVista) {
    setChaveVista(chave)
    setTentativas(0)
    // chegou a hora de aprovar enquanto o dono esperava: no celular, mostra o plano
    if (tela.passo === 'aprovar') setAba('plano')
  }
  const atualizar = () => {
    setTentativas(0)
    router.refresh()
  }

  return (
    <div>
      <header className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div>
          <h1 className="text-xl font-semibold">{demanda.titulo}</h1>
          <span className="text-xs text-text-tertiary">{demanda.projeto} · Planejar comigo</span>
        </div>
        <div className="md:ml-auto">
          <Trilha passo={tela.passo} />
        </div>
      </header>
      {mudanca && (
        <div className="mb-4">
          <OndeEntraAMudanca demandaId={demanda.id} mudanca={mudanca} podeAgir={podeAgir} />
        </div>
      )}
      {/* o "onde entra" da mesma versão já diz o que mudou e tem o botão de aprovar */}
      {tela.mudou && mudanca?.numero !== tela.mudou.nova && (
        <Mudou
          demandaId={demanda.id}
          mudou={tela.mudou}
          aprovarVersao={tela.aprovar}
          podeAgir={podeAgir}
        />
      )}
      <div className="mb-3.5 flex gap-1.5 md:hidden" role="group" aria-label="Mostrar">
        {(['conversa', 'plano'] as const).map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={aba === a}
            className="pc-aba"
            onClick={() => setAba(a)}
          >
            {a === 'conversa'
              ? 'Conversa'
              : tela.plano?.rascunho === false
                ? 'Plano'
                : 'Plano (rascunho)'}
          </button>
        ))}
      </div>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className={aba === 'conversa' ? '' : 'max-md:hidden'}>
          <Conversa
            demandaId={demanda.id}
            tela={tela}
            podeAgir={podeAgir}
            parado={parado}
            atualizar={atualizar}
            reunioes={reunioes}
            anexadas={(reunioes ?? []).filter((r) => anexadas.includes(r.id))}
          />
        </div>
        <div className={aba === 'plano' ? '' : 'max-md:hidden'}>
          <Plano demandaId={demanda.id} tela={tela} podeAgir={podeAgir} fontes={fontesUsadas} />
        </div>
      </div>
    </div>
  )
}
