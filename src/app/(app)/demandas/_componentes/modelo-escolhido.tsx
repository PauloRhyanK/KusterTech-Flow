import type { SituacaoDoModelo } from '@/modules/fabrica-operacao/contas'

const HORA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const DIA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
})

/** "hoje, 09:40", "amanhã, 09:40" ou "03/12, 09:40" (horário de São Paulo). */
export function quandoVolta(instante: Date, agora: Date): string {
  const alvo = DIA.format(instante)
  const dia =
    alvo === DIA.format(agora)
      ? 'hoje'
      : alvo === DIA.format(new Date(agora.getTime() + 86_400_000))
        ? 'amanhã'
        : alvo
  return `${dia}, ${HORA.format(instante)}`
}

/** Etiqueta do modelo que o dono escolheu na demanda (P3e). */
export function EtiquetaDoModelo({ situacao }: { situacao: SituacaoDoModelo }) {
  return (
    <span className="inline-flex items-center rounded-[6px] border border-execucao/40 px-2.5 py-0.5 text-[12.5px] font-[600] text-execucao">
      Modelo: {situacao.rotulo}
    </span>
  )
}

function textoDaEspera(s: SituacaoDoModelo, agora: Date): string | null {
  const [executor, modelo] = s.rotulo.split(' · ')
  switch (s.estado) {
    case 'sem_cota':
      return `Esperando a cota do ${executor} voltar (${quandoVolta(s.voltaEm!, agora)}).`
    case 'desligado':
      return `O ${executor} está desligado. A demanda espera ele ser ligado.`
    case 'modelo_fora':
      return `O ${modelo} não está mais liberado no ${executor}. A demanda espera.`
    case 'fora_do_ar':
      return `O ${executor} está fora do ar na oficina. A demanda espera ele voltar.`
    default:
      return null
  }
}

/** Faixa amarela enquanto o modelo escolhido não pode trabalhar: a Fábrica não troca sozinha (D3). */
export function EsperaDoModelo({ situacao, agora }: { situacao: SituacaoDoModelo; agora: Date }) {
  const texto = textoDaEspera(situacao, agora)
  if (texto === null) return null
  return (
    <div
      role="status"
      className="rounded-padrao border border-atencao/30 bg-tonal-atencao px-4 py-3 text-sm"
    >
      <p className="font-[600] text-text-primary">{texto}</p>
      <p className="mt-0.5 text-text-secondary">
        Você escolheu esse modelo, então a Fábrica não troca sozinha.
      </p>
    </div>
  )
}
