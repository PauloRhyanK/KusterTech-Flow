import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { limparBanco } from './banco-de-teste'

beforeEach(async () => {
  await limparBanco()
})

afterAll(async () => {
  await db.$disconnect()
})

const novaIdeia = () =>
  db.ideia.create({
    data: {
      titulo: 'Agenda online',
      origem: 'ideia',
      escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
      ferramentas: {},
    },
  })

describe('modelo de dados dos especialistas (E12)', () => {
  test('cria pedido com os padrões', async () => {
    const ideia = await novaIdeia()
    const pedido = await db.pedidoDeEspecialista.create({
      data: { ideiaId: ideia.id, papel: 'seguranca', modelo: 'claude:sonnet', pedidoPor: 'dono' },
    })
    expect(pedido).toMatchObject({
      pergunta: '',
      estado: 'aberto',
      turnoId: null,
      mensagemId: null,
      criadoPorId: null,
    })
  })

  test('dois pedidos em curso na mesma ideia violam o índice', async () => {
    const ideia = await novaIdeia()
    const dados = {
      ideiaId: ideia.id,
      papel: 'dados',
      modelo: 'claude:sonnet',
      pedidoPor: 'dono',
      estado: 'em_curso',
    }
    await db.pedidoDeEspecialista.create({ data: dados })
    await expect(db.pedidoDeEspecialista.create({ data: dados })).rejects.toThrow()
    // abertos podem ser vários
    await db.pedidoDeEspecialista.create({ data: { ...dados, estado: 'aberto' } })
    await db.pedidoDeEspecialista.create({ data: { ...dados, estado: 'aberto' } })
    expect(await db.pedidoDeEspecialista.count({ where: { ideiaId: ideia.id } })).toBe(3)
  })

  test('apagar a ideia apaga os pedidos', async () => {
    const ideia = await novaIdeia()
    await db.pedidoDeEspecialista.create({
      data: { ideiaId: ideia.id, papel: 'interface', modelo: 'claude:opus', pedidoPor: 'parceiro' },
    })
    await db.ideia.delete({ where: { id: ideia.id } })
    expect(await db.pedidoDeEspecialista.count()).toBe(0)
  })

  test('mensagem guarda papel', async () => {
    const ideia = await novaIdeia()
    const m = await db.mensagemDaIdeia.create({
      data: { ideiaId: ideia.id, autor: 'especialista', papel: 'seguranca', texto: 'Cuidado.' },
    })
    expect(m.papel).toBe('seguranca')
    const doDono = await db.mensagemDaIdeia.create({
      data: { ideiaId: ideia.id, autor: 'dono', texto: 'Oi' },
    })
    expect(doDono.papel).toBeNull()
  })
})
