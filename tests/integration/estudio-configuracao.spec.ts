import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { obterConfiguracao } from '@/modules/estudio/queries'
import { configurarIdeia, criarIdeia } from '@/modules/estudio/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')

let admin: Sujeito
let clinica: string
let loja: string
let agenda: string
let vitrine: string

const BASE = {
  parceiro: 'claude:sonnet',
  autonomiaDoPlanejamento: 'autonomo',
  aprovacaoVisual: 'conjunto',
  nivelDeExecucao: 'vai_sozinho',
  escopo: { clientes: [] as string[], projetos: [] as string[], padroes: true },
  ferramentas: { conhecimento: 'manual', demandas_parecidas: 'nao' },
} as const

const configuracao = (extra: Partial<Parameters<typeof configurarIdeia>[2]> = {}) => ({
  ...BASE,
  escopo: { ...BASE.escopo },
  ferramentas: { ...BASE.ferramentas },
  ...extra,
})

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-estudio@local.test', nome: 'Admin', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  loja = (
    await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
  ).id
  agenda = (
    await db.projeto.create({
      data: {
        nome: 'Agenda Exemplo',
        nomeNormalizado: 'agenda exemplo',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  vitrine = (
    await db.projeto.create({
      data: {
        nome: 'Vitrine Exemplo',
        nomeNormalizado: 'vitrine exemplo',
        clientes: { create: { clienteId: loja } },
      },
    })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

const nova = async (
  e: { origem?: 'ideia' | 'evolucao'; clienteId?: string; projetoId?: string } = {},
) =>
  (
    await criarIdeia(
      admin,
      {
        origem: e.origem ?? 'ideia',
        texto: 'Agenda online',
        clienteId: e.clienteId,
        projetoId: e.projetoId,
      },
      AGORA,
    )
  ).ideiaId

describe('configurarIdeia', () => {
  test('configurar move rascunho para explorando', async () => {
    const id = await nova({ clienteId: clinica })
    await configurarIdeia(
      admin,
      id,
      configuracao({ escopo: { clientes: [clinica], projetos: [agenda], padroes: true } }),
    )
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id } })
    expect(ideia).toMatchObject({
      estado: 'explorando',
      parceiro: 'claude:sonnet',
      autonomiaDoPlanejamento: 'autonomo',
      aprovacaoVisual: 'conjunto',
      nivelDeExecucao: 'VAI_SOZINHO',
      escopo: { conversa: true, clientes: [clinica], projetos: [agenda], padroes: true },
      ferramentas: { conhecimento: 'manual', demandas_parecidas: 'nao', ler_projeto: 'auto' },
    })
  })

  test('parceiro codex:gpt é recusado com "Escolha um parceiro ligado."', async () => {
    const id = await nova()
    await expect(
      configurarIdeia(admin, id, configuracao({ parceiro: 'codex:gpt' })),
    ).rejects.toThrow(new ErroDeDominio('Escolha um parceiro ligado.'))
  })

  test('configurarIdeia recusa parceiro de conta desligada e aceita depois de ligar', async () => {
    const id = await nova()
    await expect(
      configurarIdeia(admin, id, configuracao({ parceiro: 'codex:gpt-6.2-sol' })),
    ).rejects.toThrow(new ErroDeDominio('Escolha um parceiro ligado.'))
    await db.contaDeExecucao.update({ where: { chave: 'fabrica-codex' }, data: { ligada: true } })
    await configurarIdeia(admin, id, configuracao({ parceiro: 'codex:gpt-6.2-sol' }))
    expect((await db.ideia.findUniqueOrThrow({ where: { id } })).parceiro).toBe('codex:gpt-6.2-sol')
  })

  test('cliente que o sujeito não pode ler (conhecimento.ler daquele cliente) é recusado', async () => {
    const id = await nova()
    // Só o ADMIN tem `configuracoes.gerenciar` e ele lê todo cliente; a regra por cliente (e projeto sem
    // cliente só para o leitor global) é a função pura `podeLerOEscopoMarcado`, testada com sujeito
    // restrito em `model.spec.ts`. Aqui: quem não gerencia para antes, e cliente inexistente é recusado.
    const leitorDaClinica: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: clinica }],
    }
    await expect(
      configurarIdeia(
        leitorDaClinica,
        id,
        configuracao({ escopo: { clientes: [loja], projetos: [], padroes: false } }),
      ),
    ).rejects.toBeInstanceOf(ErroDeAutorizacao)
    await expect(
      configurarIdeia(
        admin,
        id,
        configuracao({ escopo: { clientes: ['nao-existe'], projetos: [], padroes: false } }),
      ),
    ).rejects.toThrow(new ErroDeDominio('Cliente não encontrado.'))
  })

  test('projeto inexistente é recusado sem dizer qual', async () => {
    const id = await nova()
    const erro = await configurarIdeia(
      admin,
      id,
      configuracao({ escopo: { clientes: [], projetos: [agenda, 'proj-sumido'], padroes: false } }),
    ).catch((e: unknown) => e)
    expect(erro).toEqual(new ErroDeDominio('Projeto não encontrado.'))
    expect((erro as Error).message).not.toContain('proj-sumido')
  })

  test('cliente ou projeto arquivado é recusado como não encontrado', async () => {
    const id = await nova()
    await db.cliente.update({ where: { id: loja }, data: { arquivadoEm: AGORA } })
    await db.projeto.update({ where: { id: agenda }, data: { arquivadoEm: AGORA } })
    await expect(
      configurarIdeia(
        admin,
        id,
        configuracao({ escopo: { clientes: [loja], projetos: [], padroes: false } }),
      ),
    ).rejects.toThrow(new ErroDeDominio('Cliente não encontrado.'))
    await expect(
      configurarIdeia(
        admin,
        id,
        configuracao({ escopo: { clientes: [], projetos: [agenda], padroes: false } }),
      ),
    ).rejects.toThrow(new ErroDeDominio('Projeto não encontrado.'))
    const evolucao = await nova({ origem: 'evolucao' })
    await expect(
      configurarIdeia(admin, evolucao, configuracao({ projetoId: agenda })),
    ).rejects.toThrow(new ErroDeDominio('Projeto não encontrado.'))
    await expect(nova({ clienteId: loja })).rejects.toThrow(
      new ErroDeDominio('Cliente não encontrado.'),
    )
  })

  test('escopo.conversa é sempre true', async () => {
    const id = await nova()
    await configurarIdeia(admin, id, {
      ...configuracao(),
      escopo: { conversa: false, clientes: [], projetos: [], padroes: false } as never,
    })
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id } })
    expect(ideia.escopo).toEqual({ conversa: true, clientes: [], projetos: [], padroes: false })
  })

  test('mudar a autonomia em explorando não muda o estado', async () => {
    const id = await nova()
    await configurarIdeia(admin, id, configuracao())
    await configurarIdeia(admin, id, configuracao({ autonomiaDoPlanejamento: 'colaborativo' }))
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id } })
    expect(ideia).toMatchObject({ estado: 'explorando', autonomiaDoPlanejamento: 'colaborativo' })
  })

  test('ideia consolidada não aceita configuração', async () => {
    const id = await nova()
    await db.ideia.update({ where: { id }, data: { estado: 'consolidada' } })
    await expect(configurarIdeia(admin, id, configuracao())).rejects.toThrow(
      new ErroDeDominio('Esta ideia já virou demanda.'),
    )
  })

  test('evolução escolhe o projeto, que entra no escopo', async () => {
    const id = await nova({ origem: 'evolucao' })
    await configurarIdeia(admin, id, configuracao({ projetoId: vitrine }))
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id } })
    expect(ideia.projetoId).toBe(vitrine)
    expect(ideia.escopo).toMatchObject({ projetos: [vitrine] })
  })

  test('evolução sem projeto é recusada', async () => {
    const id = await nova({ origem: 'evolucao' })
    await expect(configurarIdeia(admin, id, configuracao())).rejects.toThrow(
      new ErroDeDominio('Escolha o projeto que vai evoluir.'),
    )
    expect((await db.ideia.findUniqueOrThrow({ where: { id } })).estado).toBe('rascunho')
    // com o projeto já na ideia, não precisa mandar de novo
    const comProjeto = await nova({ origem: 'evolucao', projetoId: agenda })
    await configurarIdeia(admin, comProjeto, configuracao())
    expect((await db.ideia.findUniqueOrThrow({ where: { id: comProjeto } })).estado).toBe(
      'explorando',
    )
  })

  test('ferramenta fora da configuração ou modo inválido é recusado', async () => {
    const id = await nova()
    await expect(
      configurarIdeia(admin, id, configuracao({ ferramentas: { ler_projeto: 'nao' } })),
    ).rejects.toThrow(new ErroDeDominio('Ferramenta inválida.'))
    await expect(
      configurarIdeia(
        admin,
        id,
        configuracao({ ferramentas: { conhecimento: 'talvez' as never } }),
      ),
    ).rejects.toThrow(new ErroDeDominio('Ferramenta inválida.'))
  })
})

describe('obterConfiguracao', () => {
  test('traz a ideia, as opções e os parceiros (Codex e Antigravity desligados)', async () => {
    const id = await nova({ clienteId: clinica })
    const c = await obterConfiguracao(admin, id)
    expect(c?.ideia).toMatchObject({
      id,
      estado: 'rascunho',
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: 'aprovar_desenho',
      escopo: { conversa: true, clientes: [clinica], projetos: [], padroes: false },
      ferramentas: { conhecimento: 'auto', demandas_parecidas: 'auto' },
    })
    expect(c?.clientes.map((x) => x.nome)).toEqual(['Clínica Exemplo', 'Loja Exemplo'])
    expect(c?.projetos.map((x) => x.nome)).toEqual(['Agenda Exemplo', 'Vitrine Exemplo'])
    expect(c?.parceiros.map((p) => [p.valor, p.ligado])).toEqual([
      ['claude:opus', true],
      ['claude:sonnet', true],
      ['codex', false],
      ['agy', false],
    ])
    expect(c?.parceiros[2]?.ajuda).toBe('Conta desligada em Contas e cotas.')
  })

  test('com a conta do Codex ligada, os modelos dela aparecem ligados', async () => {
    await db.contaDeExecucao.update({ where: { chave: 'fabrica-codex' }, data: { ligada: true } })
    const id = await nova({ clienteId: clinica })
    const c = await obterConfiguracao(admin, id)
    expect(c?.parceiros.filter((p) => p.ligado).map((p) => p.valor)).toEqual([
      'claude:opus',
      'claude:sonnet',
      'codex:gpt-6.2-sol',
      'codex:gpt-6.2-astra',
      'codex:gpt-6-luna',
    ])
  })

  test('leitor do cliente A não vê a ideia do cliente B (404)', async () => {
    const daLoja = await nova({ clienteId: loja })
    const daClinica = await nova({ clienteId: clinica })
    const leitorDaClinica: Sujeito = {
      usuarioId: 'leitor',
      papeis: [{ papel: 'LEITOR', clienteId: clinica }],
    }
    expect(await obterConfiguracao(leitorDaClinica, daLoja)).toBeNull()
    const propria = await obterConfiguracao(leitorDaClinica, daClinica)
    expect(propria?.ideia.id).toBe(daClinica)
    // as opções também ficam no escopo do leitor
    expect(propria?.clientes.map((x) => x.nome)).toEqual(['Clínica Exemplo'])
    expect(propria?.projetos.map((x) => x.nome)).toEqual(['Agenda Exemplo'])
  })

  test('evolução de um cliente lista só os projetos desse cliente', async () => {
    const id = await nova({ origem: 'evolucao', clienteId: clinica })
    const c = await obterConfiguracao(admin, id)
    expect(c?.projetos.map((x) => x.nome)).toEqual(['Agenda Exemplo'])
    // fora da evolução, todos os que o leitor lê
    const solta = await obterConfiguracao(admin, await nova({ clienteId: clinica }))
    expect(solta?.projetos.map((x) => x.nome)).toEqual(['Agenda Exemplo', 'Vitrine Exemplo'])
  })

  test('ideia inexistente devolve null', async () => {
    expect(await obterConfiguracao(admin, 'nao-existe')).toBeNull()
  })
})
