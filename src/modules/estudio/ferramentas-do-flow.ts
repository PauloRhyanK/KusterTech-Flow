/**
 * As ferramentas do parceiro executadas no Flow (E5): conhecimento, demandas parecidas e a autorização de
 * leitura de um projeto. Tudo é filtrado pelo escopo **atual** da ideia, primeiro no SQL e de novo item a
 * item com `escopoPermitido`. O resultado é dado para o agente (nunca instrução) e cada resultado leva a
 * `ref` que o contrato aceita: só refs devolvidas aqui podem virar fonte ou decisão "Do cliente".
 */
import { Prisma } from '@prisma/client'
import { termosDaBusca } from '@/modules/conhecimento/model'
import { itensNoEscopo, trechosNoEscopo } from '@/modules/conhecimento/service'
import { fichaDaDemanda, type FichaDaDemanda } from '@/modules/demandas/busca/model'
import {
  fonteDaFicha,
  SELECAO_DA_FICHA,
  type LinhaDaDemanda,
} from '@/modules/demandas/busca/service'
import { refSchema, type PedidoDeFerramenta } from './contrato'
import {
  arquivosParecidos,
  conteudoDaPastaMaisProxima,
  textoDosFragmentos,
} from './indice-do-pacote'
import { escopoPermitido, type EscopoDaIdeia } from './model'
import { LIMITE_DO_MATERIAL, lerSecao } from './secao'

type Tx = Prisma.TransactionClient

/** Chamadas de ferramenta por turno (3 rodadas × 3 pedidos). */
export const MAX_CHAMADAS_POR_TURNO = 9
export const MAX_ITENS = 8
export const MAX_TRECHOS = 5
export const MAX_DEMANDAS = 8

export type ResultadoDeFerramenta =
  | {
      ferramenta: 'conhecimento'
      itens: { ref: string; titulo: string; resumo: string; situacao: string }[]
      trechos: { ref: string; fonte: string; trecho: string; inicioSeg: number | null }[]
    }
  | { ferramenta: 'demandas_parecidas'; demandas: (FichaDaDemanda & { ref: string })[] }
  /** O worker lê os repositórios; o Flow só autoriza. */
  | { ferramenta: 'ler_projeto'; repositorios: string[] }
  /** Arquivos (ou seções `##`) do pacote anexado, lidos aqui; o texto é dado, nunca instrução. */
  | { ferramenta: 'ler_material'; arquivos: ArquivoLido[] }

export type ArquivoLido =
  | { caminho: string; secao?: string; texto: string; cortado: boolean; ref?: string }
  /**
   * `parecidos`: os arquivos que existem na mesma pasta (ou com o mesmo nome em outra), para não adivinhar de novo;
   * `totalDeParecidos` só quando a lista veio cortada.
   */
  | { caminho: string; erro: 'nao_existe'; parecidos?: string[]; totalDeParecidos?: number }
  /** O arquivo existe no pacote, mas ainda não tem texto (PDF esperando a transcrição): pedir de novo agora não adianta. */
  | { caminho: string; erro: 'processando' }
  /** Pedido de uma pasta (caminho terminado em `/`): os arquivos dela, sem o texto; `cortado` quando passou do teto. */
  | { caminho: string; pasta: true; arquivos: string[]; total: number; cortado: boolean }
  | { caminho: string; erro: 'secao_nao_existe'; secoes: string[] }

export interface IdeiaDaFerramenta {
  id: string
  escopo: EscopoDaIdeia
}

export type ExecucaoDaFerramenta =
  | {
      ok: true
      resultado: ResultadoDeFerramenta
      refs: string[]
      termos: number
      /** Guardado na chamada (`ler_projeto`: o projeto e os caminhos pedidos, para conferir a leitura). */
      extras?: { projetoId: string; pedidos: string[] }
    }
  | { ok: false; motivo: 'fora_do_escopo' }

/** Lista para `IN (...)`: vazia vira um valor que nunca casa. */
const lista = (ids: readonly string[]) => Prisma.join(ids.length > 0 ? [...ids] : [''])

/**
 * Escopo da ideia no SQL, sobre o alias de uma tabela com `clienteId` e `projetoId`: da empresa só com
 * padrões; do cliente marcado; do projeto marcado; ou de projeto cujos clientes estão todos marcados (a
 * mesma regra de `escopoPermitido`, que confere de novo cada linha).
 */
function ondeNoEscopo(alias: string, escopo: EscopoDaIdeia): Prisma.Sql {
  const a = Prisma.raw(alias)
  const clientes = lista(escopo.clientes)
  // projeto arquivado fica de fora, como na busca de demandas (`pedirBusca`)
  return Prisma.sql`(
    ${a}."projetoId" IS NULL
    OR EXISTS (SELECT 1 FROM "Projeto" p WHERE p.id = ${a}."projetoId" AND p."arquivadoEm" IS NULL)
  ) AND (
    (${a}."projetoId" IS NULL AND ${a}."clienteId" IS NULL AND ${escopo.padroes})
    OR (${a}."projetoId" IS NULL AND ${a}."clienteId" IN (${clientes}))
    OR (${a}."projetoId" IN (${lista(escopo.projetos)}))
    OR (
      ${a}."projetoId" IS NOT NULL
      AND (${a}."clienteId" IS NULL OR ${a}."clienteId" IN (${clientes}))
      AND EXISTS (SELECT 1 FROM "ProjetoCliente" pc WHERE pc."projetoId" = ${a}."projetoId")
      AND NOT EXISTS (
        SELECT 1 FROM "ProjetoCliente" pc
        WHERE pc."projetoId" = ${a}."projetoId" AND pc."clienteId" NOT IN (${clientes})
      )
    )
  )`
}

/** A versão entra na ref só com os caracteres que o contrato aceita. */
const refDoItem = (id: string, versao: string) =>
  `item:${id}@${versao.replace(/[^\w.-]/g, '-').slice(0, 40) || '0'}`

async function clientesDosProjetos(tx: Tx, ids: (string | null)[]): Promise<Map<string, string[]>> {
  const projetos = [...new Set(ids.filter((id): id is string => id !== null))]
  const linhas = await tx.projetoCliente.findMany({
    where: { projetoId: { in: projetos } },
    select: { projetoId: true, clienteId: true },
  })
  const mapa = new Map<string, string[]>()
  for (const l of linhas) mapa.set(l.projetoId, [...(mapa.get(l.projetoId) ?? []), l.clienteId])
  return mapa
}

async function conhecimento(
  tx: Tx,
  ideia: IdeiaDaFerramenta,
  consulta: string,
  agora: Date,
): Promise<ExecucaoDaFerramenta> {
  const termos = termosDaBusca(consulta)
  const [itens, trechos] = await Promise.all([
    itensNoEscopo(tx, ondeNoEscopo('i', ideia.escopo), termos, agora, MAX_ITENS),
    trechosNoEscopo(
      tx,
      Prisma.sql`(fo."ideiaId" = ${ideia.id} OR (fo."ideiaId" IS NULL AND (${ondeNoEscopo('fo', ideia.escopo)})))`,
      termos,
      MAX_TRECHOS,
      ideia.id,
    ),
  ])
  const clientes = await clientesDosProjetos(tx, [
    ...itens.map((i) => i.projetoId),
    ...trechos.map((t) => t.projetoId),
  ])
  const permitido = (l: {
    clienteId: string | null
    projetoId: string | null
    ideiaId?: string | null
  }) =>
    escopoPermitido(ideia, {
      tipo: 'conhecimento',
      ideiaId: l.ideiaId ?? null,
      clienteId: l.clienteId,
      projetoId: l.projetoId,
      clientesDoProjeto: l.projetoId !== null ? (clientes.get(l.projetoId) ?? []) : [],
    })
  const resultado: ResultadoDeFerramenta = {
    ferramenta: 'conhecimento',
    itens: itens.filter(permitido).map((i) => ({
      ref: refDoItem(i.id, i.versao),
      titulo: i.titulo,
      resumo: i.resumo,
      situacao: i.situacao,
    })),
    trechos: trechos.filter(permitido).map((t) => ({
      ref: `fonte:${t.fonteId}#${t.inicioSeg ?? t.pagina ?? 0}`,
      fonte: t.fonte,
      trecho: t.trecho,
      inicioSeg: t.inicioSeg,
    })),
  }
  return {
    ok: true,
    resultado,
    refs: [...resultado.itens.map((i) => i.ref), ...resultado.trechos.map((t) => t.ref)],
    termos: termos.length,
  }
}

async function demandasParecidas(
  tx: Tx,
  ideia: IdeiaDaFerramenta,
  consulta: string,
): Promise<ExecucaoDaFerramenta> {
  const termos = termosDaBusca(consulta)
  const vazio: ExecucaoDaFerramenta = {
    ok: true,
    resultado: { ferramenta: 'demandas_parecidas', demandas: [] },
    refs: [],
    termos: termos.length,
  }
  if (termos.length === 0 || ideia.escopo.projetos.length === 0) return vazio
  // os termos já vêm sem acento e só com [a-z0-9]: nada a escapar no LIKE
  const casa = Prisma.join(
    termos.map(
      (t) =>
        Prisma.sql`conhecimento_normalizar(d.titulo || ' ' || coalesce(d.descricao, '')) LIKE ${`%${t}%`}`,
    ),
    ' OR ',
  )
  const ids = await tx.$queryRaw<{ id: string }[]>`
    SELECT d.id FROM "Demanda" d
    JOIN "Projeto" p ON p.id = d."projetoId" AND p."arquivadoEm" IS NULL
    WHERE d."projetoId" IN (${lista(ideia.escopo.projetos)}) AND (${casa})
    ORDER BY d."criadaEm" DESC, d.id ASC
    LIMIT ${MAX_DEMANDAS}`
  const linhas = await tx.demanda.findMany({
    where: { id: { in: ids.map((i) => i.id) } },
    orderBy: [{ criadaEm: 'desc' }, { id: 'asc' }],
    select: { ...SELECAO_DA_FICHA, projetoId: true },
  })
  const demandas = linhas
    .filter((d) => escopoPermitido(ideia, { tipo: 'demanda', projetoId: d.projetoId }))
    .map((d) => ({
      ...fichaDaDemanda(fonteDaFicha(d as unknown as LinhaDaDemanda)),
      ref: `demanda:${d.id}`,
    }))
  return {
    ...vazio,
    resultado: { ferramenta: 'demandas_parecidas', demandas },
    refs: demandas.map((d) => d.ref),
  }
}

async function lerProjeto(
  tx: Tx,
  ideia: IdeiaDaFerramenta,
  projetoId: string,
  caminhos: string[],
): Promise<ExecucaoDaFerramenta> {
  // fora do escopo e inexistente respondem igual: a resposta não diz se o id existe
  if (!escopoPermitido(ideia, { tipo: 'projeto', projetoId })) {
    return { ok: false, motivo: 'fora_do_escopo' }
  }
  const projeto = await tx.projeto.findUnique({
    where: { id: projetoId },
    select: {
      arquivadoEm: true,
      repositorios: {
        where: { removidoDaInstalacaoEm: null, arquivadoNoGitHub: false },
        orderBy: { nomeCompleto: 'asc' },
        select: { nomeCompleto: true },
      },
    },
  })
  if (!projeto || projeto.arquivadoEm !== null) return { ok: false, motivo: 'fora_do_escopo' }
  return {
    ok: true,
    resultado: {
      ferramenta: 'ler_projeto',
      repositorios: projeto.repositorios.map((r) => r.nomeCompleto),
    },
    // os caminhos só viram ref depois que o worker conta o que leu de fato (`confirmarLeitura`)
    refs: [`projeto:${projetoId}`],
    termos: 0,
    extras: { projetoId, pedidos: caminhos },
  }
}

/** Quantos caminhos o pedido de uma pasta devolve no máximo; além disso, `cortado` e `total` avisam o agente. */
export const MAX_DA_PASTA = 200
/** Quantos `parecidos` um caminho errado devolve; além disso, `totalDeParecidos`. */
export const MAX_PARECIDOS = 40

/**
 * Lê arquivos do pacote anexado à ideia (texto dos fragmentos da revisão mais recente). Só vale pacote ativo
 * desta ideia e fonte não removida; o resto (de outra ideia, removido) responde `nao_existe`, sem dizer qual. O
 * arquivo desta ideia ainda sem texto responde `processando`. Cada arquivo (ou seção) sai com até `LIMITE_DO_MATERIAL` caracteres.
 */
async function lerMaterial(
  tx: Tx,
  ideia: IdeiaDaFerramenta,
  pedidos: { pacoteId: string; caminho: string; secao?: string }[],
): Promise<ExecucaoDaFerramenta> {
  const fontes = await tx.fonteDeConhecimento.findMany({
    where: {
      pacote: { ideiaId: ideia.id, estado: 'ativo' },
      pacoteId: { in: [...new Set(pedidos.map((p) => p.pacoteId))] },
      caminho: { in: [...new Set(pedidos.map((p) => p.caminho))] },
      estado: { not: 'removida' },
    },
    select: {
      id: true,
      pacoteId: true,
      caminho: true,
      revisoes: {
        orderBy: { numero: 'desc' },
        take: 1,
        select: { fragmentos: { orderBy: { ordem: 'asc' }, select: { texto: true } } },
      },
    },
  })
  const arquivos: ArquivoLido[] = []
  const refs: string[] = []
  // os caminhos de todo o pacote só quando há pasta pedida ou arquivo não achado
  let todos: { pacoteId: string | null; caminho: string | null }[] | null = null
  const caminhosDo = async (pacoteId: string): Promise<string[]> => {
    todos ??= await tx.fonteDeConhecimento.findMany({
      where: {
        pacote: { ideiaId: ideia.id, estado: 'ativo' },
        pacoteId: { in: [...new Set(pedidos.map((x) => x.pacoteId))] },
        estado: { not: 'removida' },
      },
      select: { pacoteId: true, caminho: true },
      orderBy: { caminho: 'asc' },
    })
    return todos.filter((f) => f.pacoteId === pacoteId && f.caminho !== null).map((f) => f.caminho!)
  }
  for (const p of pedidos) {
    if (p.caminho.endsWith('/')) {
      const naPasta = (await caminhosDo(p.pacoteId)).filter((c) => c.startsWith(p.caminho))
      if (naPasta.length === 0) {
        const parecidos = conteudoDaPastaMaisProxima(p.caminho, await caminhosDo(p.pacoteId))
        arquivos.push({
          caminho: p.caminho,
          erro: 'nao_existe',
          ...(parecidos.length > 0 ? { parecidos: parecidos.slice(0, MAX_PARECIDOS) } : {}),
          ...(parecidos.length > MAX_PARECIDOS ? { totalDeParecidos: parecidos.length } : {}),
        })
      } else {
        arquivos.push({
          caminho: p.caminho,
          pasta: true,
          arquivos: naPasta.slice(0, MAX_DA_PASTA),
          total: naPasta.length,
          cortado: naPasta.length > MAX_DA_PASTA,
        })
      }
      continue
    }
    const fonte = fontes.find((f) => f.pacoteId === p.pacoteId && f.caminho === p.caminho)
    const completo = fonte ? textoDosFragmentos(fonte.revisoes[0]?.fragmentos ?? []) : null
    if (fonte && completo === null) {
      arquivos.push({ caminho: p.caminho, erro: 'processando' })
      continue
    }
    if (!fonte || completo === null) {
      const parecidos = arquivosParecidos(
        p.caminho,
        (await caminhosDo(p.pacoteId)).filter((c) => c !== p.caminho),
      )
      arquivos.push({
        caminho: p.caminho,
        erro: 'nao_existe',
        ...(parecidos.length > 0 ? { parecidos: parecidos.slice(0, MAX_PARECIDOS) } : {}),
        ...(parecidos.length > MAX_PARECIDOS ? { totalDeParecidos: parecidos.length } : {}),
      })
      continue
    }
    let texto = completo
    if (p.secao !== undefined) {
      const lida = lerSecao(completo, p.secao)
      if ('erro' in lida) {
        arquivos.push({ caminho: p.caminho, ...lida })
        continue
      }
      texto = lida.texto
    }
    const ref = `fonte:${fonte.id}#${p.caminho}`
    const arquivo: ArquivoLido = {
      caminho: p.caminho,
      ...(p.secao === undefined ? {} : { secao: p.secao }),
      texto: texto.slice(0, LIMITE_DO_MATERIAL),
      cortado: texto.length > LIMITE_DO_MATERIAL,
      // caminho com espaço não cabe numa ref: a leitura vale, mas não vira fonte citável
      ...(refSchema.safeParse(ref).success ? { ref } : {}),
    }
    if (arquivo.ref !== undefined) refs.push(arquivo.ref)
    arquivos.push(arquivo)
  }
  return { ok: true, resultado: { ferramenta: 'ler_material', arquivos }, refs, termos: 0 }
}

/** Executa um pedido do parceiro dentro do escopo atual da ideia (relido por quem chama). */
export async function executarFerramenta(
  tx: Tx,
  ideia: IdeiaDaFerramenta,
  pedido: PedidoDeFerramenta,
  agora: Date,
): Promise<ExecucaoDaFerramenta> {
  switch (pedido.ferramenta) {
    case 'conhecimento':
      return conhecimento(tx, ideia, pedido.consulta, agora)
    case 'demandas_parecidas':
      return demandasParecidas(tx, ideia, pedido.consulta)
    case 'ler_projeto':
      return lerProjeto(tx, ideia, pedido.projetoId, pedido.caminhos)
    case 'ler_material':
      return lerMaterial(tx, ideia, pedido.caminhos)
  }
}
