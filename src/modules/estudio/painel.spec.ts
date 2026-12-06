import { describe, expect, it } from 'vitest'
import type { EtapaNoAcompanhamento } from './acompanhamento'
import { situacaoNoPainel } from './painel'

function etapa(estado: string, chave = 'e1'): EtapaNoAcompanhamento {
  return { chave, tipo: 'codigo', estado, prUrl: null }
}

const base = { trabalhando: false, esperandoDono: false, etapas: [] as EtapaNoAcompanhamento[] }

describe('situacaoNoPainel', () => {
  it('esperandoDono vence tudo', () => {
    expect(
      situacaoNoPainel({
        ...base,
        esperandoDono: true,
        trabalhando: true,
        etapas: [etapa('executando')],
      }),
    ).toEqual({ texto: 'Esperando você', tom: 'atencao' })
  })

  it('etapa aguardando_dono ou bloqueada espera o dono', () => {
    for (const estado of ['aguardando_dono', 'bloqueada']) {
      expect(
        situacaoNoPainel({ ...base, etapas: [etapa('executando', 'a'), etapa(estado, 'b')] }),
      ).toEqual({
        texto: 'Esperando você',
        tom: 'atencao',
      })
    }
  })

  it('todas entregues espera o dono', () => {
    expect(situacaoNoPainel({ ...base, etapas: [etapa('mergeada'), etapa('concluida')] })).toEqual({
      texto: 'Esperando você',
      tom: 'atencao',
    })
  })

  it('etapa executando ou aguardando_gates está em execução, mesmo trabalhando', () => {
    for (const estado of ['executando', 'aguardando_gates']) {
      expect(situacaoNoPainel({ ...base, trabalhando: true, etapas: [etapa(estado)] })).toEqual({
        texto: 'Em execução',
        tom: 'execucao',
      })
    }
  })

  it('trabalhando ou sem etapas está planejando', () => {
    expect(situacaoNoPainel({ ...base, trabalhando: true, etapas: [etapa('pendente')] })).toEqual({
      texto: 'Planejando',
      tom: 'informacao',
    })
    expect(situacaoNoPainel(base)).toEqual({ texto: 'Planejando', tom: 'informacao' })
  })

  it('senão, parada', () => {
    expect(situacaoNoPainel({ ...base, etapas: [etapa('pendente')] })).toEqual({
      texto: 'Parada',
      tom: 'neutro',
    })
  })
})
