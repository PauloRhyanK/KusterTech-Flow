/**
 * O que o agente do Estúdio de fato viu em cada turno (spec 4): arquivos lidos inteiros, os que foram só pelo
 * índice, o que ele pediu com `ler_material`, o que ficou de fora. Regra pura, sem banco; a tela mostra uma linha
 * discreta e só alerta quando algo saiu sem cobertura.
 */
import type { ArquivoLido } from './ferramentas-do-flow'
import type { PacoteNoTurno } from './indice-do-pacote'
import type { ReuniaoDeFora } from './reunioes-da-ideia'

export type Cobertura = {
  /** README do pacote e reuniões que foram inteiros. */
  completos: string[]
  /** Arquivos do pacote que só foram pelo índice (não inteiros). */
  peloIndice: number
  /** Caminhos que o agente leu com `ler_material`. */
  lidos: string[]
  /** Desses, os que passaram do limite e vieram cortados. */
  cortados: string[]
  /** Caminhos pedidos que não puderam ser lidos (inexistentes ou sem a seção). */
  naoLidos: string[]
  deFora: ReuniaoDeFora[]
  indiceAgrupado: boolean
  telasSemHtml: number
  mensagensForaDaJanela: number
}

export function coberturaDoTurno(e: {
  pacotes: PacoteNoTurno[]
  agrupado: boolean
  reunioes: { titulo: string; cortada: boolean; trechos: number }[]
  deFora: ReuniaoDeFora[]
  telasSemHtml: number
  mensagensForaDaJanela: number
}): Cobertura {
  const readmes = e.pacotes.filter((p) => p.readme !== null)
  const inteiras = e.reunioes.filter((r) => !r.cortada && r.trechos > 0)
  const arquivos = e.pacotes.reduce(
    (n, p) =>
      n +
      (p.indice?.length ??
        p.caminhos?.length ??
        p.pastas?.reduce((soma, x) => soma + x.arquivos, 0) ??
        0),
    0,
  )
  return {
    completos: [...readmes.map((p) => `README: ${p.titulo}`), ...inteiras.map((r) => r.titulo)],
    peloIndice: Math.max(0, arquivos - readmes.length),
    lidos: [],
    cortados: [],
    naoLidos: [],
    deFora: e.deFora,
    indiceAgrupado: e.agrupado,
    telasSemHtml: e.telasSemHtml,
    mensagensForaDaJanela: e.mensagensForaDaJanela,
  }
}

const unicos = (xs: string[]): string[] => [...new Set(xs)]

/** O resultado de um `ler_material` entra na cobertura do turno; um arquivo lido depois tira o "não lido". */
export function registrarLeitura(c: Cobertura, arquivos: readonly ArquivoLido[]): Cobertura {
  const lidosAgora = arquivos.filter((a) => 'texto' in a)
  const naoAgora = arquivos.filter((a) => 'erro' in a).map((a) => a.caminho)
  const lidos = unicos([...c.lidos, ...lidosAgora.map((a) => a.caminho)])
  return {
    ...c,
    lidos,
    cortados: unicos([...c.cortados, ...lidosAgora.filter((a) => a.cortado).map((a) => a.caminho)]),
    naoLidos: unicos([...c.naoLidos, ...naoAgora]).filter((x) => !lidos.includes(x)),
  }
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** A linha do turno. `aviso` só quando algo saiu sem cobertura; o resto é informação. */
export function resumoDaCobertura(c: Cobertura): { texto: string; tom: 'neutro' | 'aviso' } {
  const avisos: string[] = []
  if (c.naoLidos.length > 0) avisos.push(`Não achei: ${c.naoLidos.join(', ')}`)
  if (c.indiceAgrupado) avisos.push('Índice agrupado por pasta (o texto só por pedido)')
  // as reuniões avulsas não estão em nenhum índice de pacote: ficar de fora é ficar sem cobertura
  if (c.deFora.length > 0) {
    avisos.push(`${plural(c.deFora.length, 'reunião ficou', 'reuniões ficaram')} de fora`)
  }
  const lidas = c.completos.length + c.lidos.length
  const infos: string[] = []
  if (lidas > 0) {
    const resto = Math.max(0, c.peloIndice - c.lidos.length)
    infos.push(
      `Leu ${plural(lidas, 'arquivo', 'arquivos')}${resto > 0 ? `; os outros ${resto} pelo índice` : ''}`,
    )
  } else if (c.peloIndice > 0) {
    infos.push(`${plural(c.peloIndice, 'arquivo', 'arquivos')} só pelo índice`)
  }
  if (c.cortados.length > 0)
    infos.push(`${plural(c.cortados.length, 'veio cortado', 'vieram cortados')}`)
  if (c.telasSemHtml > 0) infos.push(`${plural(c.telasSemHtml, 'tela', 'telas')} sem HTML`)
  if (c.mensagensForaDaJanela > 0) {
    infos.push(`${plural(c.mensagensForaDaJanela, 'mensagem antiga', 'mensagens antigas')} fora`)
  }
  return {
    texto: [...avisos, ...infos].join('; '),
    tom: avisos.length > 0 ? 'aviso' : 'neutro',
  }
}

const listaDeTextos = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null
const inteiro = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null

/** A cobertura guardada no turno, validada; `null` quando não há ou está estragada. */
export function lerCobertura(v: unknown): Cobertura | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const completos = listaDeTextos(o.completos)
  const lidos = listaDeTextos(o.lidos)
  const cortados = listaDeTextos(o.cortados)
  const naoLidos = listaDeTextos(o.naoLidos)
  const peloIndice = inteiro(o.peloIndice)
  const telasSemHtml = inteiro(o.telasSemHtml)
  const mensagensForaDaJanela = inteiro(o.mensagensForaDaJanela)
  if (
    !completos ||
    !lidos ||
    !cortados ||
    !naoLidos ||
    peloIndice === null ||
    telasSemHtml === null ||
    mensagensForaDaJanela === null ||
    typeof o.indiceAgrupado !== 'boolean' ||
    !Array.isArray(o.deFora)
  ) {
    return null
  }
  const deFora = o.deFora.flatMap((d: unknown): ReuniaoDeFora[] => {
    const x = (typeof d === 'object' && d !== null ? d : {}) as Record<string, unknown>
    return typeof x.fonteId === 'string' &&
      typeof x.titulo === 'string' &&
      (x.motivo === 'mais_de_3' || x.motivo === 'sem_espaco')
      ? [{ fonteId: x.fonteId, titulo: x.titulo, motivo: x.motivo }]
      : []
  })
  return {
    completos,
    peloIndice,
    lidos,
    cortados,
    naoLidos,
    deFora,
    indiceAgrupado: o.indiceAgrupado,
    telasSemHtml,
    mensagensForaDaJanela,
  }
}
