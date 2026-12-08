'use client'

import { useActionState, useState, useTransition, type ReactNode } from 'react'
import { CircleCheck } from 'lucide-react'
import { configurarIdeiaAction, type EstadoDaConfiguracao } from '@/app/(app)/estudio/nova/actions'
import { sessaoAoVivoAction } from '@/app/(app)/estudio/[ideiaId]/actions'
import { CartaoDeOpcao } from '@/lib/ui/cartao-de-opcao'
import { SeletorSegmentado } from '@/lib/ui/seletor-segmentado'
import { cn } from '@/lib/utils'
import { FERRAMENTAS_DO_PARCEIRO } from '@/modules/estudio/ferramentas'
import {
  PARCEIRO_RECOMENDADO,
  type AprovacaoVisual,
  type Autonomia,
  type EscopoDaIdeia,
  type EstadoDaIdeia,
  type ModoDaFerramenta,
  type NivelDeExecucao,
  type NomeDaFerramenta,
} from '@/modules/estudio/model'

export interface PropsDoComoTrabalhar {
  ideia: {
    id: string
    origem: string
    estado: EstadoDaIdeia
    projetoId: string | null
    parceiro: string
    autonomiaDoPlanejamento: Autonomia
    aprovacaoVisual: AprovacaoVisual
    nivelDeExecucao: NivelDeExecucao
    escopo: EscopoDaIdeia
    ferramentas: Record<NomeDaFerramenta, ModoDaFerramenta>
    /** Chave "Pedido do cliente" (decisão 12, desenho 9 D). */
    pedidoDoCliente: boolean
    /** Veio de relato ou ticket: a chave fica ligada e não desliga. */
    pedidoDoClienteFixo: boolean
    /** O interruptor "Sessão ao vivo (em teste)": a conversa pelo atendente contínuo do Claude. */
    sessaoAoVivo?: boolean
  }
  clientes: { id: string; nome: string }[]
  projetos: { id: string; nome: string }[]
  parceiros: { valor: string; rotulo: string; ajuda: string; ligado: boolean }[]
}

const AUTONOMIAS: readonly { valor: Autonomia; titulo: string; ajuda: string }[] = [
  { valor: 'colaborativo', titulo: 'Colaborativo', ajuda: 'Propõe e espera você a cada passo.' },
  {
    valor: 'assistido',
    titulo: 'Assistido',
    ajuda: 'Segue sozinho e para nas decisões de produto.',
  },
  {
    valor: 'autonomo',
    titulo: 'Autônomo',
    ajuda: 'Faz o plano inteiro e chama você só se travar.',
  },
]
const DESENHOS: readonly { valor: AprovacaoVisual; titulo: string; ajuda: string }[] = [
  {
    valor: 'cada_tela',
    titulo: 'Aprovo cada tela',
    ajuda: 'Nenhuma tela entra no plano sem o seu ok.',
  },
  { valor: 'conjunto', titulo: 'Aprovo o conjunto', ajuda: 'Um ok para todas as telas no fim.' },
]
const DEPOIS: readonly { valor: NivelDeExecucao; titulo: string; ajuda: string }[] = [
  {
    valor: 'aprovar_desenho',
    titulo: 'Eu aprovo o plano',
    ajuda: 'A Fábrica só começa com o seu ok.',
  },
  {
    valor: 'vai_sozinho',
    titulo: 'Vai sozinho se o risco for baixo',
    ajuda: 'Sem tela, sem arquivo sensível, crítico aprovou.',
  },
]
const MODOS = [
  { valor: 'auto', rotulo: 'Auto' },
  { valor: 'manual', rotulo: 'Manual' },
  { valor: 'nao', rotulo: 'Não' },
] as const
const NA_CONFIGURACAO = FERRAMENTAS_DO_PARCEIRO.filter((f) => f.naConfiguracao)

function Bloco({
  id,
  titulo,
  ajuda,
  children,
}: {
  id: string
  titulo: string
  ajuda: string
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-3 border-b border-border py-[18px] last-of-type:border-b-0 md:grid-cols-[220px_minmax(0,1fr)] md:gap-4"
    >
      <div>
        <h2 id={id} className="text-sm font-semibold text-text-primary">
          {titulo}
        </h2>
        <p className="mt-1 text-xs text-text-secondary">{ajuda}</p>
      </div>
      <div>{children}</div>
    </section>
  )
}

const opcoes = (tres = false) =>
  cn('grid grid-cols-1 gap-2 sm:grid-cols-2', tres && 'sm:grid-cols-3')

const CHAVE =
  "relative mt-0.5 h-[22px] w-[38px] flex-none rounded-full bg-border-strong transition-colors after:absolute after:top-[3px] after:left-[3px] after:size-4 after:rounded-full after:bg-surface after:transition-[left] after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring aria-checked:bg-action-primary aria-checked:after:left-[19px] disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none motion-reduce:after:transition-none"

/**
 * "Pedido do cliente" (desenho 9 D): ligada, cada demanda do plano mestre passa pelo dono antes de começar;
 * desligada, a Fábrica faz tudo sozinha depois do plano aprovado. Vinda de relato ou ticket, fica ligada.
 */
function ChaveDoPedidoDoCliente({
  ligada,
  fixa,
  aoMudar,
}: {
  ligada: boolean
  fixa: boolean
  aoMudar: (v: boolean) => void
}) {
  return (
    <div className="mt-2 flex max-w-[520px] items-start gap-3 rounded-padrao border border-border bg-surface p-3">
      <input type="hidden" name="pedidoDoCliente" value={ligada ? 'sim' : 'nao'} />
      <button
        type="button"
        role="switch"
        aria-checked={ligada}
        aria-labelledby="pedido-do-cliente"
        aria-describedby="pedido-do-cliente-ajuda"
        disabled={fixa}
        onClick={() => aoMudar(!ligada)}
        className={CHAVE}
      />
      <span>
        <strong
          id="pedido-do-cliente"
          className="block text-[13px] font-semibold text-text-primary"
        >
          Pedido do cliente
        </strong>
        <span
          id="pedido-do-cliente-ajuda"
          className="mt-0.5 block text-xs leading-snug text-text-secondary"
        >
          Cada demanda passa por você antes de começar. Desligado: depois do plano aprovado, a
          Fábrica faz tudo sozinha.
        </span>
        {fixa ? (
          <span className="mt-1 block text-xs text-text-secondary">
            Veio de relato ou ticket: fica ligado.
          </span>
        ) : null}
      </span>
    </div>
  )
}

/**
 * "Sessão ao vivo (em teste)": a conversa passa pelo atendente contínuo (só com o Claude). Vale na hora, fora do
 * "Salvar" da configuração; só aparece com a conversa já começada.
 */
function ChaveDaSessaoAoVivo({
  ideiaId,
  ligada: inicial,
  soComClaude,
}: {
  ideiaId: string
  ligada: boolean
  soComClaude: boolean
}) {
  const [ligada, setLigada] = useState(inicial)
  const [erro, setErro] = useState<string | null>(null)
  const [mudando, iniciar] = useTransition()
  const mudar = () => {
    const nova = !ligada
    setErro(null)
    iniciar(async () => {
      const form = new FormData()
      form.set('ideiaId', ideiaId)
      form.set('ligada', nova ? 'sim' : 'nao')
      const r = await sessaoAoVivoAction({}, form)
      if (r.erro) setErro(r.erro)
      else setLigada(nova)
    })
  }
  return (
    <div className="mt-2 flex max-w-[520px] items-start gap-3 rounded-padrao border border-border bg-surface p-3">
      <button
        type="button"
        role="switch"
        aria-checked={ligada}
        aria-labelledby="sessao-ao-vivo"
        aria-describedby="sessao-ao-vivo-ajuda"
        // fora do Claude, só dá para desligar
        disabled={(soComClaude && !ligada) || mudando}
        onClick={mudar}
        className={CHAVE}
      />
      <span>
        <strong id="sessao-ao-vivo" className="block text-[13px] font-semibold text-text-primary">
          Sessão ao vivo (em teste)
        </strong>
        <span
          id="sessao-ao-vivo-ajuda"
          className="mt-0.5 block text-xs leading-snug text-text-secondary"
        >
          O parceiro fica aberto na conversa: a resposta aparece enquanto ele trabalha e você pode
          escrever ou parar no meio.
        </span>
        {soComClaude ? (
          <span className="mt-1 block text-xs text-text-secondary">Só com o Claude.</span>
        ) : null}
        {erro ? (
          <span role="alert" className="mt-1 block text-xs text-erro">
            {erro}
          </span>
        ) : null}
      </span>
    </div>
  )
}

export function ComoTrabalhar({ ideia, clientes, projetos, parceiros }: PropsDoComoTrabalhar) {
  const [estado, acao, enviando] = useActionState<EstadoDaConfiguracao, FormData>(
    configurarIdeiaAction,
    {},
  )
  const [modos, setModos] = useState(ideia.ferramentas)
  const [pedidoDoCliente, setPedidoDoCliente] = useState(
    ideia.pedidoDoCliente || ideia.pedidoDoClienteFixo,
  )
  const pedeProjeto = ideia.origem === 'evolucao' && ideia.projetoId === null
  const rascunho = ideia.estado === 'rascunho'

  return (
    <div className="mx-auto max-w-[900px]">
      <h1 className="text-[21px] font-semibold text-text-primary sm:text-[26px]">
        Como vamos trabalhar
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        Dá para mudar a qualquer momento da conversa.
      </p>

      <form action={acao} className="mt-2">
        <input type="hidden" name="ideiaId" value={ideia.id} />

        {pedeProjeto ? (
          <Bloco
            id="como-projeto"
            titulo="Qual projeto?"
            ajuda="O parceiro lê o que já existe nele."
          >
            <select
              name="projetoId"
              aria-labelledby="como-projeto"
              required
              defaultValue=""
              className="w-full rounded-compacto border border-border-strong bg-surface px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:max-w-sm"
            >
              <option value="" disabled>
                Escolha o projeto
              </option>
              {projetos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </select>
          </Bloco>
        ) : null}

        <Bloco
          id="como-parceiro"
          titulo="Parceiro de planejamento"
          ajuda="Quem conversa e planeja com você. Quem executa é escolhido no plano."
        >
          <div role="radiogroup" aria-labelledby="como-parceiro" className={opcoes()}>
            {parceiros.map((p) => (
              <CartaoDeOpcao
                key={p.valor}
                tipo="radio"
                nome="parceiro"
                valor={p.valor}
                titulo={p.rotulo}
                ajuda={p.ajuda}
                desabilitado={!p.ligado}
                marcado={p.ligado && p.valor === ideia.parceiro}
                selo={
                  !p.ligado
                    ? { texto: 'Desligado', tom: 'neutro' }
                    : p.valor === PARCEIRO_RECOMENDADO
                      ? { texto: 'Recomendado', tom: 'informacao' }
                      : undefined
                }
              />
            ))}
          </div>
        </Bloco>

        <Bloco
          id="como-autonomia"
          titulo="Autonomia no planejamento"
          ajuda="Em todos os modos ele pode parar para perguntar o que for importante."
        >
          <div role="radiogroup" aria-labelledby="como-autonomia" className={opcoes(true)}>
            {AUTONOMIAS.map((a) => (
              <CartaoDeOpcao
                key={a.valor}
                tipo="radio"
                nome="autonomiaDoPlanejamento"
                valor={a.valor}
                titulo={a.titulo}
                ajuda={a.ajuda}
                marcado={a.valor === ideia.autonomiaDoPlanejamento}
              />
            ))}
          </div>
          {rascunho ? null : (
            <ChaveDaSessaoAoVivo
              ideiaId={ideia.id}
              ligada={ideia.sessaoAoVivo ?? false}
              soComClaude={!ideia.parceiro.startsWith('claude')}
            />
          )}
        </Bloco>

        <Bloco id="como-desenhos" titulo="Desenhos" ajuda="Aprovação visual é separada do plano.">
          <div role="radiogroup" aria-labelledby="como-desenhos" className={opcoes()}>
            {DESENHOS.map((d) => (
              <CartaoDeOpcao
                key={d.valor}
                tipo="radio"
                nome="aprovacaoVisual"
                valor={d.valor}
                titulo={d.titulo}
                ajuda={d.ajuda}
                marcado={d.valor === ideia.aprovacaoVisual}
              />
            ))}
          </div>
        </Bloco>

        <Bloco id="como-depois" titulo="Depois do plano" ajuda="Mesmas regras de hoje na Fábrica.">
          <div role="radiogroup" aria-labelledby="como-depois" className={opcoes()}>
            {DEPOIS.map((d) => (
              <CartaoDeOpcao
                key={d.valor}
                tipo="radio"
                nome="nivelDeExecucao"
                valor={d.valor}
                titulo={d.titulo}
                ajuda={d.ajuda}
                marcado={d.valor === ideia.nivelDeExecucao}
              />
            ))}
          </div>
          <ChaveDoPedidoDoCliente
            ligada={pedidoDoCliente}
            fixa={ideia.pedidoDoClienteFixo}
            aoMudar={setPedidoDoCliente}
          />
        </Bloco>

        <Bloco
          id="como-leitura"
          titulo="O que o parceiro pode ler"
          ajuda="Ele só lê o que estiver marcado aqui."
        >
          <div role="group" aria-labelledby="como-leitura" className={opcoes()}>
            <CartaoDeOpcao
              tipo="checkbox"
              nome="conversa"
              valor="sim"
              titulo="O que eu mandar"
              ajuda="Conversa, anexos e áudios."
              desabilitado
              marcado
            />
            {clientes.map((c) => (
              <CartaoDeOpcao
                key={c.id}
                tipo="checkbox"
                nome="clientes"
                valor={c.id}
                titulo={`Conhecimento da ${c.nome}`}
                ajuda="Regras, decisões e reuniões do cliente."
                marcado={ideia.escopo.clientes.includes(c.id)}
              />
            ))}
            {projetos.map((p) => (
              <CartaoDeOpcao
                key={p.id}
                tipo="checkbox"
                nome="projetos"
                valor={p.id}
                titulo={`Projeto: ${p.nome}`}
                ajuda="Código e demandas, só leitura."
                marcado={ideia.escopo.projetos.includes(p.id)}
              />
            ))}
            <CartaoDeOpcao
              tipo="checkbox"
              nome="padroes"
              valor="sim"
              titulo="Padrões da KusterTech"
              ajuda="Componentes e identidade reutilizáveis."
              marcado={ideia.escopo.padroes}
            />
          </div>
        </Bloco>

        <Bloco
          id="como-ferramentas"
          titulo="Ferramentas"
          ajuda="Automática: usa quando precisar. Manual: só quando você pedir."
        >
          <ul className="grid gap-1.5">
            {NA_CONFIGURACAO.map((f) => (
              <li
                key={f.nome}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5 rounded-padrao border border-border bg-surface px-3 py-2"
              >
                <div>
                  <strong className="block text-[13px] font-semibold text-text-primary">
                    {f.rotulo}
                  </strong>
                  <small className="block text-xs text-text-secondary">{f.ajuda}</small>
                </div>
                <SeletorSegmentado
                  nome={`ferramenta.${f.nome}`}
                  rotulo={f.rotulo}
                  opcoes={f.modos ? MODOS.filter((m) => f.modos!.includes(m.valor)) : MODOS}
                  valor={modos[f.nome]}
                  aoMudar={(v) => setModos((m) => ({ ...m, [f.nome]: v as ModoDaFerramenta }))}
                />
              </li>
            ))}
          </ul>
        </Bloco>

        {estado.erro ? (
          <p role="alert" className="mt-2 text-sm text-erro">
            {estado.erro}
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <button
            type="submit"
            disabled={enviando}
            className="inline-flex w-full items-center justify-center rounded-compacto bg-action-primary px-4 py-2.5 text-sm font-semibold text-action-foreground transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-60 sm:w-auto"
          >
            {rascunho ? 'Começar a conversa' : 'Salvar'}
          </button>
          <span className="flex items-center gap-2 text-xs text-sucesso">
            <CircleCheck size={14} strokeWidth={1.75} aria-hidden="true" />
            Tudo pela assinatura. Sem custo extra.
          </span>
        </div>
      </form>
    </div>
  )
}
