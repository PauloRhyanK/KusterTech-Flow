// Limites da comparação visual do teste no navegador (E20), puros para o teste sem navegador: o recorte da
// tela aprovada e o prazo de cada comparação dentro do orçamento total. Usado pelo qa_navegador.mjs.

/** Largura do computador no teste (a mesma janela da captura da rota). */
export const LARGURA = 1280
const ALTURA_DA_JANELA = 800
/** Altura máxima comparada (e guardada) da tela aprovada. */
export const ALTURA_MAXIMA = 6000
/** Tempo total das comparações de um teste; as que passarem dele ficam "Sem comparação". */
export const ORCAMENTO_MS = 120_000

/** O recorte da captura da aprovada: largura fixa e altura até o limite (página de 100 mil px não estoura). */
export function recorteDaAprovada(alturaDaPagina) {
  const altura =
    Number.isFinite(alturaDaPagina) && alturaDaPagina >= 1
      ? Math.ceil(alturaDaPagina)
      : ALTURA_DA_JANELA
  return { x: 0, y: 0, width: LARGURA, height: Math.min(altura, ALTURA_MAXIMA) }
}

/** Quanto do orçamento ainda resta (ms), nunca negativo. */
export function prazoRestante(inicio, agora, total = ORCAMENTO_MS) {
  return Math.max(0, total - (agora - inicio))
}

/** A promessa, ou falha com "passou do tempo" depois de `ms` (quem chama fecha o contexto que ficou rodando). */
export function comPrazo(promessa, ms) {
  if (!(ms > 0)) return Promise.reject(new Error('passou do tempo'))
  let relogio
  const prazo = new Promise((_, falha) => {
    relogio = setTimeout(() => falha(new Error('passou do tempo')), ms)
  })
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(relogio))
}
