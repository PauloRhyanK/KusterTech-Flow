import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { decifrarSegredo, MENSAGEM_SEM_CHAVE } from '@/lib/segredos'
import {
  alternarConta,
  apagarChaveDaApi,
  editarConta,
  moverConta,
  salvarChaveDaApi,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const CHAVE_API = 'sk-ant-teste-' + 'a'.repeat(24)
const CHAVE_DOS_SEGREDOS = Buffer.alloc(32, 7)
const ORIGINAL = process.env.FLOW_CHAVE_DOS_SEGREDOS

let admin: Sujeito
let leitor: Sujeito

async function semearContas() {
  const base = { executor: 'claude', modeloPadrao: 'sonnet', modelos: ['opus', 'sonnet', 'haiku'] }
  await db.contaDeExecucao.deleteMany()
  await db.contaDeExecucao.createMany({
    data: [
      { chave: 'fabrica', rotulo: 'Assinatura', ordem: 1, ...base },
      { chave: 'fabrica-reserva', rotulo: 'Reserva', ordem: 2, ...base },
      { chave: 'fabrica-api', rotulo: 'Chave de API', ordem: 3, tipo: 'api', ...base },
    ],
  })
}

const ordens = async () =>
  (await db.contaDeExecucao.findMany({ orderBy: { ordem: 'asc' } })).map((c) => [c.chave, c.ordem])

beforeEach(async () => {
  process.env.FLOW_CHAVE_DOS_SEGREDOS = CHAVE_DOS_SEGREDOS.toString('base64')
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-chave@local.test',
    nome: 'Admin Chave',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  leitor = { usuarioId: u.id, papeis: [{ papel: 'LEITOR', clienteId: null }] }
  await semearContas()
})

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.FLOW_CHAVE_DOS_SEGREDOS
  else process.env.FLOW_CHAVE_DOS_SEGREDOS = ORIGINAL
})

afterAll(async () => {
  await db.$disconnect()
})

describe('permissão', () => {
  test('sem configuracoes.gerenciar as quatro funções recusam e o banco não muda', async () => {
    const antes = await db.contaDeExecucao.findMany({ orderBy: { chave: 'asc' } })
    const edicao = { rotulo: 'X', modelos: ['sonnet'], modeloPadrao: 'sonnet' }
    await expect(salvarChaveDaApi(leitor, 'fabrica-api', CHAVE_API)).rejects.toThrow()
    await expect(apagarChaveDaApi(leitor, 'fabrica-api')).rejects.toThrow()
    await expect(editarConta(leitor, 'fabrica', edicao)).rejects.toThrow()
    await expect(moverConta(leitor, 'fabrica', 'abaixo')).rejects.toThrow()
    expect(await db.contaDeExecucao.findMany({ orderBy: { chave: 'asc' } })).toEqual(antes)
    expect(await db.eventoOperacional.count()).toBe(0)
  })
})

describe('salvarChaveDaApi', () => {
  test('recusa conta de assinatura', async () => {
    await expect(salvarChaveDaApi(admin, 'fabrica', CHAVE_API)).rejects.toThrow(
      'Só a conta de API guarda chave.',
    )
  })

  test('recusa chave fora do formato', async () => {
    await expect(salvarChaveDaApi(admin, 'fabrica-api', 'sk-ant-curta')).rejects.toThrow(
      'Chave da Anthropic inválida.',
    )
  })

  test('recusa conta inexistente', async () => {
    await expect(salvarChaveDaApi(admin, 'nao-existe', CHAVE_API)).rejects.toThrow(
      'Conta não encontrada.',
    )
  })

  test('grava cifrada, só com o final aberto', async () => {
    const r = await salvarChaveDaApi(admin, 'fabrica-api', `  ${CHAVE_API}  `)
    expect(r).toEqual({ rotulo: 'Chave de API', final: CHAVE_API.slice(-4) })
    const conta = await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica-api' } })
    expect(conta.chaveApiCifrada).not.toContain(CHAVE_API)
    expect(
      decifrarSegredo(conta.chaveApiCifrada!, 'conta-de-execucao:fabrica-api', CHAVE_DOS_SEGREDOS),
    ).toBe(CHAVE_API)
    expect(() =>
      decifrarSegredo(conta.chaveApiCifrada!, 'conta-de-execucao:fabrica', CHAVE_DOS_SEGREDOS),
    ).toThrow()
    expect(conta.chaveApiFinal).toBe(CHAVE_API.slice(-4))
    expect(conta.chaveApiTrocadaPorId).toBe(admin.usuarioId)
    expect(conta.chaveApiTrocadaEm).toBeInstanceOf(Date)
    expect(conta.atualizadaPorId).toBe(admin.usuarioId)
  })

  test('sem FLOW_CHAVE_DOS_SEGREDOS recusa com a mensagem própria e não grava', async () => {
    delete process.env.FLOW_CHAVE_DOS_SEGREDOS
    await expect(salvarChaveDaApi(admin, 'fabrica-api', CHAVE_API)).rejects.toThrow(
      MENSAGEM_SEM_CHAVE,
    )
    const conta = await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica-api' } })
    expect(conta.chaveApiCifrada).toBeNull()
  })
})

describe('apagarChaveDaApi', () => {
  test('limpa os quatro campos e desliga a conta', async () => {
    await salvarChaveDaApi(admin, 'fabrica-api', CHAVE_API)
    await alternarConta(admin, 'fabrica-api', true)
    expect(await apagarChaveDaApi(admin, 'fabrica-api')).toEqual({ rotulo: 'Chave de API' })
    const conta = await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica-api' } })
    expect(conta).toMatchObject({
      chaveApiCifrada: null,
      chaveApiFinal: null,
      chaveApiTrocadaEm: null,
      chaveApiTrocadaPorId: null,
      ligada: false,
    })
  })

  test('recusa conta de assinatura', async () => {
    await expect(apagarChaveDaApi(admin, 'fabrica')).rejects.toThrow(
      'Só a conta de API guarda chave.',
    )
  })
})

describe('alternarConta com chave', () => {
  test('conta de API sem chave não liga; com chave liga', async () => {
    await expect(alternarConta(admin, 'fabrica-api', true)).rejects.toThrow(
      'Salve a chave antes de ligar.',
    )
    expect(
      (await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica-api' } })).ligada,
    ).toBe(false)
    await salvarChaveDaApi(admin, 'fabrica-api', CHAVE_API)
    expect(await alternarConta(admin, 'fabrica-api', true)).toEqual({
      rotulo: 'Chave de API',
      ligada: true,
    })
  })

  test('conta de assinatura continua ligando sem chave', async () => {
    expect((await alternarConta(admin, 'fabrica', true)).ligada).toBe(true)
  })
})

describe('editarConta', () => {
  test('grava os campos válidos', async () => {
    const r = await editarConta(admin, 'fabrica', {
      rotulo: '  Principal  ',
      modelos: ['opus', 'haiku'],
      modeloPadrao: 'haiku',
    })
    expect(r).toEqual({ rotulo: 'Principal' })
    const conta = await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica' } })
    expect(conta).toMatchObject({
      rotulo: 'Principal',
      modelos: ['opus', 'haiku'],
      modeloPadrao: 'haiku',
      atualizadaPorId: admin.usuarioId,
    })
  })

  test('recusa com a mensagem da regra e não grava', async () => {
    await expect(
      editarConta(admin, 'fabrica', { rotulo: 'X', modelos: ['opus'], modeloPadrao: 'haiku' }),
    ).rejects.toThrow('O modelo padrão precisa estar entre os liberados.')
    await expect(
      editarConta(admin, 'fabrica', { rotulo: '', modelos: ['opus'], modeloPadrao: 'opus' }),
    ).rejects.toThrow('O nome precisa ter de 1 a 40 caracteres.')
    expect(
      (await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica' } })).rotulo,
    ).toBe('Assinatura')
  })

  test('recusa conta inexistente', async () => {
    await expect(
      editarConta(admin, 'nao-existe', { rotulo: 'X', modelos: ['opus'], modeloPadrao: 'opus' }),
    ).rejects.toThrow('Conta não encontrada.')
  })
})

describe('moverConta', () => {
  test('troca a ordem com a vizinha', async () => {
    await moverConta(admin, 'fabrica-reserva', 'acima')
    expect(await ordens()).toEqual([
      ['fabrica-reserva', 1],
      ['fabrica', 2],
      ['fabrica-api', 3],
    ])
    await moverConta(admin, 'fabrica-reserva', 'abaixo')
    expect(await ordens()).toEqual([
      ['fabrica', 1],
      ['fabrica-reserva', 2],
      ['fabrica-api', 3],
    ])
  })

  test('na ponta não muda nada', async () => {
    await moverConta(admin, 'fabrica', 'acima')
    await moverConta(admin, 'fabrica-api', 'abaixo')
    expect(await ordens()).toEqual([
      ['fabrica', 1],
      ['fabrica-reserva', 2],
      ['fabrica-api', 3],
    ])
  })

  test('duas chamadas em paralelo não repetem ordem nem perdem conta', async () => {
    await Promise.allSettled([
      moverConta(admin, 'fabrica-reserva', 'acima'),
      moverConta(admin, 'fabrica-api', 'acima'),
    ])
    const lista = await ordens()
    expect(lista.map(([c]) => c).sort()).toEqual(['fabrica', 'fabrica-api', 'fabrica-reserva'])
    const valores = lista.map(([, o]) => o)
    expect(new Set(valores).size).toBe(valores.length)
  })
})

describe('eventos', () => {
  test('registram o que aconteceu sem a chave aberta', async () => {
    await salvarChaveDaApi(admin, 'fabrica-api', CHAVE_API)
    await editarConta(admin, 'fabrica', { rotulo: 'P', modelos: ['opus'], modeloPadrao: 'opus' })
    await moverConta(admin, 'fabrica-reserva', 'acima')
    await apagarChaveDaApi(admin, 'fabrica-api')
    const eventos = await db.eventoOperacional.findMany({ orderBy: { seq: 'asc' } })
    expect(eventos.map((e) => [e.tipo, e.entidade, e.entidadeId, e.origem])).toEqual([
      ['chave_api_salva', 'conta', 'fabrica-api', 'painel'],
      ['conta_editada', 'conta', 'fabrica', 'painel'],
      ['conta_movida', 'conta', 'fabrica-reserva', 'painel'],
      ['chave_api_apagada', 'conta', 'fabrica-api', 'painel'],
    ])
    expect(eventos[0]!.dados).toEqual({ por: admin.usuarioId, final: CHAVE_API.slice(-4) })
    expect(eventos[1]!.dados).toEqual({
      por: admin.usuarioId,
      rotulo: 'P',
      modelos: ['opus'],
      modeloPadrao: 'opus',
    })
    expect(eventos[2]!.dados).toEqual({ por: admin.usuarioId, direcao: 'acima' })
    expect(eventos[3]!.dados).toEqual({ por: admin.usuarioId })
    expect(new Set(eventos.map((e) => e.idExterno)).size).toBe(4)
    for (const e of eventos) expect(JSON.stringify(e.dados).includes(CHAVE_API)).toBe(false)
  })

  test('na ponta, mover não registra evento', async () => {
    await moverConta(admin, 'fabrica', 'acima')
    expect(await db.eventoOperacional.count()).toBe(0)
  })
})
