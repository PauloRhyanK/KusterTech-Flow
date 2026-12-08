/**
 * Recepção HTTP do worker da Fábrica 2.0: autentica pelo token `fw_`, valida o corpo e chama o serviço.
 * Sem sessão de usuário: o token é a autorização.
 */
import { z } from 'zod'
import { MOTIVOS_SEM_PR } from './etapas'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { guardarArquivo } from '@/modules/demandas/service'
import type { EntradaDaRecepcao } from '@/modules/fabrica/recepcao'
import { urlGithub } from '@/modules/fabrica/contrato'
import {
  aplicarConsertosDoRetrato,
  pegarConsertoParaOWorker,
} from '@/modules/fila-de-publicacao/consertos'
import { moduloAtivo } from '@/lib/modulos'
import { pegarTurnoDaConversa } from '@/modules/estudio/turno'
import { htmlDaTelaDaDemanda, telasDaDemanda } from '@/modules/estudio/telas-da-demanda'
import { resumirErroParaLog } from '@/modules/github/model'
import { ehTurno, pegarTurno, receberResultadoDoTurno, sinalizarTurno } from './planejamento'
import { nomeDaImagemDaComparacao } from './contrato-do-planejamento'
import { capacidadesDoTeste } from './teste'
import { bloqueia, lerToolkit } from './toolkit'
import {
  LIMITE_DO_DESENHO,
  ehExecucaoDeDesenho,
  guardarDesenhoDaExecucao,
  registrarContas,
  registrarLoginVencido,
  registrarToolkit,
  autenticarWorker,
  pegarTarefa,
  receberResultado,
  sinalizar,
  type TarefaParaWorker,
} from './service'

type Saida<S extends number> = { status: S; corpo: object }

export const LIMITE_DO_CORPO_DO_WORKER = 16_384
/** O turno do planejador traz o plano inteiro (conteúdo e etapas). */
export const LIMITE_DO_CORPO_DO_TURNO = 65_536
/**
 * O `consolidar` do plano mestre (E13a): o pior caso válido (8 demandas com 10 critérios e 10 itens fora do
 * escopo de 300 caracteres) passa de 300 KB com os acentos escapados pelo worker. O mesmo número de `estudio.py`.
 */
export const LIMITE_DO_CORPO_DO_CONSOLIDAR = 384 * 1024
/** O desenho traz o HTML inteiro (escapado no JSON pode crescer). */
export const LIMITE_DO_CORPO_DO_DESENHO = 2 * LIMITE_DO_DESENHO
/**
 * Turno do Estúdio com "Diagramas e Canvas" liberada (E9): a resposta traz até 8 HTML de `saida/` (o do Archify
 * passa de 800 KB); o worker corta o JSON dos arquivos em 4 MB (o mesmo número de `estudio.py`).
 */
export const LIMITE_DOS_ARQUIVOS_DO_TURNO = 4_000_000
export const LIMITE_DO_CORPO_DO_TURNO_COM_DESENHOS =
  LIMITE_DO_CORPO_DO_TURNO + LIMITE_DOS_ARQUIVOS_DO_TURNO
/**
 * Quanto a rota do resultado lê da rede: o maior dos limites. Cada tipo de execução confere o seu em
 * `lerCorpo`; ler menos cortaria o JSON de um desenho ou de um plano e viraria "corpo inválido".
 */
export const LIMITE_DA_LEITURA_DO_RESULTADO = Math.max(
  LIMITE_DO_CORPO_DO_DESENHO,
  LIMITE_DO_CORPO_DO_TURNO,
  LIMITE_DO_CORPO_DO_TURNO_COM_DESENHOS,
  LIMITE_DO_CORPO_DO_CONSOLIDAR,
)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NAO_AUTORIZADO = { erro: 'Não autorizado.' }
const NAO_ENCONTRADA = { erro: 'Não encontrada.' }
const INVALIDO = { status: 422, corpo: { erro: 'Corpo inválido.' } } as const
const texto = (max: number) => z.string().min(1).max(max)
const geracao = z.number().int().min(1)
const SHA = z.string().regex(/^[0-9a-f]{40}$/)
/** O fim da saída de uma verificação vermelha; o worker já cortou e tirou os caracteres de controle. */
export const LIMITE_DA_SAIDA_DA_VERIFICACAO = 4000
const semControle = (t: string) =>
  [...t].every((c) => {
    const n = c.charCodeAt(0)
    return c === '\n' || c === '\t' || (n >= 0x20 && n !== 0x7f)
  })
const saidaDaVerificacao = texto(LIMITE_DA_SAIDA_DA_VERIFICACAO).refine(semControle)

export const resultadoSchema = z.discriminatedUnion('tipo', [
  z.strictObject({
    tipo: z.literal('pr_aberto'),
    prUrl: z
      .string()
      .max(300)
      .regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/),
    /** A checagem rápida estourou o tempo e o PR saiu sem ela (a Saúde mostra). */
    semChecagem: z.literal(true).optional(),
  }),
  z.strictObject({
    tipo: z.literal('sem_pr'),
    motivo: z.enum(MOTIVOS_SEM_PR).optional(),
    resumo: texto(1000).optional(),
  }),
  z.strictObject({ tipo: z.literal('falha_tecnica'), motivo: texto(500) }),
  z.strictObject({
    tipo: z.literal('limite_de_uso'),
    retornoEm: z.string().datetime({ offset: true }).nullable(),
  }),
  z.strictObject({ tipo: z.literal('erro_de_configuracao'), motivo: texto(500) }),
  z.strictObject({ tipo: z.literal('saida_invalida'), motivo: texto(500) }),
  z.strictObject({ tipo: z.literal('cancelada') }),
  z.strictObject({ tipo: z.literal('incerto') }),
  z.strictObject({
    tipo: z.literal('verificacao'),
    sha: SHA,
    codigo: z.number().int(),
    saida: saidaDaVerificacao.optional(),
    /** O main usado na verificação (F2a): o PR foi verificado juntado com ele. Worker antigo não manda. */
    shaBase: SHA.optional(),
  }),
  // etapa de desenho: o HTML vem no envio e vira arquivo da demanda antes de virar resultado
  z.strictObject({ tipo: z.literal('desenho'), html: z.string().min(1).max(LIMITE_DO_DESENHO) }),
  z.strictObject({
    tipo: z.literal('revisao'),
    sha: SHA,
    veredito: z.object({
      resultado: z.enum(['aprovado', 'correcoes']),
      achados: z
        .array(z.object({ arquivo: z.string().max(300), motivo: z.string().max(1000) }))
        .max(50)
        .optional(),
      criterios: z
        .array(z.object({ indice: z.number().int().min(0), cumprido: z.boolean() }))
        .max(50)
        .optional(),
    }),
  }),
])

export const resultadoDoTurnoSchema = z.discriminatedUnion('tipo', [
  z.strictObject({
    tipo: z.literal('turno'),
    modelo: texto(80),
    saida: z.unknown(),
    // E9: HTML de `saida/` (caminho → HTML); o Estúdio valida e só usa com a ferramenta liberada
    arquivos: z.record(z.string().max(200), z.string()).optional(),
    // E21: uso das ferramentas do CLI contado pelo worker; dado de fora, lido por `lerFerramentasDoCli`
    // (fora do formato é descartado sem derrubar o turno)
    ferramentasDoCli: z.unknown().optional(),
  }),
  z.strictObject({ tipo: z.literal('falha_tecnica'), motivo: texto(500) }),
  z.strictObject({
    tipo: z.literal('limite_de_uso'),
    retornoEm: z.string().datetime({ offset: true }).nullable(),
  }),
  z.strictObject({ tipo: z.literal('erro_de_configuracao'), motivo: texto(500) }),
  z.strictObject({ tipo: z.literal('saida_invalida'), motivo: texto(500) }),
  z.strictObject({ tipo: z.literal('cancelada') }),
  z.strictObject({ tipo: z.literal('incerto') }),
])
/** Tokens que o agente usou na execução (opcional; painel de Desempenho). */
const tokens = z.number().int().min(0).max(1e9).optional()

/** Custo em US$ que a CLI informou (opcional: sem ele, o custo da execução ou do turno fica nulo). */
const custoUsd = z.number().min(0).max(1e6).optional()

const envioDoTurnoSchema = z.strictObject({
  idExterno: texto(100),
  geracao,
  resultado: resultadoDoTurnoSchema,
  tokens,
  custoUsd,
})

const envioSchema = z.strictObject({
  idExterno: texto(100),
  geracao,
  resultado: resultadoSchema,
  tokens,
  custoUsd,
})
const sinalSchema = z.strictObject({ geracao })

function falhaInterna(erro: unknown, o: string): Saida<500> {
  log.error({ erro: resumirErroParaLog(erro) }, `recepção do worker da Fábrica falhou: ${o}`)
  return { status: 500, corpo: { erro: 'Falha interna.' } }
}

/** Lê e valida o corpo JSON; devolve a saída de erro ou os dados. */
export async function lerCorpo<T>(
  e: EntradaDaRecepcao,
  schema: z.ZodType<T>,
  limite: number = LIMITE_DO_CORPO_DO_WORKER,
): Promise<{ erro: Saida<413 | 415 | 422> } | { dados: T }> {
  if (!(e.contentType ?? '').toLowerCase().includes('application/json')) {
    return { erro: { status: 415, corpo: { erro: 'Envie o corpo como application/json.' } } }
  }
  const grande = {
    status: 413,
    corpo: { erro: `Corpo maior que ${Math.round(limite / 1024)} KB.` },
  } as const
  if (e.contentLength !== null && Number(e.contentLength) > limite) return { erro: grande }
  const bruto = await e.corpo()
  if (Buffer.byteLength(bruto, 'utf8') > limite) return { erro: grande }
  let json: unknown
  try {
    json = JSON.parse(bruto)
  } catch {
    return { erro: INVALIDO }
  }
  const lido = schema.safeParse(json)
  return lido.success ? { dados: lido.data } : { erro: INVALIDO }
}

/**
 * `capacidades` vem do cabeçalho `X-Fabrica-Capacidades` (separadas por vírgula): só o worker que declara
 * `planejamento` recebe turnos do planejador e do crítico, e eles vêm antes das etapas (o dono espera);
 * só o que declara `estudio` recebe o turno de conversa do Estúdio, antes de todos; o que declara também
 * `so-estudio` recebe só esse turno (fica reservado para a conversa).
 */
export async function pedirTarefa(
  authorization: string | null,
  agora: Date,
  capacidades: string | null = null,
  toolkit: string | null = null,
  /** `X-Fabrica-Contas` (P3): contas com login conferido neste worker; sem ele, só a principal. */
  contas: string | null = null,
  /** `X-Fabrica-Isolamento`: `caixa` quando o agente roda em contêiner (o login do aparelho serve a vários workers). */
  isolamento: string | null = null,
  /** `X-Fabrica-Login-Vencido`: contas cujo login venceu; sem o cabeçalho, nenhuma. */
  loginVencido: string | null = null,
): Promise<Saida<200 | 401 | 500>> {
  try {
    const worker = await autenticarWorker(authorization)
    if (worker === null) return { status: 401, corpo: NAO_AUTORIZADO }
    const declaradas = (capacidades ?? '').split(',').map((c) => c.trim())
    const planeja = declaradas.includes('planejamento')
    // `teste` ou `teste=dono/repo;dono/outro`: o worker tem o Playwright, o usuário só de leitura e o
    // endereço desses sites (M5b); `teste-temporario`: sobe o app do commit com dados falsos
    const capacidadeDoTeste = capacidadesDoTeste(declaradas)
    const testa = capacidadeDoTeste.site !== false
    const reposDoTeste = capacidadeDoTeste.site === false ? null : capacidadeDoTeste.site
    // `X-Fabrica-Toolkit`: perfis sem ferramenta neste worker (M4e); fica guardado para a Operação
    const faltando = lerToolkit(toolkit)
    await registrarToolkit(worker.id, faltando)
    await registrarContas(worker.id, contas, agora, isolamento)
    await registrarLoginVencido(worker.id, loginVencido, agora)
    const bloqueado = (perfil: string) => bloqueia(faltando, perfil)
    // `estudio`: o worker roda o turno de conversa do Estúdio; ele vem antes de tudo (o dono está na
    // conversa), mas nada em execução é interrompido (decisão 4)
    const conversa = declaradas.includes('estudio') && moduloAtivo('estudio')
    // `so-estudio`: o worker reservado para a conversa do Estúdio não pega mais nada, para estar livre
    // quando o dono escrever
    if (declaradas.includes('so-estudio')) {
      const turno = conversa ? await pegarTurnoDaConversa(worker.id, agora, bloqueado) : null
      return { status: 200, corpo: { tarefa: turno ? await comTelas(turno) : null } }
    }
    const tarefa: TarefaParaWorker | null =
      (conversa ? await pegarTurnoDaConversa(worker.id, agora, bloqueado) : null) ??
      (planeja || testa || capacidadeDoTeste.temporario
        ? await pegarTurno(
            worker.id,
            agora,
            bloqueado,
            testa,
            planeja,
            reposDoTeste,
            capacidadeDoTeste.temporario,
          )
        : null) ??
      (await pegarTarefa(worker.id, agora, bloqueado))
    return { status: 200, corpo: { tarefa: tarefa ? await comTelas(tarefa) : null } }
  } catch (erro) {
    return falhaInterna(erro, 'tarefa')
  }
}

/** A etapa de código de uma demanda com telas do Estúdio leva a lista delas (E10); as outras, nada. */
async function comTelas(tarefa: TarefaParaWorker): Promise<TarefaParaWorker> {
  if (tarefa.finalidade !== 'executar' || tarefa.tipoDaEtapa !== 'implementacao') return tarefa
  const etapa = await db.etapaOperacional.findUnique({
    where: { id: tarefa.etapaId },
    select: {
      revisao: { select: { plano: { select: { demanda: { select: { telasAprovadas: true } } } } } },
    },
  })
  const telas = await telasDaDemanda(db, etapa?.revisao.plano.demanda.telasAprovadas ?? [])
  if (telas.length === 0) return tarefa
  return {
    ...tarefa,
    telas: telas.map((t) => ({
      versaoId: t.versaoId,
      nome: t.nome,
      numero: t.numero,
      arquivo: t.arquivo,
    })),
  }
}

/**
 * O HTML de uma tela aprovada para o worker (E10): só a execução aberta (reserva viva) do próprio worker, de uma
 * etapa de implementação, e só versão em `telasAprovadas` da demanda dela. Qualquer outro caso: 404, sem dizer
 * por quê. O worker grava o HTML em disco como referência; nunca o executa.
 */
export async function telaDaExecucao(
  authorization: string | null,
  execucaoId: string,
  versaoId: string,
  agora: Date,
): Promise<{ status: 200 | 401 | 404 | 500; html?: string; corpo?: object }> {
  try {
    const worker = await autenticarWorker(authorization)
    if (worker === null) return { status: 401, corpo: NAO_AUTORIZADO }
    if (!UUID.test(execucaoId) || !UUID.test(versaoId))
      return { status: 404, corpo: NAO_ENCONTRADA }
    const e = await db.execucaoOperacional.findFirst({
      where: {
        id: execucaoId,
        workerId: worker.id,
        encerradaEm: null,
        reservaExpiraEm: { gt: agora },
      },
      select: {
        etapa: {
          select: {
            tipo: true,
            revisao: {
              select: { plano: { select: { demanda: { select: { telasAprovadas: true } } } } },
            },
          },
        },
      },
    })
    if (!e || e.etapa.tipo !== 'implementacao') return { status: 404, corpo: NAO_ENCONTRADA }
    const html = await htmlDaTelaDaDemanda(
      db,
      e.etapa.revisao.plano.demanda.telasAprovadas,
      versaoId,
    )
    if (html === null) return { status: 404, corpo: NAO_ENCONTRADA }
    return { status: 200, html }
  } catch (erro) {
    return falhaInterna(erro, 'tela da execução')
  }
}

export async function receberSinal(
  execucaoId: string,
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<Saida<200 | 401 | 404 | 409 | 413 | 415 | 422 | 500>> {
  try {
    const worker = await autenticarWorker(e.authorization)
    if (worker === null) return { status: 401, corpo: NAO_AUTORIZADO }
    const lido = await lerCorpo(e, sinalSchema)
    if ('erro' in lido) return lido.erro
    if (!UUID.test(execucaoId)) return { status: 404, corpo: { erro: 'Execução não encontrada.' } }
    const r = (await ehTurno(execucaoId))
      ? await sinalizarTurno(worker.id, execucaoId, lido.dados.geracao, agora)
      : await sinalizar(worker.id, execucaoId, lido.dados.geracao, agora)
    // obsoleto: a reserva não é mais deste worker; ele deve parar a execução
    return r === 'renovado'
      ? { status: 200, corpo: { resultado: r } }
      : { status: 409, corpo: { resultado: r } }
  } catch (erro) {
    return falhaInterna(erro, 'sinal')
  }
}

/**
 * Limite do corpo do resultado de um turno: o `desenhar` do Estúdio traz uma tela inteira (o do desenho, E8a); a
 * conversa com "Diagramas e Canvas" liberada quando o turno começou, os arquivos de `saida/` (E9); o resto, o de
 * sempre.
 */
async function limiteDoTurno(turnoId: string): Promise<number> {
  const turno = await db.turnoDePlanejamento.findUnique({
    where: { id: turnoId },
    select: { finalidade: true, ferramentas: true },
  })
  if (turno?.finalidade === 'desenhar') return LIMITE_DO_CORPO_DO_DESENHO
  // o detalhamento de uma etapa responde um plano mestre do mesmo tamanho
  if (turno?.finalidade === 'consolidar' || turno?.finalidade === 'detalhar_etapa') {
    return LIMITE_DO_CORPO_DO_CONSOLIDAR
  }
  if (turno?.finalidade !== 'conversar') return LIMITE_DO_CORPO_DO_TURNO
  const liberadas = (turno.ferramentas as { liberadas?: unknown } | null)?.liberadas
  return Array.isArray(liberadas) && liberadas.includes('diagramas_e_telas')
    ? LIMITE_DO_CORPO_DO_TURNO_COM_DESENHOS
    : LIMITE_DO_CORPO_DO_TURNO
}

export async function receberResultadoDoWorker(
  execucaoId: string,
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<Saida<200 | 401 | 404 | 409 | 413 | 415 | 422 | 500>> {
  try {
    const worker = await autenticarWorker(e.authorization)
    if (worker === null) return { status: 401, corpo: NAO_AUTORIZADO }
    if (!UUID.test(execucaoId)) return { status: 404, corpo: { erro: 'Execução não encontrada.' } }
    let r: Awaited<ReturnType<typeof receberResultado>>
    if (await ehTurno(execucaoId)) {
      const lido = await lerCorpo(e, envioDoTurnoSchema, await limiteDoTurno(execucaoId))
      if ('erro' in lido) return lido.erro
      r = await receberResultadoDoTurno(worker.id, { ...lido.dados, turnoId: execucaoId }, agora)
    } else {
      const desenho = await ehExecucaoDeDesenho(execucaoId)
      const lido = await lerCorpo(e, envioSchema, desenho ? LIMITE_DO_CORPO_DO_DESENHO : undefined)
      if ('erro' in lido) return lido.erro
      const { resultado, ...resto } = lido.dados
      if (resultado.tipo === 'desenho') {
        const guardado = await guardarDesenhoDaExecucao(worker.id, execucaoId, resultado.html)
        if (guardado === null) return { status: 409, corpo: { resultado: 'obsoleto' } }
        r = await receberResultado(
          worker.id,
          { ...resto, execucaoId, resultado: { tipo: 'desenho', arquivoId: guardado.arquivoId } },
          agora,
        )
      } else {
        r = await receberResultado(worker.id, { ...resto, resultado, execucaoId }, agora)
      }
    }
    return r === 'conflito'
      ? { status: 409, corpo: { resultado: r } }
      : { status: 200, corpo: { resultado: r } }
  } catch (erro) {
    return falhaInterna(erro, 'resultado')
  }
}

/**
 * Uma captura do teste no navegador (M5b): PNG de computador ou celular, do turno de teste aberto deste
 * worker. Vira arquivo CAPTURA da demanda (o id vem do worker: reenviar não duplica).
 */
export async function receberCapturaDoTeste(
  authorization: string | null,
  turnoId: string,
  query: URLSearchParams,
  headers: Headers,
  corpo: ReadableStream<Uint8Array> | null,
): Promise<Saida<200 | 201 | 401 | 404 | 409 | 411 | 413 | 415 | 422 | 500>> {
  try {
    const worker = await autenticarWorker(authorization)
    if (worker === null) return { status: 401, corpo: NAO_AUTORIZADO }
    if (!UUID.test(turnoId)) return { status: 404, corpo: { erro: 'Turno não encontrado.' } }
    const id = query.get('id') ?? ''
    const tela = query.get('tela')
    // E20: `aprovada` e `diferenca` são as imagens da comparação visual da rota `indice` (só no computador)
    const papel = query.get('papel') ?? 'implementada'
    const indice = query.get('indice')
    const daComparacao = papel === 'aprovada' || papel === 'diferenca'
    if (
      !UUID.test(id) ||
      (tela !== 'desktop' && tela !== 'celular') ||
      (papel !== 'implementada' && !daComparacao) ||
      (daComparacao && (tela !== 'desktop' || indice === null || !/^\d$/.test(indice)))
    ) {
      return { status: 422, corpo: { erro: 'Parâmetros inválidos.' } }
    }
    const comprimento = headers.get('content-length')
    if (comprimento === null || !/^\d{1,9}$/.test(comprimento)) {
      return { status: 411, corpo: { erro: 'Informe o Content-Length.' } }
    }
    if (corpo === null) return { status: 422, corpo: { erro: 'Corpo inválido.' } }
    const turno = await db.turnoDePlanejamento.findUnique({
      where: { id: turnoId },
      select: {
        demandaId: true,
        workerId: true,
        encerradoEm: true,
        finalidade: true,
        comparacoes: true,
      },
    })
    if (
      !turno ||
      turno.demandaId === null ||
      turno.workerId !== worker.id ||
      turno.encerradoEm !== null ||
      turno.finalidade !== 'testar'
    ) {
      return { status: 409, corpo: { resultado: 'obsoleto' } }
    }
    // só a comparação que a tarefa pediu (e não deixou de fora): o disco não cresce com imagem avulsa
    if (daComparacao && !comparacaoPedida(turno.comparacoes, Number(indice))) {
      return { status: 422, corpo: { erro: 'Comparação não pedida.' } }
    }
    const r = await guardarArquivo({
      demandaId: turno.demandaId,
      arquivoId: id,
      tipo: daComparacao ? 'comparacao' : 'captura',
      nome: daComparacao ? nomeDaImagemDaComparacao(Number(indice), papel) : `${tela}.png`,
      conteudo: (headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase(),
      tamanhoDeclarado: Number(comprimento),
      corpo,
      tela,
      enviadoPor: 'fabrica',
    })
    return { status: r.status, corpo: r.corpo }
  } catch (erro) {
    return falhaInterna(erro, 'captura')
  }
}

const comparacaoPedida = (pedidas: unknown, indice: number) =>
  Array.isArray(pedidas) &&
  pedidas.some(
    (p) =>
      (p as { indice?: unknown }).indice === indice &&
      (p as { motivo?: unknown }).motivo === undefined,
  )

// ---------------------------------------------------------------- consertos de publicação (M6)

const resultadoDoConsertoSchema = z.strictObject({
  estado: z.enum(['com_pr', 'desistiu']),
  prUrl: urlGithub.nullable(),
  motivo: z.string().min(1).max(300).nullable(),
})

const instanteDoContrato = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z')

/** O worker pega o conserto de publicação aberto mais antigo; `{ conserto: null }` sem nenhum. */
export async function pegarConsertoDoWorker(
  authorization: string | null,
  agora: Date,
): Promise<Saida<200 | 401 | 500>> {
  try {
    if ((await autenticarWorker(authorization)) === null) {
      return { status: 401, corpo: NAO_AUTORIZADO }
    }
    return { status: 200, corpo: { conserto: await pegarConsertoParaOWorker(agora) } }
  } catch (erro) {
    return falhaInterna(erro, 'conserto')
  }
}

/**
 * O que o worker fez com o conserto: `com_pr` (com o PR) ou `desistiu`. Segue o mesmo caminho do retrato
 * do kit antigo (`aplicarConsertosDoRetrato`): só avança, e id desconhecido é ignorado.
 */
export async function receberConsertoDoWorker(
  consertoId: string,
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<Saida<200 | 401 | 404 | 413 | 415 | 422 | 500>> {
  try {
    if ((await autenticarWorker(e.authorization)) === null) {
      return { status: 401, corpo: NAO_AUTORIZADO }
    }
    if (!UUID.test(consertoId)) return { status: 404, corpo: { erro: 'Conserto não encontrado.' } }
    const lido = await lerCorpo(e, resultadoDoConsertoSchema)
    if ('erro' in lido) return lido.erro
    if (lido.dados.estado === 'com_pr' && lido.dados.prUrl === null) return INVALIDO
    await aplicarConsertosDoRetrato(
      [{ id: consertoId, runId: null, em: instanteDoContrato(agora), ...lido.dados }],
      agora,
    )
    return { status: 200, corpo: { resultado: 'aplicado' } }
  } catch (erro) {
    return falhaInterna(erro, 'resultado do conserto')
  }
}
