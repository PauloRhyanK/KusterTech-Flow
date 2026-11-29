/** Quebra o texto de uma fonte em trechos para a busca: parágrafos juntos até o alvo (K1). */
export function fragmentar(texto: string, alvo = 1500): { ordem: number; texto: string }[] {
  const pedacos: string[] = []
  for (const paragrafo of texto
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)) {
    if (paragrafo.length <= alvo) pedacos.push(paragrafo)
    else pedacos.push(...quebrar(paragrafo, alvo))
  }
  const saida: string[] = []
  for (const p of pedacos) {
    const ultimo = saida.at(-1)
    if (ultimo !== undefined && ultimo.length + 2 + p.length <= alvo)
      saida[saida.length - 1] = `${ultimo}\n\n${p}`
    else saida.push(p)
  }
  return saida.map((t, ordem) => ({ ordem, texto: t }))
}

/** Parágrafo longo: frases juntas até o alvo; frase longa, por palavras; palavra longa, no alvo. */
function quebrar(paragrafo: string, alvo: number): string[] {
  const unidades = paragrafo
    .split(/(?<=[.!?])\s+/)
    .flatMap((frase) =>
      frase.length <= alvo
        ? [frase]
        : frase.split(/\s+/).flatMap((palavra) => cortar(palavra, alvo)),
    )
  const saida: string[] = []
  for (const u of unidades) {
    const ultimo = saida.at(-1)
    if (ultimo !== undefined && ultimo.length + 1 + u.length <= alvo)
      saida[saida.length - 1] = `${ultimo} ${u}`
    else saida.push(u)
  }
  return saida
}

function cortar(palavra: string, alvo: number): string[] {
  const partes: string[] = []
  for (let i = 0; i < palavra.length; i += alvo) partes.push(palavra.slice(i, i + alvo))
  return partes
}
