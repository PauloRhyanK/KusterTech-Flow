import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { pedirMudancaNaTela } from '@/modules/estudio/canvas-service'
import { vezDoTurnoDoEstudio } from '@/modules/estudio/model'
import { fotografar } from '@/modules/estudio/turno'
import {
  AGORA,
  cenario,
  ELEMENTO,
  min,
  pedir,
  prepararAmbiente,
  type Ambiente,
} from './estudio-canvas-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-pedido@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

describe('pedir mudança num elemento da tela (E8a)', () => {
  test('cria o pedido e a mensagem de sistema', async () => {
    const { ideiaId, telaId, versaoId } = await cenario(a, { pedido: false })
    const { pedidoId } = await pedirMudancaNaTela(
      a.admin,
      telaId,
      { versaoBaseId: versaoId, elemento: ELEMENTO, texto: '  Deixar maior  ' },
      AGORA,
    )
    const p = await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId } })
    expect(p).toMatchObject({
      telaId,
      versaoBaseId: versaoId,
      estado: 'aberto',
      texto: 'Deixar maior',
      elemento: ELEMENTO,
      criadoPorId: a.admin.usuarioId,
    })
    const m = await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId, autor: 'sistema' } })
    expect(m.texto).toBe('Você pediu na tela 2 · Confirmar: Deixar maior')
    // e o turno desenhar pega o pedido
    expect((await pedir(a, min(1)))?.finalidade).toBe('desenhar')
  })

  test('segundo pedido na mesma tela é recusado', async () => {
    const { telaId, versaoId } = await cenario(a)
    await expect(
      pedirMudancaNaTela(a.admin, telaId, {
        versaoBaseId: versaoId,
        elemento: ELEMENTO,
        texto: 'Outra',
      }),
    ).rejects.toThrow('Já há um pedido nesta tela; espere o parceiro.')
  })

  test('base desatualizada é recusada', async () => {
    const { telaId, versaoId } = await cenario(a, { pedido: false })
    await db.versaoDaTela.update({ where: { id: versaoId }, data: { estado: 'antiga' } })
    await db.versaoDaTela.create({
      data: { telaId, numero: 2, html: '<main>v2</main>', autor: 'conversa', resumo: 'x' },
    })
    await expect(
      pedirMudancaNaTela(a.admin, telaId, {
        versaoBaseId: versaoId,
        elemento: ELEMENTO,
        texto: 'x',
      }),
    ).rejects.toThrow('Há uma versão mais nova desta tela.')
  })

  test('doopId que não está no HTML é recusado', async () => {
    const { telaId, versaoId } = await cenario(a, { pedido: false })
    await expect(
      pedirMudancaNaTela(a.admin, telaId, {
        versaoBaseId: versaoId,
        elemento: { ...ELEMENTO, doopId: 'nao-existe' },
        texto: 'x',
      }),
    ).rejects.toThrow('Esse elemento não está na versão atual desta tela.')
  })

  test('texto vazio é recusado', async () => {
    const { telaId, versaoId } = await cenario(a, { pedido: false })
    await expect(
      pedirMudancaNaTela(a.admin, telaId, {
        versaoBaseId: versaoId,
        elemento: ELEMENTO,
        texto: ' ',
      }),
    ).rejects.toThrow('Diga o que mudar.')
  })

  test('a mensagem de sistema não dispara o conversar', async () => {
    const { ideiaId, telaId, versaoId } = await cenario(a, { pedido: false })
    // a fala do dono já foi lida por um turno
    await db.turnoDePlanejamento.create({
      data: {
        ideiaId,
        finalidade: 'conversar',
        iniciadoEm: min(-2),
        encerradoEm: min(-2),
        ateSeq: (await db.mensagemDaIdeia.aggregate({ _max: { seq: true } }))._max.seq,
        resultado: { tipo: 'turno', modelo: 'opus', continuar: false },
      },
    })
    await pedirMudancaNaTela(a.admin, telaId, {
      versaoBaseId: versaoId,
      elemento: ELEMENTO,
      texto: 'x',
    })
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
    expect(vezDoTurnoDoEstudio((await fotografar(db, ideia)).foto, AGORA)).toBeNull()
  })

  test('sem permissão → ErroDeAutorizacao', async () => {
    const { telaId, versaoId } = await cenario(a, { pedido: false })
    const leitor: Sujeito = {
      usuarioId: a.admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: null }],
    }
    await expect(
      pedirMudancaNaTela(leitor, telaId, {
        versaoBaseId: versaoId,
        elemento: ELEMENTO,
        texto: 'x',
      }),
    ).rejects.toBeInstanceOf(ErroDeAutorizacao)
  })
})
