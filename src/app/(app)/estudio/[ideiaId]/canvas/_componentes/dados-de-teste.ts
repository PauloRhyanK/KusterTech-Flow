// Só para os testes de componente: o canvas do protótipo (tela 4), com dados fictícios.
import type { CanvasNaTela, TelaNoCanvas } from '@/modules/estudio/canvas-queries'

export const IDEIA = '11111111-1111-4111-8111-111111111111'

const tela = (
  n: number,
  nome: string,
  trilha: string,
  versoes: TelaNoCanvas['versoes'],
  situacao: TelaNoCanvas['situacao'],
  extra: Partial<TelaNoCanvas> = {},
): TelaNoCanvas => ({
  id: `tela-${n}`,
  nome,
  trilha,
  n,
  largura: trilha === 'Recepção' ? 1440 : 390,
  altura: trilha === 'Recepção' ? 900 : 844,
  frameId: `frm_${n}`,
  situacao,
  versoes,
  atualId: versoes.find((v) => v.estado !== 'recusada')?.id ?? null,
  removida: false,
  pedido: null,
  ...extra,
})

const aprovada = (n: number, v: number) => ({
  id: `v-${n}-${v}`,
  numero: v,
  estado: 'aprovada' as const,
  resumo: 'Primeira proposta',
  autor: 'conversa' as const,
})

export const TELAS: TelaNoCanvas[] = [
  tela(1, 'Escolher horário', 'Paciente', [aprovada(1, 2)], {
    bola: 'ok',
    rotulo: 'Aprovada v2',
    atual: 2,
    aprovada: 2,
  }),
  tela(
    2,
    'Seus dados',
    'Paciente',
    [
      {
        id: 'v-2-3',
        numero: 3,
        estado: 'proposta',
        resumo: 'Campo convênio, botão maior',
        autor: 'parceiro',
      },
      {
        id: 'v-2-2',
        numero: 2,
        estado: 'aprovada',
        resumo: 'Sem motivo da consulta',
        autor: 'parceiro',
      },
      { id: 'v-2-1', numero: 1, estado: 'antiga', resumo: 'Primeira proposta', autor: 'conversa' },
    ],
    { bola: 'warn', rotulo: 'v3 em revisão', atual: 3, aprovada: 2 },
  ),
  tela(3, 'Pronto', 'Paciente', [aprovada(3, 1)], {
    bola: 'ok',
    rotulo: 'Aprovada v1',
    atual: 1,
    aprovada: 1,
  }),
  tela(4, 'Painel do dia', 'Recepção', [aprovada(4, 2)], {
    bola: 'ok',
    rotulo: 'Aprovada v2',
    atual: 2,
    aprovada: 2,
  }),
]

export function dadosDoCanvas(extra: Partial<CanvasNaTela> = {}): CanvasNaTela {
  return {
    ideia: { id: IDEIA, titulo: 'Agenda online', aprovacaoVisual: 'cada_tela' },
    canvas: {
      id: 'canvas-1',
      titulo: 'Agenda online',
      identidade: 'Clínica Exemplo',
      editor: 'doop',
      aviso: null,
      sincronizando: false,
    },
    doop: { url: 'https://oficina.exemplo.invalid:8445/c/cnv_exemplo' },
    mapa: [
      { trilha: 'Paciente', telas: TELAS.slice(0, 3).map((t) => ({ ...t, ordem: t.n })) },
      { trilha: 'Recepção', telas: TELAS.slice(3).map((t) => ({ ...t, ordem: t.n })) },
    ],
    telas: TELAS,
    ...extra,
  }
}

/** Liga ou desliga o "computador" (min-width 1024px) do matchMedia do jsdom. */
export function simularTela(computador: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: computador,
    media: q,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}
