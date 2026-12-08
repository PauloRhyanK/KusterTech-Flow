'use client'

import { useRouter } from 'next/navigation'
import { useActionState, useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  AppWindow,
  BookOpen,
  Globe,
  LayoutTemplate,
  Paperclip,
  Scale,
  SendHorizontal,
  Square,
  Workflow,
} from 'lucide-react'
import {
  anexarReuniaoAction,
  liberarWebAction,
  pedirCriticaAction,
  responderAction,
  type EstadoDaConversa,
} from '@/app/(app)/estudio/[ideiaId]/actions'
import {
  ACEITOS,
  AnexoPendente,
  ehGravacao,
  enviarAnexo,
  enviarPacote,
  IMAGEM_RECUSADA,
  lerDuracao,
  ListaDoQueNaoEntrou,
  mimeDoArquivo,
  vaiParaPacote,
  type Anexo,
} from '@/app/(app)/estudio/_componentes/anexo'
import { SeletorDeReuniao, type ReuniaoNaLista } from '@/lib/ui/anexar-reuniao'
import { GravadorDeAudio } from '@/lib/ui/gravador-de-audio'
import { cn } from '@/lib/utils'
import type { ModoDaFerramenta, NomeDaFerramenta } from '@/modules/estudio/model'
import type { NaoEntrou } from '@/modules/estudio/pacote'
import type { TelaDaConversa } from '@/modules/estudio/queries'
import { ChamarEspecialista } from './folha-do-especialista'

const ICONE =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-compacto border border-border text-text-secondary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50'
/** No automático, os chips de desenho só começam a mensagem. */
const COMECOS = { diagrama: 'Desenhe um diagrama de ', tela: 'Desenhe a tela ' } as const
/** Com a web liberada (E17), os chips de pesquisa e navegador também só começam a mensagem. */
const PESQUISA = 'Pesquise na web: '
const comecoDoSite = (site: string | null) => (site ? `Abra o site ${site} e ` : 'Abra o site ')
const DESENHOS = 'diagramas_e_telas' satisfies NomeDaFerramenta

const CHIP =
  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'

export interface PropsDoCompositor {
  ideiaId: string
  ferramentasManuais: { nome: NomeDaFerramenta; rotulo: string }[]
  /** Modo de "Diagramas e Canvas": chips Diagrama e Desenhar tela (E9). */
  desenhos: ModoDaFerramenta
  webLiberada: boolean
  /**
   * Parceiro Codex ou Antigravity (E22): com a web liberada, o texto "Pesquisa só com Claude" no lugar dos chips;
   * sem ela, "Liberar pesquisa e navegador" desabilitado com o mesmo motivo.
   */
  pesquisaSoComClaude?: boolean
  /** Ideia consolidada ou arquivada: só leitura. */
  fechada: boolean
  /** Reuniões do projeto da ideia (E16); `null` sem projeto: o clipe só anexa arquivo ou áudio. */
  reunioes?: readonly ReuniaoNaLista[] | null
  /** O endereço do projeto da ideia (produção, se houver), para o chip "Abrir site" (E17). */
  siteDoProjeto?: string | null
  /** A folha "Chamar especialista" (E12); sem ela, o chip não aparece. */
  especialistas?: TelaDaConversa['especialistas'] | null
  /** A resposta em curso da sessão ao vivo: o Parar ao lado do Enviar; o envio continua liberado. */
  respostaAoVivo?: { iniciadaEm: string; semSinal: boolean } | null
}

/** "Parar" da sessão ao vivo: o atendente interrompe o passo atual (a sessão continua aberta). */
function Parar({ ideiaId }: { ideiaId: string }) {
  const [parando, setParando] = useState(false)
  const [erro, setErro] = useState(false)
  const parar = async () => {
    setParando(true)
    setErro(false)
    try {
      const r = await fetch(`/api/estudio/ideias/${ideiaId}/parar`, { method: 'POST' })
      if (!r.ok) throw new Error(String(r.status))
    } catch {
      setErro(true)
      setParando(false)
    }
  }
  return (
    <button
      type="button"
      onClick={() => void parar()}
      disabled={parando}
      title={erro ? 'Não foi possível parar. Tente de novo.' : undefined}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-compacto border border-erro/45 max-sm:w-9 max-sm:justify-center max-sm:px-0 bg-erro/15 px-3 text-[13px] font-semibold text-erro transition-colors hover:bg-erro/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60"
    >
      <Square aria-hidden="true" className="size-2.5 fill-current" />
      {/* no celular, só o quadrado: o texto fica para o leitor de tela */}
      <span className="sr-only sm:not-sr-only">{parando ? 'Parando…' : 'Parar'}</span>
    </button>
  )
}

const ITEM_DO_MENU =
  'flex w-full items-center rounded-compacto px-3 py-2 text-left text-sm text-text-primary hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'

/** O clipe (E16): "Arquivo ou áudio" e, com projeto, "Reunião do projeto" (o seletor do K2). */
function Clipe({
  ideiaId,
  reunioes,
  desabilitado,
  aoArquivo,
  aoErro,
}: {
  ideiaId: string
  reunioes: readonly ReuniaoNaLista[] | null
  desabilitado: boolean
  aoArquivo: () => void
  aoErro: (erro: string | null) => void
}) {
  const router = useRouter()
  const [menu, setMenu] = useState(false)
  const [escolhendo, setEscolhendo] = useState(false)
  const [anexando, setAnexando] = useState(false)
  const fechar = useCallback(() => setEscolhendo(false), [])
  const caixa = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false)
    // tocar fora fecha o menu
    const fora = (e: PointerEvent) => {
      if (!caixa.current?.contains(e.target as Node)) setMenu(false)
    }
    window.addEventListener('keydown', tecla)
    window.addEventListener('pointerdown', fora)
    return () => {
      window.removeEventListener('keydown', tecla)
      window.removeEventListener('pointerdown', fora)
    }
  }, [menu])

  const anexar = async (r: ReuniaoNaLista) => {
    setEscolhendo(false)
    setAnexando(true)
    const form = new FormData()
    form.set('ideiaId', ideiaId)
    form.set('fonteId', r.id)
    try {
      const estado = await anexarReuniaoAction({}, form)
      aoErro(estado.erro ?? null)
      if (!estado.erro) router.refresh()
    } catch {
      aoErro('Não foi possível anexar a reunião. Tente de novo.')
    } finally {
      // a falha de rede não deixa o clipe desligado
      setAnexando(false)
    }
  }

  return (
    <div ref={caixa} className="relative shrink-0">
      <button
        type="button"
        disabled={desabilitado || anexando}
        onClick={() => setMenu((m) => !m)}
        aria-label="Anexar"
        aria-haspopup="menu"
        aria-expanded={menu}
        title="Anexar"
        className={ICONE}
      >
        <Paperclip aria-hidden="true" className="size-4" />
      </button>
      {menu ? (
        <div
          role="menu"
          aria-label="Anexar"
          className="absolute bottom-full left-0 z-40 mb-2 w-56 rounded-[12px] border border-border bg-surface p-1.5 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            className={ITEM_DO_MENU}
            onClick={() => {
              setMenu(false)
              aoArquivo()
            }}
          >
            Arquivo ou áudio
          </button>
          {reunioes !== null ? (
            <button
              type="button"
              role="menuitem"
              className={ITEM_DO_MENU}
              onClick={() => {
                setMenu(false)
                setEscolhendo(true)
              }}
            >
              Reunião do projeto
            </button>
          ) : null}
        </div>
      ) : null}
      {escolhendo && reunioes !== null ? (
        <SeletorDeReuniao
          reunioes={reunioes}
          onFechar={fechar}
          onEscolher={(r) => void anexar(r)}
        />
      ) : null}
    </div>
  )
}

/** "Pedir crítica" (E15b): com plano mestre, a action leva à tela 7; sem ele, o crítico entra na fila. */
function PedirCritica({ ideiaId }: { ideiaId: string }) {
  const [estado, acao, enviando] = useActionState(pedirCriticaAction, {})
  const router = useRouter()
  useEffect(() => {
    if (estado.destino === 'critica') router.push(`/estudio/${ideiaId}/critica`)
  }, [estado.destino, estado.enviadoEm, ideiaId, router])
  return (
    <form action={acao} className="contents">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <button
        type="submit"
        disabled={enviando}
        className={cn(CHIP, 'border-border text-text-secondary hover:bg-surface-subtle')}
      >
        <Scale aria-hidden="true" className="size-3.5" />
        Pedir crítica
      </button>
      {estado.erro ? (
        <span role="alert" className="text-xs text-erro">
          {estado.erro}
        </span>
      ) : null}
    </form>
  )
}

function LiberarWeb({ ideiaId, soComClaude }: { ideiaId: string; soComClaude: boolean }) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(liberarWebAction, {})
  return (
    <form action={acao} className="contents">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <button
        type="submit"
        disabled={enviando || soComClaude}
        aria-describedby={soComClaude ? `so-com-claude-${ideiaId}` : undefined}
        title={
          soComClaude
            ? 'Pesquisa só com Claude'
            : 'O parceiro passa a poder pesquisar na web e abrir sites nesta ideia.'
        }
        className={cn(CHIP, 'border-border text-text-secondary hover:bg-surface-subtle')}
      >
        <Globe aria-hidden="true" className="size-3.5" />
        Liberar pesquisa e navegador
      </button>
      {soComClaude ? (
        <span id={`so-com-claude-${ideiaId}`} className="text-xs text-text-secondary">
          Pesquisa só com Claude
        </span>
      ) : null}
      {estado.erro ? (
        <span role="alert" className="text-xs text-erro">
          {estado.erro}
        </span>
      ) : null}
    </form>
  )
}

export function Compositor({
  ideiaId,
  ferramentasManuais,
  desenhos,
  webLiberada,
  pesquisaSoComClaude = false,
  fechada,
  reunioes = null,
  siteDoProjeto = null,
  especialistas = null,
  respostaAoVivo = null,
}: PropsDoCompositor) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(responderAction, {})
  const [pedidas, setPedidas] = useState<NomeDaFerramenta[]>([])
  const [enviadoVisto, setEnviadoVisto] = useState(estado.enviadoEm)
  const router = useRouter()
  const seletor = useRef<HTMLInputElement>(null)
  const caixa = useRef<HTMLTextAreaElement>(null)
  const idDoConsentimento = useId()
  const [anexo, setAnexo] = useState<Anexo | null>(null)
  const [consentimento, setConsentimento] = useState('')
  const [erroDoAnexo, setErroDoAnexo] = useState<string | null>(null)
  const [enviandoAnexo, setEnviandoAnexo] = useState(false)
  const [foraDoPacote, setForaDoPacote] = useState<NaoEntrou[]>([])
  // depois de um envio que deu certo, os chips voltam a desmarcados
  if (estado.enviadoEm !== enviadoVisto) {
    setEnviadoVisto(estado.enviadoEm)
    setPedidas([])
  }
  if (fechada) return null

  /** Envia o anexo como mensagem do dono; a conversa mostra "transcrevendo" até o texto chegar. */
  const enviar = async (a: Anexo) => {
    if (a.tipo === 'arquivo' && ehGravacao(a.mime) && consentimento.trim() === '') {
      setErroDoAnexo('Diga quem autorizou a gravação.')
      return
    }
    setErroDoAnexo(null)
    setForaDoPacote([])
    setEnviandoAnexo(true)
    let falha: string | null
    if (a.tipo === 'pacote') {
      const r = await enviarPacote(ideiaId, a.arquivos)
      falha = r.erro
      // com sucesso a conversa já mostra o que não entrou; aqui só quando nada foi criado
      if (r.erro !== null) setForaDoPacote(r.naoEntraram)
    } else {
      falha = await enviarAnexo(ideiaId, a, consentimento)
    }
    setEnviandoAnexo(false)
    if (falha !== null) {
      setErroDoAnexo(falha)
      return
    }
    setAnexo(null)
    setConsentimento('')
    router.refresh()
  }

  const escolherArquivos = async (fs: File[]) => {
    const f = fs[0]
    if (!f) return
    setErroDoAnexo(null)
    setForaDoPacote([])
    if (vaiParaPacote(fs)) {
      setAnexo({ tipo: 'pacote', arquivos: fs })
      return
    }
    const mime = mimeDoArquivo(f)
    if (mime.startsWith('image/')) {
      setErroDoAnexo(IMAGEM_RECUSADA)
      return
    }
    const duracaoSeg = ehGravacao(mime) ? await lerDuracao(f) : null
    setAnexo({ tipo: 'arquivo', arquivo: f, mime, duracaoSeg })
  }

  const alternar = (nome: NomeDaFerramenta) =>
    setPedidas((p) => (p.includes(nome) ? p.filter((n) => n !== nome) : [...p, nome]))

  /** Começa a mensagem com `comeco`, trocando o começo que outro chip tenha posto. */
  const comecar = (comeco: string) => {
    const t = caixa.current
    if (!t) return
    const comecos = [...Object.values(COMECOS), PESQUISA, comecoDoSite(siteDoProjeto)]
    const resto = comecos.reduce((v, c) => (v.startsWith(c) ? v.slice(c.length) : v), t.value)
    t.value = comeco + resto
    t.focus()
    t.setSelectionRange(t.value.length, t.value.length)
  }

  /** Manual: pede a ferramenta neste envio. Automático: começa a mensagem com o pedido de desenho. */
  const desenhar = (tipo: keyof typeof COMECOS) => {
    if (desenhos === 'manual') {
      alternar(DESENHOS)
      return
    }
    comecar(COMECOS[tipo])
  }
  const desenhoPedido = pedidas.includes(DESENHOS)
  const chipDeDesenho = (tipo: keyof typeof COMECOS, rotulo: string, Icone: typeof Workflow) => (
    <button
      type="button"
      aria-pressed={desenhos === 'manual' ? desenhoPedido : undefined}
      onClick={() => desenhar(tipo)}
      className={cn(
        CHIP,
        desenhos === 'manual' && desenhoPedido
          ? 'border-action-primary bg-surface-subtle font-semibold text-text-primary'
          : 'border-border text-text-secondary hover:bg-surface-subtle',
      )}
    >
      <Icone aria-hidden="true" className="size-3.5" />
      {rotulo}
    </button>
  )

  return (
    <div className="border-t border-border bg-surface px-4 pb-3 pt-2.5 sm:px-6">
      <form action={acao} key={estado.enviadoEm ?? 0}>
        <input type="hidden" name="ideiaId" value={ideiaId} />
        {pedidas.map((p) => (
          <input key={p} type="hidden" name="ferramentasPedidas" value={p} />
        ))}
        {anexo ? (
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5 rounded-padrao border border-border bg-surface-subtle">
            <AnexoPendente
              id={idDoConsentimento}
              anexo={anexo}
              consentimento={consentimento}
              aoMudarConsentimento={setConsentimento}
              aoTirar={() => {
                setAnexo(null)
                setErroDoAnexo(null)
              }}
            />
            <button
              type="button"
              disabled={enviandoAnexo}
              onClick={() => void enviar(anexo)}
              className="ml-auto mr-1.5 rounded-compacto bg-action-primary px-3 py-1.5 text-xs font-semibold text-action-foreground transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60"
            >
              {enviandoAnexo
                ? 'Enviando…'
                : anexo.tipo === 'pacote'
                  ? 'Enviar pacote'
                  : 'Enviar arquivo'}
            </button>
          </div>
        ) : null}
        <div className="flex items-end gap-1.5 rounded-amplo border border-border-strong bg-surface p-1.5">
          <input
            ref={seletor}
            type="file"
            accept={ACEITOS}
            multiple
            aria-label="Arquivo para anexar"
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              void escolherArquivos([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
          <Clipe
            ideiaId={ideiaId}
            reunioes={reunioes}
            desabilitado={enviandoAnexo}
            aoArquivo={() => seletor.current?.click()}
            aoErro={setErroDoAnexo}
          />
          <label htmlFor="estudio-mensagem" className="sr-only">
            Mensagem
          </label>
          <textarea
            ref={caixa}
            id="estudio-mensagem"
            name="texto"
            rows={1}
            required
            maxLength={20_000}
            placeholder={
              respostaAoVivo
                ? 'Escreva — ele recebe mesmo enquanto trabalha…'
                : 'Converse, peça opções, uma comparação…'
            }
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-[15px] text-text-primary placeholder:text-text-tertiary focus-visible:outline-none"
          />
          <GravadorDeAudio
            aoMensagem={(m) => setErroDoAnexo(m.texto)}
            desabilitado={enviandoAnexo}
            aoTerminar={(a) => void enviar({ tipo: 'gravacao', ...a })}
          />
          {respostaAoVivo ? <Parar key={respostaAoVivo.iniciadaEm} ideiaId={ideiaId} /> : null}
          <button
            type="submit"
            aria-label="Enviar"
            disabled={enviando}
            className={cn(
              ICONE,
              'border-action-primary bg-action-primary text-action-foreground hover:bg-action-hover',
            )}
          >
            <SendHorizontal aria-hidden="true" className="size-4" />
          </button>
        </div>
        {respostaAoVivo && !respostaAoVivo.semSinal ? (
          <p className="mt-1.5 text-xs text-text-tertiary">
            Ele está trabalhando. O que você escrever entra na conversa agora, sem esperar ele
            terminar.
          </p>
        ) : null}
        {erroDoAnexo || estado.erro ? (
          <p role="alert" className="mt-1.5 text-sm text-erro">
            {erroDoAnexo ?? estado.erro}
          </p>
        ) : null}
        {foraDoPacote.length > 0 ? (
          <div role="status" className="mt-1.5 text-xs text-text-secondary">
            Não entraram:
            <ListaDoQueNaoEntrou naoEntraram={foraDoPacote} />
          </div>
        ) : null}
        {enviandoAnexo && anexo === null ? (
          <p role="status" className="mt-1.5 text-xs text-text-secondary">
            Enviando o áudio…
          </p>
        ) : null}
      </form>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {desenhos !== 'nao' ? (
          <>
            {chipDeDesenho('diagrama', 'Diagrama', Workflow)}
            {chipDeDesenho('tela', 'Desenhar tela', LayoutTemplate)}
          </>
        ) : null}
        {especialistas ? (
          <ChamarEspecialista ideiaId={ideiaId} especialistas={especialistas} />
        ) : null}
        {ferramentasManuais
          .filter((f) => f.nome !== DESENHOS)
          .map((f) => {
            const marcada = pedidas.includes(f.nome)
            return (
              <button
                key={f.nome}
                type="button"
                aria-pressed={marcada}
                onClick={() => alternar(f.nome)}
                className={cn(
                  CHIP,
                  marcada
                    ? 'border-action-primary bg-surface-subtle font-semibold text-text-primary'
                    : 'border-border text-text-secondary hover:bg-surface-subtle',
                )}
              >
                <BookOpen aria-hidden="true" className="size-3.5" />
                {f.rotulo}
              </button>
            )
          })}
        {webLiberada && pesquisaSoComClaude ? (
          <span className={cn(CHIP, 'border-border text-text-secondary')}>
            <Globe aria-hidden="true" className="size-3.5" />
            Pesquisa só com Claude
          </span>
        ) : webLiberada ? (
          <>
            {/* no celular os chips somem (tela 3: só no computador); fica o aviso de que está liberada */}
            <span className={cn(CHIP, 'border-border text-text-secondary lg:hidden')}>
              <Globe aria-hidden="true" className="size-3.5" />
              Pesquisa liberada
            </span>
            <button
              type="button"
              onClick={() => comecar(PESQUISA)}
              className={cn(
                CHIP,
                'hidden border-border text-text-secondary hover:bg-surface-subtle lg:inline-flex',
              )}
            >
              <Globe aria-hidden="true" className="size-3.5" />
              Pesquisar na web
            </button>
            <button
              type="button"
              onClick={() => comecar(comecoDoSite(siteDoProjeto))}
              className={cn(
                CHIP,
                'hidden border-border text-text-secondary hover:bg-surface-subtle lg:inline-flex',
              )}
            >
              <AppWindow aria-hidden="true" className="size-3.5" />
              Abrir site
            </button>
          </>
        ) : (
          <LiberarWeb ideiaId={ideiaId} soComClaude={pesquisaSoComClaude} />
        )}
        {especialistas ? <PedirCritica ideiaId={ideiaId} /> : null}
      </div>
    </div>
  )
}
