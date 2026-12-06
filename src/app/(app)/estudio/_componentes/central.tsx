'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useActionState, useId, useRef, useState, type FormEvent } from 'react'
import {
  ArrowUp,
  ChevronRight,
  FileText,
  Lightbulb,
  Lock,
  type LucideIcon,
  Paperclip,
  Plus,
  Users,
  Zap,
} from 'lucide-react'
import { criarIdeiaAction, type EstadoDaCentral } from '@/app/(app)/estudio/actions'
import { BadgeDeEstado, type TomDeEstado } from '@/lib/ui/badge-de-estado'
import { EstadoVazio } from '@/lib/ui/estado-vazio'
import { GravadorDeAudio } from '@/lib/ui/gravador-de-audio'
import {
  ehOrigem,
  ROTULO_DA_ORIGEM,
  type EstadoDaIdeia,
  type Origem,
} from '@/modules/estudio/model'
import type { DemandaNoPainel } from '@/modules/estudio/painel-queries'
import {
  ACEITOS,
  AnexoPendente,
  ehGravacao,
  enviarAnexo,
  enviarPacote,
  IMAGEM_RECUSADA,
  ListaDoQueNaoEntrou,
  lerDuracao,
  mimeDoArquivo,
  type Anexo,
  vaiParaPacote,
} from './anexo'
import type { NaoEntrou } from '@/modules/estudio/pacote'

export interface IdeiaDaCentral {
  id: string
  titulo: string
  origem: string
  estado: EstadoDaIdeia
  projeto: string | null
  /** Já no rótulo da tela ("Claude · Opus"). */
  parceiro: string
  selo: { texto: string; tom: TomDeEstado }
  linha: string
  /** "há 10 min". */
  ha: string
  demandaTitulo?: string | null
}

const COMECOS: readonly { origem: Origem; rotulo: string; descricao: string; icone: LucideIcon }[] =
  [
    {
      origem: 'ideia',
      rotulo: 'Ideia solta',
      descricao: 'Explorar sem compromisso',
      icone: Lightbulb,
    },
    {
      origem: 'projeto_novo',
      rotulo: 'Projeto novo',
      descricao: 'Do zero, com Canvas',
      icone: Plus,
    },
    {
      origem: 'evolucao',
      rotulo: 'Evoluir um projeto',
      descricao: 'O parceiro lê o que já existe',
      icone: ArrowUp,
    },
    {
      origem: 'reuniao',
      rotulo: 'Reunião ou áudio',
      descricao: 'Vira transcrição e decisões',
      icone: Users,
    },
    {
      origem: 'documento',
      rotulo: 'Documento',
      descricao: 'PDF, texto ou planilha',
      icone: FileText,
    },
  ]

const CLASSE_COMECO =
  'flex items-start gap-2.5 rounded-padrao border border-border bg-surface px-3.5 py-3 text-left transition-colors hover:border-action-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring aria-pressed:border-action-primary aria-pressed:bg-surface-subtle'
const CLASSE_LINHA =
  'grid grid-cols-1 items-center gap-x-3.5 gap-y-1 rounded-padrao border border-border bg-surface px-3.5 py-3 transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:grid-cols-[minmax(0,1fr)_auto]'
const CLASSE_ICONE_BTN =
  'grid size-9 place-items-center rounded-compacto border border-border bg-surface-subtle text-text-secondary transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-60'

function Comeco({
  rotulo,
  descricao,
  icone: Icone,
}: {
  rotulo: string
  descricao: string
  icone: LucideIcon
}) {
  return (
    <>
      <Icone
        size={18}
        strokeWidth={1.75}
        aria-hidden="true"
        className="mt-0.5 shrink-0 text-context-active"
      />
      <span className="min-w-0">
        <strong className="block text-[13px] font-semibold text-text-primary">{rotulo}</strong>
        <span className="hidden text-xs text-text-secondary sm:block">{descricao}</span>
      </span>
    </>
  )
}

function origemDaIdeia(i: IdeiaDaCentral): string {
  const origem = ehOrigem(i.origem) ? ROTULO_DA_ORIGEM[i.origem] : i.origem
  return `${origem} · ${i.projeto ?? 'sem projeto ainda'}`
}

export function Central({
  ideias,
  demandas,
}: {
  ideias: IdeiaDaCentral[]
  demandas: DemandaNoPainel[]
}) {
  const [estado, acao, enviando] = useActionState<EstadoDaCentral, FormData>(criarIdeiaAction, {})
  const [origem, setOrigem] = useState<Origem>('ideia')
  const caixa = useRef<HTMLTextAreaElement>(null)
  const seletor = useRef<HTMLInputElement>(null)
  const router = useRouter()
  const idDoConsentimento = useId()
  const [anexo, setAnexo] = useState<Anexo | null>(null)
  const [consentimento, setConsentimento] = useState('')
  const [erroDoAnexo, setErroDoAnexo] = useState<string | null>(null)
  // o que o servidor recusou num pacote que não entrou (mostrado com o erro)
  const [foraDoPacote, setForaDoPacote] = useState<NaoEntrou[]>([])
  const [enviandoAnexo, setEnviandoAnexo] = useState(false)
  // ideia já criada cujo anexo não subiu: tentar de novo só reenvia o arquivo
  const [ideiaCriada, setIdeiaCriada] = useState<string | null>(null)
  const ocupado = enviando || enviandoAnexo
  const erro = erroDoAnexo ?? estado.erro

  const escolherArquivos = async (fs: File[]) => {
    const f = fs[0]
    if (!f) return
    setErroDoAnexo(null)
    setForaDoPacote([])
    if (fs.every((x) => mimeDoArquivo(x).startsWith('image/'))) {
      setErroDoAnexo(IMAGEM_RECUSADA)
      return
    }
    // um .zip ou vários arquivos viram um pacote da ideia, como na conversa
    if (vaiParaPacote(fs)) {
      setAnexo({ tipo: 'pacote', arquivos: fs })
      return
    }
    const mime = mimeDoArquivo(f)
    const duracaoSeg = ehGravacao(mime) ? await lerDuracao(f) : null
    setAnexo({ tipo: 'arquivo', arquivo: f, mime, duracaoSeg })
  }

  /** Com anexo: cria a ideia (texto pode faltar), envia o arquivo e só então segue. */
  const comecarComAnexo = async (e: FormEvent<HTMLFormElement>) => {
    if (anexo === null) return
    e.preventDefault()
    if (anexo.tipo === 'arquivo' && ehGravacao(anexo.mime) && consentimento.trim() === '') {
      setErroDoAnexo('Diga quem autorizou a gravação.')
      return
    }
    setErroDoAnexo(null)
    setEnviandoAnexo(true)
    try {
      let ideiaId = ideiaCriada
      if (ideiaId === null) {
        const dados = new FormData(e.currentTarget)
        dados.set('comAnexo', '1')
        const r = await criarIdeiaAction({}, dados)
        if (!r.ideiaId) {
          setErroDoAnexo(r.erro ?? 'Não foi possível começar agora. Tente de novo.')
          return
        }
        ideiaId = r.ideiaId
        setIdeiaCriada(ideiaId)
      }
      let falha: string | null
      if (anexo.tipo === 'pacote') {
        const r = await enviarPacote(ideiaId, anexo.arquivos)
        falha = r.erro
        setForaDoPacote(r.erro === null ? [] : r.naoEntraram)
      } else {
        falha = await enviarAnexo(ideiaId, anexo, consentimento)
      }
      if (falha !== null) {
        setErroDoAnexo(falha)
        return
      }
      router.push(`/estudio/nova?ideia=${ideiaId}`)
    } finally {
      setEnviandoAnexo(false)
    }
  }

  const escolher = (o: Origem) => {
    setOrigem(o)
    caixa.current?.focus()
  }

  return (
    <div className="mx-auto max-w-[880px]">
      <h1 className="text-[21px] font-semibold text-text-primary sm:text-[26px]">
        O que vamos criar?
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        Comece do jeito que for mais fácil. Não precisa de projeto nem de demanda.
      </p>

      <form action={acao} onSubmit={comecarComAnexo} className="mt-[18px]">
        <input type="hidden" name="origem" value={origem} />
        <div className="rounded-amplo border border-border-strong bg-surface p-1.5 shadow-sm">
          <label htmlFor="estudio-ideia" className="sr-only">
            Sua ideia
          </label>
          <textarea
            id="estudio-ideia"
            ref={caixa}
            name="texto"
            placeholder="Conte a ideia do seu jeito. Pode colar texto, anexar arquivos ou gravar um áudio."
            className="min-h-[92px] w-full resize-y bg-transparent px-3.5 py-3 text-[15px] text-text-primary placeholder:text-text-tertiary focus-visible:outline-none"
          />
          {anexo ? (
            <AnexoPendente
              id={idDoConsentimento}
              anexo={anexo}
              consentimento={consentimento}
              aoMudarConsentimento={setConsentimento}
              aoTirar={() => {
                setAnexo(null)
                setErroDoAnexo(null)
                setForaDoPacote([])
              }}
            />
          ) : null}
          <div className="flex flex-wrap items-center gap-1.5 px-1.5 py-1">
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
            <button
              type="button"
              aria-label="Anexar"
              title="Anexar áudio, PDF ou texto"
              disabled={ocupado}
              onClick={() => seletor.current?.click()}
              className={CLASSE_ICONE_BTN}
            >
              <Paperclip size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <GravadorDeAudio
              aoMensagem={(m) => setErroDoAnexo(m.texto)}
              desabilitado={ocupado}
              aoTerminar={(a) => {
                setErroDoAnexo(null)
                setAnexo({ tipo: 'gravacao', ...a })
              }}
            />
            <span className="ml-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs text-text-secondary">
              <Lock size={12} strokeWidth={1.75} aria-hidden="true" />
              Claude · Opus · assistido
            </span>
            <button
              type="submit"
              disabled={ocupado}
              className="ml-auto inline-flex items-center gap-1.5 rounded-compacto bg-action-primary px-3.5 py-2 text-[13px] font-semibold text-action-foreground transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-60"
            >
              {enviandoAnexo ? 'Enviando…' : enviando ? 'Começando…' : 'Começar'}
              <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </div>
        {erro ? (
          <p role="alert" className="mt-2 text-sm text-erro">
            {erro}
          </p>
        ) : null}
        {erroDoAnexo !== null ? <ListaDoQueNaoEntrou naoEntraram={foraDoPacote} /> : null}
      </form>

      <div
        role="group"
        aria-label="Como começar"
        className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3"
      >
        {COMECOS.map((c) => (
          <button
            key={c.origem}
            type="button"
            aria-pressed={origem === c.origem}
            onClick={() => escolher(c.origem)}
            className={CLASSE_COMECO}
          >
            <Comeco rotulo={c.rotulo} descricao={c.descricao} icone={c.icone} />
          </button>
        ))}
        <Link href="/demandas/nova" className={CLASSE_COMECO}>
          <Comeco rotulo="Demanda rápida" descricao="Vai direto para a Fábrica" icone={Zap} />
        </Link>
      </div>

      <section aria-labelledby="estudio-conversas" className="mt-[22px]">
        <h2 id="estudio-conversas" className="text-base font-semibold text-text-primary">
          Conversas
        </h2>
        {ideias.length === 0 ? (
          <EstadoVazio
            tipo="nenhum-registro"
            titulo="Nenhuma ideia ainda."
            descricao="Comece pela caixa acima."
            className="mt-3"
          />
        ) : (
          <ul className="mt-3 grid gap-2">
            {ideias.map((i) => (
              <li key={i.id}>
                <Link
                  href={
                    i.estado === 'rascunho' ? `/estudio/nova?ideia=${i.id}` : `/estudio/${i.id}`
                  }
                  className={CLASSE_LINHA}
                >
                  <span className="min-w-0 truncate font-semibold text-text-primary">
                    {i.titulo}
                  </span>
                  <span className="flex flex-wrap gap-x-2.5 gap-y-1 text-xs text-text-secondary sm:col-start-1">
                    <span>{origemDaIdeia(i)}</span>
                    {i.demandaTitulo ? <span>{i.demandaTitulo}</span> : null}
                    <span>{i.linha}</span>
                    <span>{i.ha}</span>
                  </span>
                  <span className="flex items-center gap-2 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:flex-col sm:items-end sm:gap-1">
                    <BadgeDeEstado tom={i.selo.tom}>{i.selo.texto}</BadgeDeEstado>
                    <span className="text-xs text-text-tertiary">{i.parceiro}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="estudio-andamento" className="mt-[22px]">
        <h2 id="estudio-andamento" className="text-base font-semibold text-text-primary">
          Em andamento
        </h2>
        {demandas.length === 0 ? (
          <EstadoVazio
            tipo="nenhum-registro"
            titulo="Nada em andamento."
            descricao="As demandas aparecem aqui."
            className="mt-3"
          />
        ) : (
          <ul className="mt-3 grid gap-2">
            {demandas.map((d) => (
              <li key={d.id}>
                <Link href={`/estudio/demandas/${d.id}`} className={CLASSE_LINHA}>
                  <span className="min-w-0 truncate font-semibold text-text-primary">
                    {d.titulo}
                  </span>
                  <span className="text-xs text-text-secondary sm:col-start-1">{d.projeto}</span>
                  <span className="sm:col-start-2 sm:row-span-2 sm:row-start-1">
                    <BadgeDeEstado tom={d.situacao.tom}>{d.situacao.texto}</BadgeDeEstado>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
