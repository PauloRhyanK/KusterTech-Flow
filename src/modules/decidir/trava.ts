/**
 * O cartão de uma trava do motor v2 no Decidir (D4 e D5 da spec das travas claras), por regra e na hora: a pergunta,
 * a recomendação, as ações (a recomendada primeiro), os três fatos e o texto técnico. A IA fica no chat.
 */
import type { DetalheDaTrava } from '@/modules/demandas/contrato'

export interface AcaoDaTrava {
  chave: 'retomar' | 'encerrar'
  rotulo: string
}

export interface CartaoDaTrava {
  pergunta: string
  recomendacao: string | null
  acoes: AcaoDaTrava[]
  prUrl: string | null
  fatos: { oQueE: string; oQueAconteceu: string; oQueJaTentei: string[] }
  tecnico: string
}

const ENCERRAR: AcaoDaTrava = { chave: 'encerrar', rotulo: 'Encerrar a demanda' }

/** Prefixos que o motor põe no motivo e não dizem nada ao dono. */
const PREFIXOS = [
  /^escalar:\s*/,
  /^(verificação|revisão) falhou \d+ vezes:\s*/,
  /^a máquina falhou \d+ vezes seguidas( na (verificação|revisão))?:\s*/,
  /^…/,
]

/** A primeira linha útil do motivo, sem os prefixos do motor (até 240). */
export function oQueAconteceu(motivo: string): string {
  let t = motivo.trim()
  for (const p of PREFIXOS) t = t.replace(p, '')
  const linha =
    t
      .split('\n')
      .find((l) => l.trim() !== '')
      ?.trim() ?? ''
  if (linha === '') return 'Sem motivo registrado.'
  return linha.length > 240 ? `${linha.slice(0, 239)}…` : linha
}

function ondeAjustar(motivo: string): string {
  if (/chave|orçamento/i.test(motivo)) return 'a conta e a chave de API em Fábrica › Cotas'
  if (/contêiner|comando inválido|manifest|pull access|repository does not exist/i.test(motivo)) {
    return 'a config do repositório (.fabrica/config.json)'
  }
  return 'a configuração indicada nos detalhes técnicos'
}

export function cartaoDaTrava(d: DetalheDaTrava, tituloDaDemanda: string): CartaoDaTrava {
  const teste = d.tipoDaEtapa === 'teste'
  const nome = `“${d.etapa}”`
  const fatos = {
    oQueE: teste
      ? 'O teste no navegador das telas desta demanda.'
      : (d.objetivo ?? tituloDaDemanda),
    oQueAconteceu: oQueAconteceu(d.motivo),
    oQueJaTentei: d.tentativas.map((t) => t.resultado),
  }
  const comum = { prUrl: d.prUrl, fatos, tecnico: d.motivo }
  switch (d.categoria) {
    case 'configuracao':
      return {
        ...comum,
        pergunta: `${nome} parou numa configuração que só você ajusta. Ajusta e eu tento de novo?`,
        recomendacao: `Ajuste ${ondeAjustar(d.motivo)} e tente de novo.`,
        acoes: [{ chave: 'retomar', rotulo: 'Já ajustei, tentar de novo' }, ENCERRAR],
      }
    case 'ambiente':
      return {
        ...comum,
        pergunta: `A máquina falhou muitas vezes seguidas em ${nome}. Tento de novo?`,
        recomendacao:
          'Confira a máquina em Fábrica › Operação e tente de novo. O código não chegou a ser avaliado.',
        acoes: [{ chave: 'retomar', rotulo: 'Tentar de novo' }, ENCERRAR],
      }
    case 'decisao':
      return {
        ...comum,
        pergunta: `${nome} precisa de uma decisão sua para seguir.`,
        recomendacao: null,
        acoes: [{ chave: 'retomar', rotulo: 'Retomar' }, ENCERRAR],
      }
    default:
      return {
        ...comum,
        pergunta: teste
          ? `O teste no navegador falhou ${d.tentativas.length} vezes e o agente não resolveu. Tento de novo?`
          : `O agente não conseguiu concluir ${nome} sozinho. Tento de novo?`,
        recomendacao: 'Recomendo tentar de novo. Se travar outra vez, encerre a demanda.',
        acoes: [{ chave: 'retomar', rotulo: 'Tentar de novo' }, ENCERRAR],
      }
  }
}
