/** Vagas de chave de API (`fabrica-api-N`): contas anunciadas pelas máquinas que ainda não foram cadastradas. */
const VAGA = /^fabrica-api-(\d+)$/

export function ehVaga(chave: string): boolean {
  return VAGA.test(chave)
}

/** As vagas anunciadas e ainda não cadastradas, sem repetição, em ordem numérica. */
export function vagasLivres(
  anunciadas: readonly string[],
  cadastradas: readonly string[],
): string[] {
  const jaTem = new Set(cadastradas)
  const numero = (chave: string) => Number(VAGA.exec(chave)![1])
  return [...new Set(anunciadas)]
    .filter((c) => ehVaga(c) && !jaTem.has(c))
    .sort((a, b) => numero(a) - numero(b))
}
