import { describe, expect, test } from 'vitest'
import {
  MAX_PERGUNTAS,
  aprovavelPelaPolitica,
  proximoTurno,
  type FotoDoPlanejamento,
} from './turnos'

const T0 = new Date('2026-11-29T10:00:00Z')
const min = (n: number) => new Date(T0.getTime() + n * 60_000)

const foto = (mais: Partial<FotoDoPlanejamento> = {}): FotoDoPlanejamento => ({
  nivel: 'planejar_comigo',
  encerrada: false,
  ultimaMensagem: null,
  perguntasFeitas: 0,
  revisao: null,
  revisoesDesdeODono: 0,
  turnoEmCurso: false,
  ultimoTurno: null,
  falhasSeguidas: 0,
  ultimoAvisoEm: null,
  ...mais,
})

const revisao = (
  estado: NonNullable<FotoDoPlanejamento['revisao']>['estado'],
  critica: 'aprovado' | 'ajustar' | null = null,
) => ({ id: 'r1', estado, criadaEm: min(5), critica })

describe('proximoTurno', () => {
  test('começa planejando, podendo perguntar no "planejar comigo"', () => {
    expect(proximoTurno(foto(), T0)).toEqual({
      tipo: 'planejar',
      motivo: 'inicio',
      podePerguntar: true,
    })
  })

  test('no "vai sozinho" o planejador não pergunta; depois do limite de perguntas, também não', () => {
    expect(proximoTurno(foto({ nivel: 'vai_sozinho' }), T0)).toMatchObject({ podePerguntar: false })
    expect(
      proximoTurno(
        foto({
          perguntasFeitas: MAX_PERGUNTAS,
          ultimaMensagem: { autor: 'dono', em: min(1) },
        }),
        T0,
      ),
    ).toMatchObject({ podePerguntar: false })
  })

  test('encerrada ou com turno em curso: nada', () => {
    expect(proximoTurno(foto({ encerrada: true }), T0)).toBeNull()
    expect(proximoTurno(foto({ turnoEmCurso: true }), T0)).toBeNull()
  })

  test('pergunta da Fábrica sem resposta: espera o dono', () => {
    expect(proximoTurno(foto({ ultimaMensagem: { autor: 'fabrica', em: min(1) } }), T0)).toBeNull()
  })

  test('resposta do dono (ou pedido de ajuste depois do plano) faz o planejador voltar', () => {
    expect(
      proximoTurno(
        foto({ ultimaMensagem: { autor: 'dono', em: min(9) }, revisao: revisao('criticada') }),
        T0,
      ),
    ).toMatchObject({ tipo: 'planejar', motivo: 'resposta' })
  })

  test('plano validado vai ao crítico; criticado ou aprovado espera o dono', () => {
    expect(proximoTurno(foto({ revisao: revisao('validada') }), T0)).toEqual({
      tipo: 'criticar',
      revisaoId: 'r1',
    })
    expect(proximoTurno(foto({ revisao: revisao('criticada', 'aprovado') }), T0)).toBeNull()
    expect(proximoTurno(foto({ revisao: revisao('aprovada', 'aprovado') }), T0)).toBeNull()
  })

  test('plano inválido ou crítico pedindo ajuste: o planejador refaz, até 3 revisões', () => {
    expect(
      proximoTurno(foto({ revisao: revisao('invalida'), revisoesDesdeODono: 1 }), T0),
    ).toMatchObject({ tipo: 'planejar', motivo: 'plano_invalido' })
    expect(
      proximoTurno(foto({ revisao: revisao('validada', 'ajustar'), revisoesDesdeODono: 2 }), T0),
    ).toMatchObject({ tipo: 'planejar', motivo: 'ajuste_do_critico' })
    expect(
      proximoTurno(foto({ revisao: revisao('validada', 'ajustar'), revisoesDesdeODono: 3 }), T0),
    ).toMatchObject({ tipo: 'avisar_dono' })
  })

  test('avisa o dono uma vez só', () => {
    const f = foto({
      revisao: revisao('invalida'),
      revisoesDesdeODono: 3,
      ultimaMensagem: { autor: 'fabrica', em: min(6) },
    })
    expect(proximoTurno(f, T0)).toMatchObject({ tipo: 'avisar_dono' })
    expect(proximoTurno({ ...f, ultimoAvisoEm: min(6) }, T0)).toBeNull()
  })

  test('falha técnica espera o recuo; três seguidas avisam o dono', () => {
    const falhou = { falhou: true, em: min(1), tentarDepoisDe: min(10) }
    expect(proximoTurno(foto({ ultimoTurno: falhou, falhasSeguidas: 1 }), min(5))).toBeNull()
    expect(proximoTurno(foto({ ultimoTurno: falhou, falhasSeguidas: 1 }), min(11))).toMatchObject({
      tipo: 'planejar',
    })
    expect(proximoTurno(foto({ ultimoTurno: falhou, falhasSeguidas: 3 }), min(11))).toMatchObject({
      tipo: 'avisar_dono',
    })
  })
})

describe('aprovavelPelaPolitica', () => {
  const base = {
    nivel: 'vai_sozinho' as const,
    temTela: false,
    conteudo: { triagem: { risco: 'baixo' } },
    critica: 'aprovado' as const,
  }
  test('vai sozinho, baixo risco, sem tela e crítico aprovou', () => {
    expect(aprovavelPelaPolitica(base)).toBe(true)
  })
  test('qualquer outra coisa vai ao dono', () => {
    expect(aprovavelPelaPolitica({ ...base, nivel: 'planejar_comigo' })).toBe(false)
    expect(aprovavelPelaPolitica({ ...base, temTela: true })).toBe(false)
    expect(aprovavelPelaPolitica({ ...base, conteudo: { triagem: { risco: 'medio' } } })).toBe(
      false,
    )
    expect(aprovavelPelaPolitica({ ...base, conteudo: {} })).toBe(false)
    expect(aprovavelPelaPolitica({ ...base, critica: 'ajustar' })).toBe(false)
  })
})
