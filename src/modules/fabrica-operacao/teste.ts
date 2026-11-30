/**
 * Regras do teste no navegador (M5b e ambiente temporário). Puro: sem banco nem GitHub.
 *
 * O teste roda de um de dois jeitos: no site no ar (repositório que se publica sozinho, versão
 * conferida) ou num ambiente temporário que o worker sobe a partir do commit mergeado, com dados
 * falsos, quando o projeto tem `qa` em `.fabrica/config.json`. Sem nenhum dos dois, o dono confere.
 */

export type ModoDoTeste = 'ambiente' | 'site'

/**
 * A config tem `qa` com o essencial (imagem, subir e porta). A validação completa é do kit
 * (`verificacao.validar_qa`): aqui basta saber se o projeto declarou o ambiente.
 */
export function temQaNaConfig(bruto: string | null): boolean {
  if (bruto === null) return false
  let config: unknown
  try {
    config = JSON.parse(bruto)
  } catch {
    return false
  }
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return false
  const qa = (config as { qa?: unknown }).qa
  if (typeof qa !== 'object' || qa === null || Array.isArray(qa)) return false
  const { imagem, subir, porta } = qa as Record<string, unknown>
  return (
    typeof imagem === 'string' &&
    imagem.trim() !== '' &&
    typeof subir === 'string' &&
    subir.trim() !== '' &&
    Number.isInteger(porta) &&
    (porta as number) >= 1 &&
    (porta as number) <= 65535
  )
}

export function modoDoTeste(p: {
  chegaAoAr: string
  deployAutomatico: boolean
  qaNaConfig: boolean
}): ModoDoTeste | null {
  if (p.qaNaConfig) return 'ambiente'
  if (p.chegaAoAr === 'VERSAO' && p.deployAutomatico) return 'site'
  return null
}

/** A parte que o teste abre: a primeira com `qa`; sem ela, a primeira que se publica sozinha. */
export function parteDoTeste<
  P extends { estado: string; chegaAoAr: string; deployAutomatico: boolean; qaNaConfig: boolean },
>(partes: readonly P[]): { parte: P; modo: ModoDoTeste } | null {
  const vivas = partes.filter((p) => p.estado !== 'DESCARTADA')
  for (const modo of ['ambiente', 'site'] as const) {
    const parte = vivas.find((p) => modoDoTeste(p) === modo)
    if (parte) return { parte, modo }
  }
  return null
}

const REPO = /^[\w.-]+\/[\w.-]+$/

/**
 * O que o worker declara: `teste` (todos os sites) ou `teste=dono/repo;dono/outro` (só esses), e
 * `teste-temporario` (sobe o app do commit num ambiente com dados falsos). `site: false` é sem site.
 */
export function capacidadesDoTeste(declaradas: readonly string[]): {
  site: string[] | null | false
  temporario: boolean
} {
  const teste = declaradas.find((c) => c === 'teste' || c.startsWith('teste='))
  const site =
    teste === undefined
      ? false
      : teste.startsWith('teste=')
        ? teste
            .slice('teste='.length)
            .split(';')
            .map((r) => r.trim())
            .filter((r) => REPO.test(r))
        : null
  return { site, temporario: declaradas.includes('teste-temporario') }
}
