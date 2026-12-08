/**
 * Ferramentas da sessão ao vivo do Estúdio: o agente chama pelo MCP `flow-estudio`, o atendente repassa ao Flow e
 * cada chamada é conferida aqui sozinha. Texto longo é cortado (`cortado`), nunca recusado; dado inválido volta
 * `{ erro }` para o agente corrigir, sem gravar nada. Todo texto do agente é mascarado antes de gravar.
 */
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { ErroDeDominio } from '@/lib/erros'
import { normalizado } from '@/modules/conhecimento/extracao'
import { cortado } from '@/modules/fabrica-operacao/contrato-do-planejamento'
import { LIMITE_DO_HTML_DA_TELA } from './canvas'
import { abrirCanvasNaTx, criarTelaNoCanvas, novaVersaoDaTela } from './canvas-service'
import {
  aplicarPropostas,
  LIMITE_DO_DIAGRAMA,
  pedidoDeFerramentaSchema,
  refSchema,
  type PedidoDeFerramenta,
  type RespostaDoParceiro,
} from './contrato'
import { mascararSegredos, mascararTextos, ROTULO_DO_PAPEL } from './especialistas'
import { modosDasFerramentas } from './ferramentas'
import { executarFerramenta } from './ferramentas-do-flow'
import { lerEscopo } from './model'
import { lerPainel, pedirEspecialistaPeloParceiro } from './turno'

type Tx = Prisma.TransactionClient

export const FERRAMENTAS_DA_SESSAO = [
  'propor_decisao',
  'abrir_pendencia',
  'registrar_material',
  'perguntar',
  'gravar_tela',
  'gravar_diagrama',
  'ler_material',
  'conhecimento',
  'demandas_parecidas',
  'ler_projeto',
  'chamar_especialista',
] as const
export type FerramentaDaSessao = (typeof FERRAMENTAS_DA_SESSAO)[number]

const LEITURAS = ['ler_material', 'conhecimento', 'demandas_parecidas', 'ler_projeto'] as const
type Leitura = (typeof LEITURAS)[number]
const ehLeitura = (n: FerramentaDaSessao): n is Leitura =>
  (LEITURAS as readonly string[]).includes(n)

const ESQUEMAS = {
  propor_decisao: z.object({
    texto: cortado(500),
    substitui: z.uuid().optional(),
    ref: refSchema.optional(),
  }),
  abrir_pendencia: z.object({ texto: cortado(500), bloqueia: z.boolean().default(false) }),
  registrar_material: z.object({
    titulo: cortado(200),
    tipo: z.enum(['referencia', 'pesquisa']),
    resumo: cortado(500).optional(),
    ref: refSchema.optional(),
  }),
  perguntar: z.object({
    texto: cortado(1000),
    opcoes: z.array(cortado(120)).max(4).default([]),
    bloqueia: z.boolean().default(false),
  }),
  // o atendente lê o arquivo `saida/telas/*.html` e manda o HTML
  gravar_tela: z.object({
    nome: cortado(80),
    trilha: cortado(60),
    formato: z.enum(['computador', 'celular']).default('computador'),
    html: z.string().min(1).max(LIMITE_DO_HTML_DA_TELA),
    resumo: cortado(120),
    sobre: z.number().int().min(1).optional(),
  }),
  gravar_diagrama: z.object({
    titulo: cortado(200),
    html: z.string().min(1).max(LIMITE_DO_DIAGRAMA),
    resumo: cortado(500).optional(),
  }),
  chamar_especialista: z.object({
    papel: z.enum(['seguranca', 'dados', 'interface', 'segunda_opiniao']),
    pergunta: cortado(500),
  }),
} as const

type Escrita = keyof typeof ESQUEMAS
type Entrada<N extends Escrita> = z.infer<(typeof ESQUEMAS)[N]>

const ehFerramenta = (v: string): v is FerramentaDaSessao =>
  (FERRAMENTAS_DA_SESSAO as readonly string[]).includes(v)

/** A entrada conferida (e cortada) de uma ferramenta; as leituras usam o mesmo pedido do turno de hoje. */
export function lerEntradaDaFerramenta(
  nome: string,
  entrada: unknown,
): { dados: unknown } | { erro: string } {
  if (!ehFerramenta(nome)) return { erro: `Ferramenta desconhecida: ${nome}.` }
  const objeto =
    typeof entrada === 'object' && entrada !== null && !Array.isArray(entrada) ? entrada : null
  if (objeto === null) return { erro: 'A entrada tem de ser um objeto.' }
  const lido = ehLeitura(nome)
    ? pedidoDeFerramentaSchema.safeParse({ ...objeto, ferramenta: nome })
    : ESQUEMAS[nome].safeParse(objeto)
  if (lido.success) return { dados: lido.data }
  const problema = lido.error.issues[0]
  return {
    erro: `Entrada inválida em ${nome}${problema?.path.length ? ` (${problema.path.join('.')})` : ''}: ${problema?.message ?? 'formato'}.`,
  }
}

export interface IdeiaDaSessao {
  id: string
  escopo: unknown
  ferramentas: unknown
  parceiro: string
}

export type AplicacaoDaFerramenta =
  | {
      resultado: unknown
      /** Rótulo do passo na resposta ao vivo ("Leu X", "Propôs a decisão "…""). */
      passo: string
      /** Refs que uma leitura devolveu: as que a decisão e o material desta resposta podem citar. */
      refs?: string[]
    }
  | { erro: string }

const curto = (t: string, n = 80) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)

const json = (v: unknown) => v as Prisma.InputJsonValue

/** A forma da resposta do turno, para reaproveitar as regras de `aplicarPropostas` (repetidos, `substitui`, refs). */
function resposta(propostas: Partial<RespostaDoParceiro['propostas']>): RespostaDoParceiro {
  return {
    mensagem: '-',
    ferramentasUsadas: [],
    propostas: { decisoes: [], pendencias: [], materiais: [], telas: [], ...propostas },
    continuar: false,
    pedidosDeFerramenta: [],
  }
}

/**
 * Aplica uma chamada de ferramenta da sessão, dentro da transação de quem chama (que já travou a ideia e conferiu
 * que ela está em conversa). `refs` são as refs que as leituras desta resposta devolveram.
 */
export async function aplicarFerramentaDaSessao(
  tx: Tx,
  ideia: IdeiaDaSessao,
  nome: string,
  entrada: unknown,
  agora: Date,
  refs: ReadonlySet<string> = new Set(),
): Promise<AplicacaoDaFerramenta> {
  const lido = lerEntradaDaFerramenta(nome, entrada)
  if ('erro' in lido) return lido
  const n = nome as FerramentaDaSessao
  const modos = modosDasFerramentas(ideia.ferramentas)
  if (ehLeitura(n)) {
    if (modos[n] === 'nao') return { erro: `A ferramenta ${n} está desligada nesta ideia.` }
    return ler(tx, ideia, lido.dados as PedidoDeFerramenta, agora)
  }
  // texto livre do agente mascarado (o HTML e os ids ficam como vieram, como na resposta do turno)
  const dados = mascararTextos(lido.dados)
  switch (n) {
    case 'propor_decisao':
      return proporDecisao(tx, ideia.id, dados as Entrada<'propor_decisao'>, agora, refs)
    case 'abrir_pendencia':
      return abrirPendencia(tx, ideia.id, dados as Entrada<'abrir_pendencia'>, agora)
    case 'registrar_material':
      return registrarMaterial(tx, ideia.id, dados as Entrada<'registrar_material'>, agora, refs)
    case 'perguntar':
      return perguntar(tx, ideia.id, dados as Entrada<'perguntar'>, agora)
    case 'gravar_tela':
    case 'gravar_diagrama':
      if (modos.diagramas_e_telas === 'nao') {
        return { erro: 'Diagramas e Canvas está desligada nesta ideia.' }
      }
      return n === 'gravar_tela'
        ? gravarTela(tx, ideia.id, dados as Entrada<'gravar_tela'>, agora)
        : gravarDiagrama(tx, ideia.id, dados as Entrada<'gravar_diagrama'>, agora)
    case 'chamar_especialista': {
      const e = dados as Entrada<'chamar_especialista'>
      const pedido = await pedirEspecialistaPeloParceiro(tx, ideia.id, ideia.parceiro, e, agora)
      if (!pedido) return { erro: 'A fila de especialistas desta ideia está cheia.' }
      return {
        resultado: { ok: true },
        passo: `Chamou: ${ROTULO_DO_PAPEL[e.papel]}`,
      }
    }
  }
}

async function ler(
  tx: Tx,
  ideia: IdeiaDaSessao,
  pedido: PedidoDeFerramenta,
  agora: Date,
): Promise<AplicacaoDaFerramenta> {
  const r = await executarFerramenta(
    tx,
    { id: ideia.id, escopo: lerEscopo(ideia.escopo) },
    pedido,
    agora,
  )
  if (!r.ok) return { erro: 'Fora do escopo desta ideia.' }
  await tx.consultaDeConhecimento.create({
    data: { finalidade: 'estudio', termos: r.termos, resultados: r.refs, criadaEm: agora },
  })
  return {
    resultado: r.resultado,
    passo: mascararSegredos(curto(passoDaLeitura(pedido), 160)),
    refs: r.refs,
  }
}

/**
 * O passo de uma leitura na resposta ao vivo. `ler_projeto` na sessão só confirma os repositórios liberados do
 * projeto (não lê arquivos): o passo diz isso, sem citar caminhos.
 */
export function passoDaLeitura(pedido: PedidoDeFerramenta): string {
  switch (pedido.ferramenta) {
    case 'ler_material':
      return `Leu ${pedido.caminhos.map((c) => c.caminho).join(', ')}`
    case 'ler_projeto':
      return 'Conferiu os repositórios do projeto'
    case 'conhecimento':
      return `Consultou o conhecimento: "${pedido.consulta}"`
    default:
      return `Buscou demandas parecidas: "${pedido.consulta}"`
  }
}

async function proporDecisao(
  tx: Tx,
  ideiaId: string,
  d: Entrada<'propor_decisao'>,
  agora: Date,
  refs: ReadonlySet<string>,
): Promise<AplicacaoDaFerramenta> {
  const r = aplicarPropostas({
    resposta: resposta({ decisoes: [d] }),
    painel: await lerPainel(tx, ideiaId),
    chamadas: new Set(),
    refsDevolvidas: refs,
  })
  const nova = r.novasDecisoes[0]
  if (nova === undefined) return { erro: 'Essa decisão já está no painel.' }
  // a do cliente (item de conhecimento confirmado) entra valendo, como na resposta do turno
  const itemId = /^item:([0-9a-f-]{36})@/i.exec(nova.ref ?? '')?.[1]
  const fonte =
    itemId === undefined
      ? undefined
      : (
          await tx.itemDeConhecimento.findFirst({
            where: { id: itemId, situacao: 'confirmado' },
            select: { titulo: true },
          })
        )?.titulo
  const doCliente = fonte !== undefined && nova.substituiId === null
  const registro = await tx.registroDaIdeia.create({
    data: {
      ideiaId,
      tipo: 'decisao',
      texto: nova.texto,
      estado: doCliente ? 'aprovada' : 'proposta',
      origem: json({
        sessaoAoVivo: true,
        ...(nova.ref !== null ? { ref: nova.ref } : {}),
        ...(doCliente ? { doCliente: true, fonte } : {}),
      }),
      substituiId: nova.substituiId,
      decididoEm: doCliente ? agora : null,
      criadoEm: agora,
    },
    select: { id: true },
  })
  return {
    resultado: { decisaoId: registro.id, estado: doCliente ? 'aprovada' : 'proposta' },
    passo: `Propôs a decisão "${curto(nova.texto)}"`,
  }
}

async function abrirPendencia(
  tx: Tx,
  ideiaId: string,
  p: Entrada<'abrir_pendencia'>,
  agora: Date,
): Promise<AplicacaoDaFerramenta> {
  const r = aplicarPropostas({
    resposta: resposta({ pendencias: [p] }),
    painel: await lerPainel(tx, ideiaId),
    chamadas: new Set(),
    refsDevolvidas: new Set(),
  })
  const nova = r.novasPendencias[0]
  if (nova === undefined) return { erro: 'Essa pendência já está aberta no painel.' }
  const registro = await tx.registroDaIdeia.create({
    data: {
      ideiaId,
      tipo: 'pendencia',
      texto: nova.texto,
      estado: 'aberta',
      bloqueia: nova.bloqueia,
      origem: json({ sessaoAoVivo: true }),
      criadoEm: agora,
    },
    select: { id: true },
  })
  return {
    resultado: { pendenciaId: registro.id },
    passo: `Abriu a pendência "${curto(nova.texto)}"`,
  }
}

async function registrarMaterial(
  tx: Tx,
  ideiaId: string,
  m: Entrada<'registrar_material'>,
  agora: Date,
  refs: ReadonlySet<string>,
): Promise<AplicacaoDaFerramenta> {
  const r = aplicarPropostas({
    resposta: resposta({ materiais: [m] }),
    painel: await lerPainel(tx, ideiaId),
    chamadas: new Set(),
    refsDevolvidas: refs,
  })
  const novo = r.novosMateriais[0]
  if (novo === undefined) return { erro: 'Já existe um material com esse título.' }
  const material = await tx.materialDaIdeia.create({
    data: {
      ideiaId,
      tipo: novo.tipo,
      titulo: novo.titulo,
      origem: json({ ref: novo.ref, resumo: novo.resumo }),
      criadoEm: agora,
    },
    select: { id: true },
  })
  return {
    resultado: { materialId: material.id },
    passo: `Registrou o material "${curto(novo.titulo)}"`,
  }
}

async function perguntar(
  tx: Tx,
  ideiaId: string,
  p: Entrada<'perguntar'>,
  agora: Date,
): Promise<AplicacaoDaFerramenta> {
  const pergunta = json({ texto: p.texto, opcoes: p.opcoes, bloqueia: p.bloqueia })
  await tx.respostaAoVivo.upsert({
    where: { ideiaId },
    create: { ideiaId, estado: 'Perguntando…', pergunta, iniciadaEm: agora, ultimoEventoEm: agora },
    update: { pergunta },
  })
  return {
    resultado: { ok: true, nota: 'A pergunta aparece ao dono no fim da resposta.' },
    passo: `Perguntou: "${curto(p.texto)}"`,
  }
}

async function gravarTela(
  tx: Tx,
  ideiaId: string,
  t: Entrada<'gravar_tela'>,
  agora: Date,
): Promise<AplicacaoDaFerramenta> {
  // o nome é texto do agente (o `mascararTextos` pula a chave `nome`)
  const nome = mascararSegredos(t.nome)
  const canvasId =
    (await tx.canvas.findUnique({ where: { ideiaId }, select: { id: true } }))?.id ??
    (await abrirCanvasNaTx(tx, ideiaId, agora)).canvasId
  const existentes = await tx.telaDoCanvas.findMany({
    where: { canvasId, removidaNoDoopEm: null },
    select: { id: true, nome: true },
  })
  const mesma = existentes.find((e) => normalizado(e.nome) === normalizado(nome))
  try {
    if (mesma) {
      const v = await novaVersaoDaTela(
        tx,
        mesma.id,
        {
          html: t.html,
          resumo: t.resumo,
          autor: 'conversa',
          ...(t.sobre !== undefined ? { sobre: t.sobre } : {}),
        },
        agora,
      )
      return {
        resultado: { telaId: mesma.id, versao: v.numero, desatualizada: v.desatualizada },
        passo: `Publicou no Canvas: ${mesma.nome} (v${v.numero})`,
      }
    }
    const criada = await criarTelaNoCanvas(tx, canvasId, {
      nome,
      trilha: t.trilha,
      formato: t.formato,
      html: t.html,
      resumo: t.resumo,
      autor: 'conversa',
    })
    return {
      resultado: { telaId: criada.telaId, versao: 1 },
      passo: `Publicou no Canvas: ${nome}`,
    }
  } catch (erro) {
    if (erro instanceof ErroDeDominio) return { erro: erro.message }
    throw erro
  }
}

async function gravarDiagrama(
  tx: Tx,
  ideiaId: string,
  d: Entrada<'gravar_diagrama'>,
  agora: Date,
): Promise<AplicacaoDaFerramenta> {
  const r = aplicarPropostas({
    resposta: resposta({
      materiais: [
        {
          titulo: d.titulo,
          tipo: 'diagrama',
          arquivo: 'saida/diagramas/sessao.html',
          ...(d.resumo !== undefined ? { resumo: d.resumo } : {}),
        },
      ],
    }),
    painel: await lerPainel(tx, ideiaId),
    chamadas: new Set(),
    refsDevolvidas: new Set(),
    desenhosLiberados: true,
  })
  const novo = r.novosMateriais[0]
  if (novo === undefined) return { erro: 'Já existe um material com esse título.' }
  const material = await tx.materialDaIdeia.create({
    data: {
      ideiaId,
      tipo: 'diagrama',
      titulo: novo.titulo,
      origem: json({ ref: null, resumo: novo.resumo }),
      html: d.html,
      criadoEm: agora,
    },
    select: { id: true },
  })
  return {
    resultado: { materialId: material.id },
    passo: `Publicou o diagrama: ${curto(novo.titulo)}`,
  }
}
