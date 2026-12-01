import { describe, expect, test } from 'vitest'
import { bancoEhDeQa } from './semente-qa'

const url = (banco: string) => `postgresql://usuario:ficticia@localhost:5432/${banco}`

describe('bancoEhDeQa', () => {
  test('aceita banco terminado em _qa', () => {
    expect(bancoEhDeQa(url('flow_qa'))).toBe(true)
    expect(bancoEhDeQa(`${url('flow_qa')}?schema=public`)).toBe(true)
  })

  test('recusa os demais bancos', () => {
    expect(bancoEhDeQa(url('flow_teste'))).toBe(false)
    expect(bancoEhDeQa(url('flow_qa_antigo'))).toBe(false)
    expect(bancoEhDeQa(`${url('flow')}?application_name=x_qa`)).toBe(false)
  })

  test('recusa URL ausente, inválida ou sem banco', () => {
    expect(bancoEhDeQa(undefined)).toBe(false)
    expect(bancoEhDeQa('')).toBe(false)
    expect(bancoEhDeQa('flow_qa')).toBe(false)
    expect(bancoEhDeQa('postgresql://localhost:5432')).toBe(false)
  })
})
