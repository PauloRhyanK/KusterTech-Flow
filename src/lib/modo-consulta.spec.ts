// Nada escapa do modo consulta (D101): o teste acha sozinho toda Server Action e toda rota, chama cada uma com o
// modo ligado e exige a recusa. Ação ou rota nova reprova aqui até começar pela recusa ou entrar numa das listas.
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const acessosAoBanco = vi.hoisted(() => [] as string[])
vi.mock('@/lib/db', () => ({
  db: new Proxy(
    {},
    {
      get(_alvo, nome) {
        acessosAoBanco.push(String(nome))
        throw new Error(`o modo consulta deixou chegar ao banco: ${String(nome)}`)
      },
    },
  ),
}))

import {
  ErroDeModoConsulta,
  exigirForaDaConsulta,
  MENSAGEM_DO_MODO_CONSULTA,
  modoConsulta,
  recusaEmConsulta,
} from './modo-consulta'

const RAIZ = join(import.meta.dirname, '../..')
const METODOS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

/** Ações que continuam gravando no modo consulta: a sessão e os sistemas conectados. */
const ACOES_LIBERADAS: Record<string, readonly string[]> = {
  'src/app/(publico)/entrar/actions.ts': ['entrar'],
  'src/app/(app)/configuracoes/sistemas/actions.ts': [
    'criarSistemaAcao',
    'editarSistemaAcao',
    'revogarSistemaAcao',
    'testarConexaoAcao',
  ],
}

/** Rotas que gravam e continuam liberadas. */
const ROTAS_QUE_GRAVAM: Record<string, readonly string[]> = {
  'src/app/sair/route.ts': ['POST'],
  // a triagem dos tickets, decidida no painel (D102)
  'src/app/api/tickets/[id]/decisao/route.ts': ['POST'],
}

/** Rotas que só leem (conferidas à mão: nenhuma escreve no banco nem chama outro serviço). */
const ROTAS_DE_LEITURA: Record<string, readonly string[]> = {
  'src/app/(app)/decidir/anexos/[anexoId]/route.ts': ['GET'],
  'src/app/(app)/decidir/conversas/[id]/route.ts': ['GET'],
  'src/app/(app)/demandas/[id]/arquivos/[arquivoId]/route.ts': ['GET'],
  'src/app/(app)/demandas/[id]/telas/[versaoId]/route.ts': ['GET'],
  'src/app/(app)/estudio/[ideiaId]/canvas/versoes/[versaoId]/html/route.ts': ['GET'],
  'src/app/(app)/estudio/[ideiaId]/materiais/[materialId]/html/route.ts': ['GET'],
  'src/app/(app)/tickets/[id]/anexos/[anexoId]/route.ts': ['GET'],
  'src/app/api/tickets/route.ts': ['GET'],
  'src/app/api/tickets/[id]/route.ts': ['GET'],
  'src/app/api/tickets/por-tarefa/[tarefaId]/route.ts': ['GET'],
  'src/app/api/tickets/anexos/[anexoId]/route.ts': ['GET'],
  'src/app/api/conhecimento/revisoes/[id]/audio/route.ts': ['GET'],
  'src/app/api/estudio/ideias/[id]/ao-vivo/route.ts': ['GET'],
  'src/app/api/publicacoes/[id]/route.ts': ['GET'],
  'src/app/api/saude/route.ts': ['GET'],
  'src/app/api/versao/route.ts': ['GET'],
  // responde "Não encontrado" a tudo
  'src/app/api/[...caminho]/route.ts': ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
}

type Funcao = (...args: unknown[]) => unknown
const SEM_PARAMETROS = { params: Promise.resolve({}) }

/** `'use server'` no topo do arquivo ou dentro de uma função (que o teste não aceita: não teria como chamar). */
function diretivas(caminho: string): { noTopo: boolean; dentro: number } {
  const texto = readFileSync(join(RAIZ, caminho), 'utf8')
  if (!/['"]use server['"]/.test(texto)) return { noTopo: false, dentro: 0 }
  const arquivo = ts.createSourceFile(caminho, texto, ts.ScriptTarget.Latest, true)
  const ehDiretiva = (n: ts.Node) =>
    ts.isExpressionStatement(n) &&
    ts.isStringLiteral(n.expression) &&
    n.expression.text === 'use server'
  let dentro = 0
  const visitar = (n: ts.Node) => {
    if (ehDiretiva(n) && n.parent !== arquivo) dentro++
    ts.forEachChild(n, visitar)
  }
  visitar(arquivo)
  return { noTopo: arquivo.statements.some(ehDiretiva), dentro }
}

const fontes = globSync('src/**/*.{ts,tsx,js,mjs}', { cwd: RAIZ })
  .filter((f) => !/\.(spec|test)\.tsx?$/.test(f))
  .sort()
const arquivosDeAcao = fontes.filter((f) => diretivas(f).noTopo)
const arquivosDeRota = fontes.filter((f) => /\/route\.(ts|tsx|js|mjs)$/.test(f))

const carregar = async (arquivo: string) =>
  (await import(/* @vite-ignore */ join(RAIZ, arquivo))) as Record<string, unknown>

async function recusou(chamar: () => unknown): Promise<string> {
  try {
    const r = await chamar()
    if (r instanceof Response) {
      const corpo = (await r.json().catch(() => null)) as { erro?: string } | null
      return r.status === 403 && corpo?.erro === MENSAGEM_DO_MODO_CONSULTA
        ? 'recusou'
        : `respondeu ${r.status}`
    }
    return (r as { erro?: string } | undefined)?.erro === MENSAGEM_DO_MODO_CONSULTA
      ? 'recusou'
      : 'seguiu adiante'
  } catch (erro) {
    return erro instanceof ErroDeModoConsulta ? 'recusou' : `seguiu adiante: ${String(erro)}`
  }
}

beforeEach(() => vi.stubEnv('FLOW_MODO_CONSULTA', '1'))
afterEach(() => vi.unstubAllEnvs())

describe('modo consulta: todas as ações e rotas', () => {
  test('nenhuma Server Action fica escondida dentro de uma função', () => {
    expect(fontes.filter((f) => diretivas(f).dentro > 0)).toEqual([])
  })

  test('toda Server Action fora da lista liberada recusa antes de qualquer outra coisa', async () => {
    const escaparam: string[] = []
    let conferidas = 0
    for (const arquivo of arquivosDeAcao) {
      for (const [nome, valor] of Object.entries(await carregar(arquivo))) {
        if (typeof valor !== 'function' || ACOES_LIBERADAS[arquivo]?.includes(nome)) continue
        conferidas++
        const r = await recusou(() => (valor as Funcao)())
        if (r !== 'recusou') escaparam.push(`${arquivo} ${nome}: ${r}`)
      }
    }
    expect(escaparam).toEqual([])
    expect(conferidas).toBeGreaterThan(100)
    expect(acessosAoBanco).toEqual([])
  }, 120_000)

  test('toda rota fora das listas recusa com 403 antes de qualquer outra coisa', async () => {
    const escaparam: string[] = []
    let conferidas = 0
    for (const arquivo of arquivosDeRota) {
      const modulo = await carregar(arquivo)
      for (const metodo of METODOS) {
        if (typeof modulo[metodo] !== 'function') continue
        if (ROTAS_QUE_GRAVAM[arquivo]?.includes(metodo)) continue
        if (ROTAS_DE_LEITURA[arquivo]?.includes(metodo)) continue
        conferidas++
        const r = await recusou(() => (modulo[metodo] as Funcao)(undefined, SEM_PARAMETROS))
        if (r !== 'recusou') escaparam.push(`${arquivo} ${metodo}: ${r}`)
      }
    }
    expect(escaparam).toEqual([])
    expect(conferidas).toBeGreaterThan(30)
    expect(acessosAoBanco).toEqual([])
  }, 120_000)

  test('as listas só citam o que existe', async () => {
    const sobrando: string[] = []
    for (const lista of [ACOES_LIBERADAS, ROTAS_QUE_GRAVAM, ROTAS_DE_LEITURA]) {
      for (const [arquivo, nomes] of Object.entries(lista)) {
        const modulo = fontes.includes(arquivo) ? await carregar(arquivo) : {}
        for (const nome of nomes) {
          if (typeof modulo[nome] !== 'function') sobrando.push(`${arquivo} ${nome}`)
        }
      }
    }
    expect(sobrando).toEqual([])
  }, 120_000)
})

describe('modoConsulta', () => {
  test('sem a variável, vazia ou 0, nada muda', () => {
    for (const valor of [undefined, '', '  ', '0']) {
      expect(modoConsulta({ FLOW_MODO_CONSULTA: valor })).toBe(false)
    }
    vi.stubEnv('FLOW_MODO_CONSULTA', '')
    expect(recusaEmConsulta()).toBeNull()
    expect(() => exigirForaDaConsulta()).not.toThrow()
  })

  test('qualquer outro valor liga: erro de digitação não libera escrita', () => {
    for (const valor of ['1', 'true', 'sim', 'ligado']) {
      expect(modoConsulta({ FLOW_MODO_CONSULTA: valor })).toBe(true)
    }
  })
})
