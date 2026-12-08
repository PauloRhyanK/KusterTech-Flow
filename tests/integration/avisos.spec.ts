import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { limparBanco } from './banco-de-teste'

const enviar = vi.fn()
vi.mock('@/modules/avisos/telegram', () => ({ enviarTelegram: (...a: unknown[]) => enviar(...a) }))

import { avisarUmaVez } from '@/modules/avisos/service'

const aviso = {
  chave: 'plantao-1',
  titulo: 'Entrega travada',
  projeto: 'Alfa',
  href: '/projetos/x',
}
const agora = new Date('2026-12-07T12:00:00Z')

beforeEach(async () => {
  await limparBanco()
  enviar.mockReset()
  enviar.mockResolvedValue('enviado')
})

afterAll(async () => {
  await db.$disconnect()
})

describe('avisarUmaVez', () => {
  test('primeira vez: novo, grava o evento e manda uma mensagem', async () => {
    expect(await avisarUmaVez(aviso, agora)).toBe('novo')
    expect(enviar).toHaveBeenCalledTimes(1)
    const e = await db.eventoOperacional.findUniqueOrThrow({
      where: { idExterno: 'aviso:plantao-1' },
    })
    expect(e).toMatchObject({
      entidade: 'aviso',
      entidadeId: 'plantao-1',
      tipo: 'aviso_do_plantao',
      origem: 'flow',
      dados: aviso,
    })
    expect(e.em).toEqual(agora)
  })

  test('segunda vez com a mesma chave: repetido e não manda nada', async () => {
    await avisarUmaVez(aviso, agora)
    enviar.mockClear()
    expect(await avisarUmaVez(aviso, agora)).toBe('repetido')
    expect(enviar).not.toHaveBeenCalled()
    expect(await db.eventoOperacional.count()).toBe(1)
  })

  test('Telegram falhando: ainda novo e o evento fica gravado', async () => {
    enviar.mockResolvedValue('falhou')
    expect(await avisarUmaVez(aviso, agora)).toBe('novo')
    expect(await db.eventoOperacional.count()).toBe(1)
  })
})
