'use client'

import {
  type ClipboardEvent,
  type DragEvent,
  useActionState,
  useEffect,
  useRef,
  useState,
} from 'react'
import { criarDemandaAction } from '@/app/(app)/demandas/nova/actions'
import { MensagensDeEstado } from '@/app/(app)/projetos/_componentes/mensagens-de-estado'
import { Button } from '@/components/ui/button'
import { descreverTamanho, juntarAnexos, MAXIMO_DE_ANEXOS } from '@/modules/demandas/anexos'
import { ROTULO_DO_NIVEL } from '@/modules/demandas/apresentacao'
import { CONTEUDOS_ACEITOS } from '@/modules/demandas/transicoes'
import { NIVEIS } from '@/modules/demandas/contrato'
import type { FormularioDeDemanda } from '@/modules/demandas/queries'
import {
  type ContaParaAFila,
  type GrupoDeModelos,
  opcoesDaFila,
} from '@/modules/fabrica-operacao/contas'
import { CampoDaFila } from './campo-da-fila'

export interface FormularioNovaDemandaProps {
  projetos: FormularioDeDemanda['projetos']
  /** Vindo do "Resolver": texto pronto e o projeto onde está o que falta. */
  inicial?: { titulo: string; descricao: string; projetoId: string; demandaId: string }
  /** Com o Estúdio ligado, "Planejar comigo" abre a conversa no Estúdio. */
  estudioAtivo?: boolean
  /** "Quem faz o trabalho" (P3e): só os modelos das contas ligadas; vazio, o campo não aparece. */
  modelos?: GrupoDeModelos[]
  /** As contas ligadas, com rótulo: a fila lista as do executor do modelo escolhido. */
  contasDaFila?: ContaParaAFila[]
  repositoriosPaperclip?: string[]
}

const CLASSE_CAMPO =
  'w-full rounded-compacto border border-border bg-surface px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface'
const CLASSE_ROTULO = 'block text-sm font-medium text-text-primary'
const CLASSE_PILULA =
  'cursor-pointer rounded-full border border-border-strong px-3.5 py-1.5 text-sm font-[550] text-text-primary has-[:checked]:border-text-primary has-[:checked]:bg-text-primary has-[:checked]:text-surface has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus-ring'

function Anexos({
  arquivos,
  erro,
  aoEscolher,
  aoRemover,
}: {
  arquivos: File[]
  erro: string | null
  aoEscolher: (novos: File[]) => void
  aoRemover: (indice: number) => void
}) {
  const seletor = useRef<HTMLInputElement>(null)
  const [arrastando, setArrastando] = useState(false)
  const cheio = arquivos.length >= MAXIMO_DE_ANEXOS

  const soltar = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setArrastando(false)
    aoEscolher(Array.from(e.dataTransfer.files))
  }

  return (
    <div className="space-y-2 pt-1">
      <div
        data-testid="zona-de-anexos"
        onDragOver={(e) => {
          e.preventDefault()
          setArrastando(true)
        }}
        onDragLeave={() => setArrastando(false)}
        onDrop={soltar}
        className={`flex flex-wrap items-center gap-3 rounded-compacto border border-dashed px-3 py-2.5 ${
          arrastando ? 'border-focus-ring bg-surface-subtle' : 'border-border-strong'
        }`}
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={cheio}
          onClick={() => seletor.current?.click()}
        >
          Anexar arquivo
        </Button>
        <span className="text-xs text-text-secondary">
          {cheio
            ? `Limite de ${MAXIMO_DE_ANEXOS} anexos.`
            : 'Ou arraste aqui, ou cole uma imagem nos detalhes. Imagem, áudio ou vídeo, até 3 de 10 MB.'}
        </span>
        <input
          ref={seletor}
          type="file"
          multiple
          aria-label="Anexos"
          accept={CONTEUDOS_ACEITOS.anexo.join(',')}
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            aoEscolher(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
      </div>

      {arquivos.length > 0 && (
        <ul className="space-y-1">
          {arquivos.map((a, i) => (
            <li
              key={`${a.name}-${a.size}-${i}`}
              className="flex items-center gap-2 rounded-compacto border border-border px-3 py-1.5 text-sm"
            >
              <span className="text-xs text-text-secondary">
                {a.type.startsWith('audio/') ? 'Áudio' : 'Imagem'}
              </span>
              <span className="min-w-0 flex-1 truncate text-text-primary">{a.name}</span>
              <span className="text-xs text-text-secondary">{descreverTamanho(a.size)}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remover ${a.name}`}
                onClick={() => aoRemover(i)}
              >
                Remover
              </Button>
            </li>
          ))}
        </ul>
      )}

      <p aria-live="polite" className={erro ? 'text-xs text-erro' : 'sr-only'}>
        {erro ?? ''}
      </p>
    </div>
  )
}

function Pilulas({
  legenda,
  nome,
  opcoes,
  valor,
  aoMudar,
  ajuda,
}: {
  legenda: string
  nome: string
  opcoes: readonly { valor: string; rotulo: string }[]
  valor: string
  aoMudar: (v: string) => void
  ajuda?: string | null
}) {
  return (
    <fieldset className="space-y-2">
      <legend className={CLASSE_ROTULO}>{legenda}</legend>
      <div className="flex flex-wrap gap-2">
        {opcoes.map((o) => (
          <label key={o.valor} className={CLASSE_PILULA}>
            <input
              type="radio"
              name={nome}
              value={o.valor}
              checked={valor === o.valor}
              onChange={() => aoMudar(o.valor)}
              className="sr-only"
            />
            {o.rotulo}
          </label>
        ))}
      </div>
      {ajuda ? <p className="text-xs text-text-secondary">{ajuda}</p> : null}
    </fieldset>
  )
}

export function FormularioNovaDemanda({
  projetos,
  inicial,
  estudioAtivo = false,
  modelos = [],
  contasDaFila = [],
  repositoriosPaperclip = [],
}: FormularioNovaDemandaProps) {
  const [estado, criar, criando] = useActionState(criarDemandaAction, {})
  // Projeto sem repositório não está na lista: aí o Paulo escolhe.
  const [projetoId, setProjetoId] = useState(() =>
    inicial
      ? (projetos.find((p) => p.id === inicial.projetoId)?.id ?? '')
      : (projetos[0]?.id ?? ''),
  )
  const [repositorioId, setRepositorioId] = useState('')
  const [erroDoRepositorio, setErroDoRepositorio] = useState(false)
  // Como o modelo: o React 19 limpa o formulário no fim de cada ação (também no aviso local) e o DOM
  // volta à primeira opção habilitada; devolve o valor do estado a cada renderização.
  const campoDoRepositorio = useRef<HTMLSelectElement>(null)
  const campoDoProjeto = useRef<HTMLSelectElement>(null)
  const restaurarRepositorioEProjeto = () => {
    const projetoDom = campoDoProjeto.current
    if (projetoDom && projetoDom.value !== projetoId) projetoDom.value = projetoId
    const repositorioDom = campoDoRepositorio.current
    if (repositorioDom && repositorioDom.value !== repositorioId) {
      repositorioDom.value = repositorioId
    }
  }
  useEffect(restaurarRepositorioEProjeto)
  const [nivelEscolhido, setNivelEscolhido] = useState<string | null>(null)
  const [temTela, setTemTela] = useState('sim')
  const [planejamentoPesado, setPlanejamentoPesado] = useState(false)
  // controlado: a escolha do modelo não some quando a ação volta com erro (P3e). O React 19 limpa o
  // formulário no fim da ação e não reescreve um <select> cujo valor não mudou: devolve depois de cada ação.
  const [modeloEscolhido, setModeloEscolhido] = useState('')
  const campoDoModelo = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (campoDoModelo.current) campoDoModelo.current.value = modeloEscolhido
  }, [estado, modeloEscolhido])
  // A fila só existe com um modelo escolhido: lista as contas do executor dele que têm o modelo.
  const [fila, setFila] = useState<string[]>([])
  const [tetos, setTetos] = useState<Record<string, string>>({})
  const [executor, modelo] = modeloEscolhido.split(':') as [string, string | undefined]
  const opcoesDeFila =
    modelo === undefined
      ? []
      : opcoesDaFila(contasDaFila, executor as ContaParaAFila['executor'], modelo)
  const escolherModelo = (valor: string) => {
    setModeloEscolhido(valor)
    // ao trocar de modelo, fica só o que ainda serve
    const [ex, mo] = valor.split(':')
    const servem =
      mo === undefined
        ? []
        : opcoesDaFila(contasDaFila, ex as ContaParaAFila['executor'], mo).map((o) => o.chave)
    setFila((atual) => atual.filter((c) => servem.includes(c)))
  }
  // Controlados: o React 19 limpa campos não controlados ao fim da ação, mesmo quando ela volta com erro.
  const [titulo, setTitulo] = useState(inicial?.titulo ?? '')
  const [descricao, setDescricao] = useState(inicial?.descricao ?? '')
  const [anexos, setAnexos] = useState<File[]>([])
  const [erroDosAnexos, setErroDosAnexos] = useState<string | null>(null)

  const escolher = (novos: File[]) => {
    if (novos.length === 0) return
    const r = juntarAnexos(anexos, novos)
    setAnexos(r.arquivos)
    setErroDosAnexos(r.erro)
  }

  const colar = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const imagens = Array.from(e.clipboardData.files).filter((f) =>
      CONTEUDOS_ACEITOS.anexo.includes(f.type),
    )
    // Planilhas e editores põem texto e uma imagem de prévia juntos: com texto, cola o texto.
    if (imagens.length === 0 || e.clipboardData.getData('text/plain')) return
    e.preventDefault()
    escolher(imagens)
  }

  // Os anexos vivem no estado (para listar e remover); entram no envio aqui.
  const enviar = (form: FormData) => {
    const repositorios = projetos.find((p) => p.id === projetoId)?.repositorios ?? []
    if (repositorios.length > 1 && !repositorioId) {
      setErroDoRepositorio(true)
      return
    }
    setErroDoRepositorio(false)
    form.delete('anexos')
    for (const a of anexos) form.append('anexos', a)
    criar(form)
  }

  const projeto = projetos.find((p) => p.id === projetoId)
  // Enquanto a pessoa não escolheu, o nível acompanha o padrão do projeto.
  const nivel = nivelEscolhido ?? projeto?.nivelPadrao ?? 'aprovar_desenho'

  return (
    <form
      action={enviar}
      // o reset do formulário muda os valores depois do evento: devolve em seguida (também sem nova renderização)
      onReset={() => queueMicrotask(restaurarRepositorioEProjeto)}
      className="max-w-[620px] space-y-5 rounded-padrao border border-border bg-surface p-6"
    >
      <MensagensDeEstado estado={estado} />
      {inicial && <input type="hidden" name="resolver" value={inicial.demandaId} />}

      <div className="space-y-1">
        <label htmlFor="nova-demanda-projeto" className={CLASSE_ROTULO}>
          {inicial ? 'Onde está o que falta?' : 'Projeto'}
        </label>
        <select
          id="nova-demanda-projeto"
          name="projetoId"
          ref={campoDoProjeto}
          required
          value={projetoId}
          onChange={(e) => {
            setProjetoId(e.target.value)
            setRepositorioId('')
            setErroDoRepositorio(false)
            setNivelEscolhido(null)
          }}
          className={CLASSE_CAMPO}
        >
          {inicial && (
            <option value="" disabled>
              Escolha o projeto
            </option>
          )}
          {projetos.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </select>
      </div>

      {projeto && projeto.repositorios.length > 1 && (
        <div className="space-y-1">
          <label htmlFor="nova-demanda-repositorio" className={CLASSE_ROTULO}>
            Repositório
          </label>
          <select
            id="nova-demanda-repositorio"
            name="repositorioId"
            ref={campoDoRepositorio}
            value={repositorioId}
            onChange={(e) => {
              setRepositorioId(e.target.value)
              setErroDoRepositorio(false)
            }}
            aria-invalid={erroDoRepositorio || undefined}
            aria-describedby={erroDoRepositorio ? 'nova-demanda-repositorio-erro' : undefined}
            className={CLASSE_CAMPO}
          >
            <option value="" disabled>
              Escolha o repositório
            </option>
            {projeto.repositorios.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nomeCompleto}
              </option>
            ))}
          </select>
          {erroDoRepositorio && (
            <p id="nova-demanda-repositorio-erro" className="text-xs text-erro">
              Escolha o repositório
            </p>
          )}
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="nova-demanda-titulo" className={CLASSE_ROTULO}>
          O que você quer
        </label>
        <input
          id="nova-demanda-titulo"
          name="titulo"
          type="text"
          required
          maxLength={120}
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          placeholder="Título curto"
          className={CLASSE_CAMPO}
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="nova-demanda-detalhes" className={CLASSE_ROTULO}>
          Detalhes (opcional)
        </label>
        <textarea
          id="nova-demanda-detalhes"
          name="descricao"
          rows={4}
          maxLength={4000}
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
          placeholder="Escreva, cole imagem ou anexe um áudio"
          onPaste={colar}
          className={CLASSE_CAMPO}
        />
        <Anexos
          arquivos={anexos}
          erro={erroDosAnexos}
          aoEscolher={escolher}
          aoRemover={(i) => {
            setAnexos((atuais) => atuais.filter((_, j) => j !== i))
            setErroDosAnexos(null)
          }}
        />
      </div>

      <Pilulas
        legenda="Quanto você quer acompanhar"
        nome="nivel"
        opcoes={NIVEIS.map((n) => ({ valor: n, rotulo: ROTULO_DO_NIVEL[n] }))}
        valor={nivel}
        aoMudar={setNivelEscolhido}
        ajuda={
          estudioAtivo && !inicial && nivel === 'planejar_comigo'
            ? 'Abre no Estúdio para conversar antes de virar demanda.'
            : null
        }
      />

      <Pilulas
        legenda="Tem tela?"
        nome="temTela"
        opcoes={[
          { valor: 'sim', rotulo: 'Sim' },
          { valor: 'nao', rotulo: 'Não' },
        ]}
        valor={temTela}
        aoMudar={setTemTela}
      />

      {!inicial &&
        nivel === 'vai_sozinho' &&
        temTela === 'nao' &&
        projeto?.repositorios.some(
          (r) =>
            (projeto.repositorios.length === 1 || r.id === repositorioId) &&
            repositoriosPaperclip.includes(r.nomeCompleto.toLowerCase()),
        ) && (
          <label className="flex items-start gap-2 text-sm text-text-primary">
            <input name="paperclip" type="checkbox" value="sim" />
            Usar Paperclip. Inclua apenas escopo técnico sem dados de cliente.
          </label>
        )}

      {modelos.length > 0 && (
        <div className="space-y-1">
          <label htmlFor="nova-demanda-modelo" className={CLASSE_ROTULO}>
            Quem faz o trabalho
          </label>
          <select
            id="nova-demanda-modelo"
            name="modeloEscolhido"
            ref={campoDoModelo}
            value={modeloEscolhido}
            onChange={(e) => escolherModelo(e.target.value)}
            aria-describedby="nova-demanda-modelo-ajuda"
            className={CLASSE_CAMPO}
          >
            <option value="">A Fábrica escolhe</option>
            {modelos.map((g) => (
              <optgroup key={g.executor} label={g.rotulo}>
                {g.opcoes.map((o) => (
                  <option key={o.valor} value={o.valor}>
                    {o.nota ? `${o.rotulo} — ${o.nota}` : o.rotulo}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <p id="nova-demanda-modelo-ajuda" className="text-xs text-text-secondary">
            Escolha um modelo só se quiser um específico. Se a cota dele acabar, a demanda espera.
          </p>
        </div>
      )}

      {opcoesDeFila.length > 0 && (
        <CampoDaFila
          id="nova-demanda-fila"
          opcoes={opcoesDeFila}
          contas={fila}
          aoMudarContas={setFila}
          tetos={tetos}
          aoMudarTeto={(conta, teto) => setTetos((t) => ({ ...t, [conta]: teto }))}
        />
      )}

      <div className="space-y-1">
        <label className="flex items-center gap-2 text-sm font-medium text-text-primary">
          <input
            type="checkbox"
            name="planejamentoPesado"
            value="sim"
            checked={planejamentoPesado}
            onChange={(e) => setPlanejamentoPesado(e.target.checked)}
            aria-describedby="nova-demanda-pesado-ajuda"
            className="size-4 accent-text-primary"
          />
          Planejamento pesado (Fable)
        </label>
        <p id="nova-demanda-pesado-ajuda" className="pl-6 text-xs text-text-secondary">
          Usa o modelo mais forte só para montar o plano. Mais caro; use em pedido grande ou
          difícil.
        </p>
      </div>

      {estado.erro && <p className="text-sm text-erro">{estado.erro}</p>}

      <Button type="submit" aria-busy={criando} disabled={criando}>
        Criar demanda
      </Button>
    </form>
  )
}
