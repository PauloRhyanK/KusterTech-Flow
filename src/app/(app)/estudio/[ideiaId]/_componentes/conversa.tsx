'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useActionState, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, FolderArchive, Mic, PanelRight, Scale, Shield } from 'lucide-react'
import { responderAction, type EstadoDaConversa } from '@/app/(app)/estudio/[ideiaId]/actions'
import { ListaDoQueNaoEntrou } from '@/app/(app)/estudio/_componentes/anexo'
import { MensagemFormatada } from '@/app/(app)/decidir/_componentes/mensagem-formatada'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { CitacaoDaFonte, type ReuniaoNaLista } from '@/lib/ui/anexar-reuniao'
import { cn } from '@/lib/utils'
import type { FaixaDoRoteiro as DadosDaFaixa } from '@/modules/estudio/roteiro-queries'
import type {
  DadosDaConsolidacao,
  MensagemNaConversa,
  TelaDaConversa,
} from '@/modules/estudio/queries'
import { BalaoAoVivo } from './balao-ao-vivo'
import { CartoesDeDesenho } from './cartoes-de-desenho'
import { Compositor } from './compositor'
import { Consolidar } from './consolidar'
import { PedidoNaFilaLinha } from './folha-do-especialista'
import { BotaoCanvas } from './desenhos'
import { FaixaDoRoteiro } from './faixa-do-roteiro'
import { Painel } from './painel'
import { Passos } from './passos'
import { useAoVivo } from './use-ao-vivo'

/** Enquanto o parceiro pensa ou a conversa está na fila, a tela se atualiza sozinha. */
export const ATUALIZAR_A_CADA_MS = 4000

const CHIP =
  'inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-text-secondary'
const CHIP_CLICAVEL = `${CHIP} transition-colors hover:border-border-strong hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring`
const HORA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
})
const NOME_DA_FERRAMENTA: Record<string, string> = {
  conhecimento: 'a base de conhecimento',
  demandas_parecidas: 'as demandas parecidas',
  ler_projeto: 'o projeto',
  ler_material: 'o material do pacote',
}

/** "US$ 0,41": o custo do turno da sessão ao vivo, ao lado da hora. */
const dolares = (n: number) =>
  `US$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
const duracao = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

function Pergunta({ ideiaId, m }: { ideiaId: string; m: MensagemNaConversa }) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(responderAction, {})
  const p = m.pergunta!
  return (
    <div className="mt-2 rounded-padrao border border-border-strong bg-surface-subtle px-3.5 py-3">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-atencao">
        {m.aberta ? 'Preciso de você' : 'Pergunta'}
      </span>
      <p className="mt-1 text-sm font-semibold text-text-primary">{p.texto}</p>
      {m.aberta && p.opcoes.length > 0 ? (
        <form action={acao} className="mt-2 flex flex-wrap items-center gap-2">
          <input type="hidden" name="ideiaId" value={ideiaId} />
          <input type="hidden" name="texto" value="" />
          {p.opcoes.map((o) => (
            <button
              key={o}
              type="submit"
              name="opcao"
              value={o}
              disabled={enviando}
              className="inline-flex items-center rounded-compacto border border-border-strong bg-surface px-3 py-1.5 text-[13px] font-semibold text-text-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60"
            >
              {o}
            </button>
          ))}
          <span className="text-xs text-text-tertiary">ou escreva</span>
          {estado.erro ? (
            <p role="alert" className="w-full text-xs text-erro">
              {estado.erro}
            </p>
          ) : null}
        </form>
      ) : null}
    </div>
  )
}

const GRUPOS = [
  { classe: 'bloqueador', um: 'bloqueador', varios: 'bloqueadores', cor: 'text-erro' },
  { classe: 'importante', um: 'importante', varios: 'importantes', cor: 'text-atencao' },
  { classe: 'sugestao', um: 'sugestão', varios: 'sugestões', cor: 'text-neutro' },
] as const

/** Os achados do crítico da conversa em três grupos recolhíveis, no estilo do cartão de ferramentas (E15b). */
function AchadosDoCritico({ achados }: { achados: NonNullable<MensagemNaConversa['achados']> }) {
  return (
    <div className="mt-1.5 grid gap-1.5">
      {GRUPOS.map((g) => {
        const doGrupo = achados.filter((a) => a.classe === g.classe)
        if (doGrupo.length === 0) return null
        return (
          <details
            key={g.classe}
            open={g.classe === 'bloqueador'}
            className="rounded-padrao border border-border bg-surface-subtle px-3 py-2 text-xs"
          >
            <summary className="cursor-pointer text-text-secondary">
              <b className={cn('font-semibold', g.cor)}>{doGrupo.length}</b>{' '}
              {doGrupo.length === 1 ? g.um : g.varios}
            </summary>
            <ul className="mt-2 grid gap-1.5">
              {doGrupo.map((a, i) => (
                <li key={i} className="text-text-primary">
                  <b className="font-semibold">{a.titulo}</b>
                  {a.detalhe ? <span className="text-text-secondary"> {a.detalhe}</span> : null}
                </li>
              ))}
            </ul>
          </details>
        )
      })}
    </div>
  )
}

/** "N arquivos" do pacote que o dono anexou; abre a lista de caminhos e do que ficou de fora. */
function PacoteAnexado({ pacote }: { pacote: NonNullable<MensagemNaConversa['pacote']> }) {
  return (
    <details className="mt-1.5 rounded-padrao border border-border bg-surface-subtle px-3 py-2 text-xs">
      <summary className="cursor-pointer text-text-secondary">
        <FolderArchive aria-hidden="true" className="mr-1 inline size-3.5" />
        {pacote.titulo} · {plural(pacote.total, 'arquivo', 'arquivos')}
        {pacote.naoEntraram.length > 0
          ? ` · ${pacote.naoEntraram.length} ${pacote.naoEntraram.length === 1 ? 'não entrou' : 'não entraram'}`
          : ''}
      </summary>
      <ul className="mt-2 grid gap-0.5 text-text-primary">
        {pacote.caminhos.map((c) => (
          <li key={c} className="break-all">
            {c}
          </li>
        ))}
      </ul>
      {pacote.naoEntraram.length > 0 ? (
        <div className="mt-2 text-text-secondary">
          Não entraram:
          <ListaDoQueNaoEntrou naoEntraram={pacote.naoEntraram} />
        </div>
      ) : null}
    </details>
  )
}

function Mensagem({
  ideiaId,
  m,
  canvas,
}: {
  ideiaId: string
  m: MensagemNaConversa
  canvas: TelaDaConversa['canvas']
}) {
  if (m.autor === 'sistema') {
    return (
      <p role="status" className="mx-auto max-w-[560px] text-center text-xs text-text-secondary">
        {m.texto}
      </p>
    )
  }
  const dono = m.autor === 'dono'
  // especialista e crítico (E12, E15b): avatar próprio e o rótulo da fala ("Especialista em segurança · …")
  const especialista = m.autor === 'especialista' || m.autor === 'critico'
  const [quemFala, ...resto] = (m.rotulo ?? m.quem).split(' · ')
  const detalheDaFala = m.autor === 'critico' ? [...resto, 'independente'] : resto
  // os desenhos viram cartões (E9); o "Consultei" fica com as ferramentas de leitura
  const consultas = m.ferramentas.filter((f) => f.nome !== 'diagramas_e_telas')
  const desenhos = m.ferramentas.find((f) => f.desenhos !== undefined)?.desenhos
  const achados = consultas.reduce((n, f) => n + f.fontes.length, 0)
  return (
    <article className="flex gap-3">
      <span
        aria-hidden="true"
        className={cn(
          'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
          dono
            ? 'bg-surface-subtle text-text-primary'
            : especialista
              ? 'bg-execucao/15 text-execucao'
              : 'bg-action-primary text-action-foreground',
        )}
      >
        {dono ? (
          m.quem.slice(0, 1).toUpperCase()
        ) : m.autor === 'critico' ? (
          <Scale className="size-3.5" />
        ) : especialista ? (
          <Shield className="size-3.5" />
        ) : (
          'C'
        )}
      </span>
      <div className="min-w-0 flex-1">
        {especialista ? (
          <p className="text-xs text-text-secondary">
            <b className="font-semibold text-text-primary">{quemFala}</b>
            {detalheDaFala.length > 0 ? ` · ${detalheDaFala.join(' · ')}` : null}
          </p>
        ) : (
          <p className="text-xs text-text-secondary">
            <b className="font-semibold text-text-primary">{dono ? m.quem : 'Parceiro'}</b>
            {' · '}
            {dono ? HORA.format(m.quando) : m.quem}
            {/* a resposta da sessão ao vivo: a hora e o custo do turno */}
            {!dono && m.passos ? ` · ${HORA.format(m.quando)}` : null}
            {!dono && m.custoUsd != null ? ` · ${dolares(m.custoUsd)}` : null}
          </p>
        )}
        {m.audio ? (
          <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-surface-subtle px-2.5 py-1 text-xs text-text-secondary">
            <Mic aria-hidden="true" className="size-3.5" />
            {m.audio.duracaoSeg > 0 ? duracao(m.audio.duracaoSeg) : 'Áudio'} ·{' '}
            {m.audio.estado === 'transcrevendo'
              ? m.audio.aNoite
                ? 'transcreve à noite'
                : 'transcrevendo…'
              : m.audio.estado === 'transcrito'
                ? 'transcrito'
                : 'sem transcrição'}
          </p>
        ) : null}
        {m.pacote ? <PacoteAnexado pacote={m.pacote} /> : null}
        {m.passos && m.passos.length > 0 ? <Passos passos={m.passos} /> : null}
        {consultas.length > 0 ? (
          <details className="mt-1.5 rounded-padrao border border-border bg-surface-subtle px-3 py-2 text-xs">
            <summary className="cursor-pointer text-text-secondary">
              <BookOpen aria-hidden="true" className="mr-1 inline size-3.5" />
              Consultei {consultas
                .map((f) => NOME_DA_FERRAMENTA[f.nome] ?? f.nome)
                .join(' e ')} · {plural(achados, 'achado', 'achados')}
            </summary>
            <ul className="mt-2 grid gap-1.5">
              {consultas.flatMap((f) =>
                f.fontes.map((fonte) => {
                  const citada = m.citacoes?.[fonte.ref]
                  return (
                    <li key={`${f.nome}:${fonte.ref}`} className="text-text-primary">
                      {fonte.rotulo}
                      {citada ? (
                        <>
                          {' '}
                          <CitacaoDaFonte rotulo={citada.rotulo} trecho={citada.trecho} />
                        </>
                      ) : null}
                    </li>
                  )
                }),
              )}
            </ul>
          </details>
        ) : null}
        {m.achados && m.achados.length > 0 ? <AchadosDoCritico achados={m.achados} /> : null}
        {m.texto ? (
          <div className="mt-1 text-[14px] leading-relaxed text-text-primary">
            <MensagemFormatada texto={m.texto} />
          </div>
        ) : null}
        {m.cobertura ? (
          <p
            data-testid="cobertura-do-turno"
            data-tom={m.cobertura.tom}
            className={cn(
              'mt-1.5 text-xs',
              m.cobertura.tom === 'aviso' ? 'text-atencao' : 'text-text-secondary',
            )}
          >
            {m.cobertura.texto}
          </p>
        ) : null}
        {desenhos ? (
          <CartoesDeDesenho ideiaId={ideiaId} desenhos={desenhos} canvas={canvas} />
        ) : null}
        {m.pergunta ? <Pergunta ideiaId={ideiaId} m={m} /> : null}
      </div>
    </article>
  )
}

/** Tela 3 do protótipo: a conversa com o parceiro e o painel (no celular, uma folha que sobe). */
export function Conversa({
  tela,
  consolidacao = null,
  reunioes = null,
  planoMestre = false,
  roteiro = null,
  faixa = null,
}: {
  tela: TelaDaConversa
  consolidacao?: DadosDaConsolidacao | null
  /** Reuniões do projeto para o clipe (E16); `null` sem projeto. */
  reunioes?: readonly ReuniaoNaLista[] | null
  /** A ideia tem plano mestre (E13b): "Consolidar plano" vira o link do plano. */
  planoMestre?: boolean
  /** O roteiro da ideia já aprovado ou concluído (C1): "Consolidar plano" vira o link do roteiro. */
  roteiro?: 'aprovado' | 'concluido' | null
  /** O roteiro aprovado da ideia, em etapas; `null` sem roteiro. */
  faixa?: DadosDaFaixa | null
}) {
  const router = useRouter()
  const [painelAberto, setPainelAberto] = useState(false)
  const { ideia, painel } = tela
  const aoVivo = useAoVivo(ideia.id, tela.aoVivo)
  // com a sessão ao vivo no ar, a resposta aparece no balão: a linha da fila não vale
  const espera = aoVivo.ligada && aoVivo.atendenteNoAr ? null : tela.espera
  // a resposta do parceiro ou a transcrição de um áudio ainda vão chegar
  const esperando =
    espera !== null ||
    tela.especialistas.fila.length > 0 ||
    tela.mensagens.some((m) => m.audio?.estado === 'transcrevendo' && !m.audio.aNoite)

  useEffect(() => {
    if (!esperando) return
    const t = setInterval(() => {
      // aba escondida não consome o servidor
      if (!document.hidden) router.refresh()
    }, ATUALIZAR_A_CADA_MS)
    return () => clearInterval(t)
  }, [esperando, router])

  // a conversa abre na mensagem mais recente e acompanha as novas, enquanto o dono estiver lá embaixo; se ele
  // subiu para ler algo antigo, a chegada de uma mensagem não o tira de onde está
  const rolagem = useRef<HTMLDivElement>(null)
  const noFim = useRef(true)
  const ultima = tela.mensagens.at(-1)?.id
  useLayoutEffect(() => {
    const el = rolagem.current
    if (el && noFim.current) el.scrollTop = el.scrollHeight
  }, [ultima, espera, aoVivo.versao])

  const pendencias = painel.pendencias.length
  const configurar = `/estudio/nova?ideia=${ideia.id}`
  const fechada = ideia.estado === 'consolidada' || ideia.estado === 'arquivada'

  return (
    <div className="-m-6 flex h-[calc(100dvh-3.5rem)] overflow-hidden [contain:inline-size] md:h-dvh">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[17px] font-semibold text-text-primary sm:text-[19px]">
              {ideia.titulo}
            </h1>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Link href={configurar} className={CHIP_CLICAVEL}>
                <b className="font-semibold text-text-primary">{ideia.parceiroRotulo}</b> planejando
              </Link>
              <Link href={configurar} className={CHIP_CLICAVEL}>
                {ideia.autonomiaRotulo}
              </Link>
              {aoVivo.ligada ? (
                <Link
                  href={configurar}
                  className={cn(
                    CHIP_CLICAVEL,
                    'border-context-active/40 text-context-active hover:text-context-active',
                  )}
                >
                  <span aria-hidden="true" className="size-[7px] rounded-full bg-context-active" />
                  Sessão ao vivo
                </Link>
              ) : null}
              <span className={CHIP}>
                {ideia.origemRotulo} · {ideia.projeto ?? 'sem projeto'}
              </span>
              <button
                type="button"
                onClick={() => setPainelAberto(true)}
                className={cn(CHIP_CLICAVEL, 'lg:hidden')}
              >
                <PanelRight aria-hidden="true" className="size-3.5" />
                Painel · {plural(pendencias, 'pendência', 'pendências')}
              </button>
            </div>
          </div>
          {tela.canvas ? <BotaoCanvas ideiaId={ideia.id} /> : null}
          <Consolidar
            ideiaId={ideia.id}
            motivo={tela.consolidar.ok ? null : tela.consolidar.motivo}
            dados={consolidacao}
            planoMestre={planoMestre}
            roteiro={roteiro}
          />
        </header>

        <div
          ref={rolagem}
          data-testid="rolagem-da-conversa"
          onScroll={(e) => {
            const el = e.currentTarget
            noFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
          }}
          className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-5 sm:px-6"
        >
          <FaixaDoRoteiro ideiaId={ideia.id} faixa={faixa} />
          {tela.mensagens.map((m) => (
            <Mensagem key={m.id} ideiaId={ideia.id} m={m} canvas={tela.canvas} />
          ))}
          {aoVivo.resposta && !fechada ? (
            <BalaoAoVivo
              resposta={aoVivo.resposta}
              atendenteNoAr={aoVivo.atendenteNoAr}
              ideiaId={ideia.id}
              quem={ideia.parceiroRotulo}
            />
          ) : null}
          {fechada
            ? null
            : tela.especialistas.fila.map((p) => (
                <PedidoNaFilaLinha key={p.id} ideiaId={ideia.id} p={p} />
              ))}
        </div>

        <div className="z-10 shrink-0">
          {espera ? (
            <p
              role="status"
              aria-live="polite"
              className="border-t border-border bg-surface-subtle px-4 py-1.5 text-xs text-text-secondary sm:px-6"
            >
              {espera}
            </p>
          ) : null}
          <Compositor
            ideiaId={ideia.id}
            ferramentasManuais={tela.ferramentasManuais}
            desenhos={tela.desenhos}
            webLiberada={ideia.webLiberada}
            pesquisaSoComClaude={ideia.pesquisaSoComClaude}
            siteDoProjeto={ideia.siteDoProjeto}
            fechada={fechada}
            reunioes={reunioes}
            especialistas={tela.especialistas}
            respostaAoVivo={aoVivo.resposta}
          />
        </div>
      </section>

      <aside
        aria-label="Painel do planejamento"
        className="hidden w-[340px] shrink-0 border-l border-border bg-surface px-4 py-3 lg:block overflow-y-auto"
      >
        <Painel ideiaId={ideia.id} painel={painel} desenhos={tela.canvas} />
      </aside>

      <Sheet open={painelAberto} onOpenChange={setPainelAberto}>
        <SheetContent side="bottom" className="max-h-[80dvh] overflow-y-auto px-4 pb-6 lg:hidden">
          <SheetHeader className="px-0">
            <SheetTitle>Painel</SheetTitle>
          </SheetHeader>
          <Painel ideiaId={ideia.id} painel={painel} desenhos={tela.canvas} />
        </SheetContent>
      </Sheet>
    </div>
  )
}
