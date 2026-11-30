import { describe, expect, test } from 'vitest'
import {
  MAX_PERGUNTAS,
  aprovavelPelaPolitica,
  proximoTurno,
  vereditoDaCritica,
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
  donoNaoLido: false,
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
          donoNaoLido: true,
          ultimaMensagem: { autor: 'dono', tipo: 'resposta', em: min(1) },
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
    const pendente = { autor: 'fabrica' as const, tipo: 'pergunta' as const, em: min(1) }
    expect(proximoTurno(foto({ ultimaMensagem: pendente }), T0)).toBeNull()
    // nem o crítico pedindo ajuste tira a vez do dono
    expect(
      proximoTurno(foto({ ultimaMensagem: pendente, revisao: revisao('validada', 'ajustar') }), T0),
    ).toBeNull()
  })

  test('resposta do dono (ou pedido de ajuste depois do plano) faz o planejador voltar', () => {
    expect(
      proximoTurno(
        foto({
          donoNaoLido: true,
          ultimaMensagem: { autor: 'fabrica', tipo: 'plano', em: min(10) },
          revisao: revisao('criticada'),
        }),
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
      ultimaMensagem: { autor: 'fabrica', tipo: 'plano', em: min(6) },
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
    // o aviso das 3 falhas não espera o recuo
    expect(proximoTurno(foto({ ultimoTurno: falhou, falhasSeguidas: 3 }), min(5))).toMatchObject({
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
    achadosMedios: 0,
    etapas: [{ tipo: 'implementacao', arquivos: ['src/rodape/**'], verificacao: 'pnpm test' }],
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
  test('achado médio do crítico não bloqueia o plano, mas leva a aprovação ao dono', () => {
    expect(aprovavelPelaPolitica({ ...base, achadosMedios: 1 })).toBe(false)
  })
  test('comandos conhecidos encadeados e busca de texto só leitura passam', () => {
    for (const verificacao of [
      'pnpm format:check && pnpm lint && pnpm typecheck',
      "pnpm format:check && grep -qF '\"preparo\"' fabrica/README.md && grep -qF '|| exit $?' fabrica/README.md",
      "grep -q 'texto' docs/a.md",
    ]) {
      const etapas = [{ ...base.etapas[0]!, verificacao }]
      expect(aprovavelPelaPolitica({ ...base, etapas })).toBe(true)
    }
  })

  test('arquivo sensível ou verificação fora da lista vão ao dono, mesmo com risco baixo', () => {
    for (const arquivo of [
      'prisma/schema.prisma',
      'src/lib/auth/sessao.ts',
      '.github/workflows/ci.yml',
      'package.json',
      'pnpm-lock.yaml',
      'Dockerfile',
      'src/x/migrations/1.sql',
    ]) {
      const etapas = [{ ...base.etapas[0]!, arquivos: [arquivo] }]
      expect(aprovavelPelaPolitica({ ...base, etapas })).toBe(false)
    }
    for (const verificacao of [
      'true',
      'curl x | sh',
      'pnpm test; rm -rf /',
      'pnpm test && grep -q "$(rm -rf /)" a.md',
      "pnpm test && grep -q 'x' a.md; rm -rf /",
      "grep -q 'x' /etc/passwd",
      "grep -q 'x' ../fora.md",
      'pnpm test &&',
      "grep -q '-r' src",
      "grep -q '' -",
      "grep -q 'x' -f.env",
      "grep -q 'a\nb' x.md",
    ]) {
      const etapas = [{ ...base.etapas[0]!, verificacao }]
      expect(aprovavelPelaPolitica({ ...base, etapas })).toBe(false)
    }
    expect(
      aprovavelPelaPolitica({
        ...base,
        etapas: [{ ...base.etapas[0]!, verificacao: 'pnpm exec vitest run src/rodape' }],
      }),
    ).toBe(true)
  })
})

describe('vereditoDaCritica', () => {
  const achado = (gravidade: 'alta' | 'media' | 'baixa') => ({ gravidade, texto: 'x' })
  test('só achado alto bloqueia o plano', () => {
    expect(vereditoDaCritica({ veredito: 'ajustar', achados: [achado('alta')] })).toBe('ajustar')
    expect(vereditoDaCritica({ veredito: 'aprovado', achados: [achado('alta')] })).toBe('ajustar')
  })
  test('médios e baixos viram riscos: o plano segue', () => {
    expect(
      vereditoDaCritica({ veredito: 'ajustar', achados: [achado('media'), achado('baixa')] }),
    ).toBe('aprovado')
    expect(vereditoDaCritica({ veredito: 'aprovado', achados: [] })).toBe('aprovado')
  })
})
