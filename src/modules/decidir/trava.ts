/**
 * O cartão de uma trava do motor v2 no Decidir (D4 e D5 da spec das travas claras), por regra e na hora: a pergunta,
 * a recomendação, as ações (a recomendada primeiro), os três fatos e o texto técnico. A IA fica no chat.
 */
import type { DetalheDaTrava } from '@/modules/demandas/contrato'
import { modeloMaisForte } from '@/modules/fabrica-operacao/contas'

export interface AcaoDaTrava {
  /**
   * `retomar_com_instrucao` abre o cartão de retomar pedindo a instrução (D6); o mais forte grava o modelo (D7).
   * `dividir`, `adiar` e `descartar` são da parte que não sai (F3): adiar é o "Deixar para amanhã" do item.
   * `explicar` é da trava da demanda inteira: o texto do dono vai à conversa de planejamento.
   */
  chave:
    | 'retomar'
    | 'retomar_com_instrucao'
    | 'retomar_mais_forte'
    | 'encerrar'
    | 'dividir'
    | 'adiar'
    | 'descartar'
    | 'explicar'
    /** F2b: o PR de sessão travado para o dono: mergear pela App ou recusar (sai da fila). */
    | 'aprovar_e_mergear'
    | 'recusar_sessao'
  rotulo: string
}

export interface CartaoDaTrava {
  pergunta: string
  recomendacao: string | null
  acoes: AcaoDaTrava[]
  /** O que cada botão faz, em uma linha (só onde os botões não se explicam sozinhos). */
  ajuda?: string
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

const PARTE_QUE_NAO_SAI = /^parte que não sai: (\d+) execuções em (\d+(?:\.\d+)?) h/

/** O segundo estouro do orçamento em linguagem simples (sem o prefixo do motor). */
function oQueAconteceuNaParte(motivo: string): string {
  const m = PARTE_QUE_NAO_SAI.exec(motivo.trim())
  if (!m) return oQueAconteceu(motivo)
  return `A Fábrica tentou ${m[1]} vezes em ${m[2]!.replace('.', ',')} h, refez o plano desta parte e tentou de novo.`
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
  // F2b: o PR é da sessão; o planejador e o agente nunca agem nele
  if (d.externa) {
    return {
      ...comum,
      pergunta: 'O PR desta sessão precisa de você para entrar no main. Aprova?',
      recomendacao: 'Confira no GitHub o que o PR muda antes de aprovar.',
      acoes: [
        { chave: 'aprovar_e_mergear', rotulo: 'Aprovar e mergear' },
        { chave: 'recusar_sessao', rotulo: 'Recusar' },
      ],
      ajuda:
        'Aprovar mergeia o PR pela App. Recusar tira o PR da fila com um comentário; a sessão corrige e põe o rótulo de novo.',
    }
  }
  switch (d.categoria) {
    case 'parte_que_nao_sai':
      return {
        ...comum,
        fatos: { ...fatos, oQueAconteceu: oQueAconteceuNaParte(d.motivo) },
        pergunta: 'Esta parte não sai. Como seguimos?',
        recomendacao: 'Recomendo: dividir em partes menores.',
        acoes: [
          { chave: 'dividir', rotulo: 'Dividir mais' },
          { chave: 'adiar', rotulo: 'Adiar' },
          { chave: 'descartar', rotulo: 'Descartar' },
        ],
        ajuda:
          'Dividir pede ao planejador para quebrar a parte (você pode escrever como). Adiar deixa a demanda esperando. Descartar cancela a parte e fecha o PR.',
      }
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
    default: {
      if (teste) {
        return {
          ...comum,
          pergunta: `O teste no navegador falhou ${d.falhasTecnicas} vezes e o agente não resolveu. Tento de novo?`,
          recomendacao: 'Recomendo tentar de novo. Se travar outra vez, encerre a demanda.',
          acoes: [{ chave: 'retomar', rotulo: 'Tentar de novo' }, ENCERRAR],
        }
      }
      const forte = modeloMaisForte(d.modelo ?? null)
      const instrucao: AcaoDaTrava = {
        chave: 'retomar_com_instrucao',
        rotulo: 'Tentar de novo com uma instrução',
      }
      if (forte) {
        return {
          ...comum,
          pergunta: `O agente não conseguiu concluir ${nome} sozinho. Posso tentar com o ${forte.rotulo}?`,
          recomendacao: `Recomendo tentar com o ${forte.rotulo}, o modelo mais forte. Se você sabe o que está errado, diga ao agente o que mudar.`,
          acoes: [
            { chave: 'retomar_mais_forte', rotulo: `Tentar com o ${forte.rotulo}` },
            instrucao,
            ENCERRAR,
          ],
        }
      }
      return {
        ...comum,
        pergunta: `O agente não conseguiu concluir ${nome} nem com o modelo mais forte. O que eu mudo?`,
        recomendacao:
          'Recomendo dizer ao agente o que mudar na próxima tentativa. Se não souber, encerre a demanda.',
        acoes: [instrucao, ENCERRAR],
      }
    }
  }
}

/** A trava da demanda inteira (sem etapa), pelo motivo que o motor v2 grava: a pergunta e os botões. */
const TRAVAS_DA_DEMANDA: readonly {
  motivo: RegExp
  pergunta: string
  recomendacao: string | null
  explicar: string
}[] = [
  {
    motivo: /^O plano terminou sem nenhuma mudança de código para publicar\.$/,
    pergunta: 'A Fábrica terminou o plano sem mudar código. O pedido já está atendido?',
    recomendacao:
      'Leia na conversa do planejamento o que a Fábrica concluiu. Se falta algo, explique de novo; se não, encerre.',
    explicar: 'Explicar de novo',
  },
  {
    motivo: /^O plano não tem etapa de desenho; esta demanda precisa do dono\.$/,
    pergunta: 'O plano não tem a etapa de desenho que esta demanda precisa. Peço para incluir?',
    recomendacao: null,
    explicar: 'Pedir a etapa de desenho',
  },
  {
    motivo: /^A parte "[^"]*" está "(descartada|nao_chegou)"/,
    pergunta:
      'Uma parte desta demanda não chegou ao ar e a Fábrica não a retoma sozinha. Como seguimos?',
    recomendacao: null,
    explicar: 'Explicar o que fazer',
  },
]

export function cartaoDaTravaDaDemanda(motivo: string, titulo: string): CartaoDaTrava | null {
  const t = motivo.trim()
  const caso = TRAVAS_DA_DEMANDA.find((c) => c.motivo.test(t))
  if (!caso) return null
  return {
    pergunta: caso.pergunta,
    recomendacao: caso.recomendacao,
    acoes: [{ chave: 'explicar', rotulo: caso.explicar }, ENCERRAR],
    prUrl: null,
    fatos: { oQueE: titulo, oQueAconteceu: t, oQueJaTentei: [] },
    tecnico: t,
  }
}
