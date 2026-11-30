import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { listarIdeias } from '@/modules/estudio/queries'
import { arquivarIdeia, criarIdeia } from '@/modules/estudio/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

let admin: Sujeito
const leitor: Sujeito = { usuarioId: 'leitor', papeis: [{ papel: 'LEITOR', clienteId: null }] }
let clinica: string
let portal: string
let outroCliente: string
let projetoDaClinica: string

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
  outroCliente = (
    await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
  ).id
  projetoDaClinica = (
    await db.projeto.create({
      data: {
        nome: 'Agenda Exemplo',
        nomeNormalizado: 'agenda exemplo',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  portal = (
    await db.projeto.create({ data: { nome: 'Portal Exemplo', nomeNormalizado: 'portal exemplo' } })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

describe('criarIdeia', () => {
  test('sem projeto cria rascunho com a primeira mensagem', async () => {
    const { ideiaId } = await criarIdeia(
      admin,
      { origem: 'ideia', texto: 'Agenda online para a clínica\nCom confirmação por mensagem.' },
      AGORA,
    )
    const ideia = await db.ideia.findUniqueOrThrow({
      where: { id: ideiaId },
      include: { mensagens: true },
    })
    expect(ideia).toMatchObject({
      titulo: 'Agenda online para a clínica',
      origem: 'ideia',
      estado: 'rascunho',
      parceiro: 'claude:opus',
      clienteId: null,
      projetoId: null,
      criadaPorId: admin.usuarioId,
      escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
      ferramentas: { conhecimento: 'auto', demandas_parecidas: 'auto' },
    })
    expect(ideia.mensagens).toHaveLength(1)
    expect(ideia.mensagens[0]).toMatchObject({
      autor: 'dono',
      texto: 'Agenda online para a clínica\nCom confirmação por mensagem.',
      usuarioId: admin.usuarioId,
    })
  })

  test('título longo é cortado em 120', async () => {
    const { ideiaId } = await criarIdeia(admin, { origem: 'ideia', texto: 'a'.repeat(300) }, AGORA)
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
    expect(ideia.titulo.length).toBeLessThanOrEqual(120)
  })

  test('com projeto e cliente marca os dois no escopo', async () => {
    const { ideiaId } = await criarIdeia(
      admin,
      { origem: 'evolucao', texto: 'Lembrete', clienteId: clinica, projetoId: projetoDaClinica },
      AGORA,
    )
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
    expect(ideia.escopo).toEqual({
      conversa: true,
      clientes: [clinica],
      projetos: [projetoDaClinica],
      padroes: false,
    })
  })

  test('texto vazio e sem áudio é recusado com "Conte a ideia ou grave um áudio."', async () => {
    await expect(criarIdeia(admin, { origem: 'ideia', texto: '   ' }, AGORA)).rejects.toThrow(
      new ErroDeDominio('Conte a ideia ou grave um áudio.'),
    )
    expect(await db.ideia.count()).toBe(0)
  })

  test('origem desconhecida é recusada', async () => {
    await expect(
      criarIdeia(admin, { origem: 'outra' as never, texto: 'x' }, AGORA),
    ).rejects.toBeInstanceOf(ErroDeDominio)
  })

  test('projeto de outro cliente que o informado é recusado', async () => {
    await expect(
      criarIdeia(
        admin,
        { origem: 'evolucao', texto: 'x', clienteId: outroCliente, projetoId: projetoDaClinica },
        AGORA,
      ),
    ).rejects.toThrow('O projeto não é desse cliente.')
    expect(await db.ideia.count()).toBe(0)
  })

  test('projeto ou cliente inexistente é recusado', async () => {
    const inexistente = '00000000-0000-4000-8000-000000000000'
    await expect(
      criarIdeia(admin, { origem: 'evolucao', texto: 'x', projetoId: inexistente }, AGORA),
    ).rejects.toThrow('Projeto não encontrado.')
    await expect(
      criarIdeia(admin, { origem: 'ideia', texto: 'x', clienteId: inexistente }, AGORA),
    ).rejects.toThrow('Cliente não encontrado.')
  })

  test('sujeito sem configuracoes.gerenciar recebe ErroDeAutorizacao', async () => {
    await expect(criarIdeia(leitor, { origem: 'ideia', texto: 'x' }, AGORA)).rejects.toBeInstanceOf(
      ErroDeAutorizacao,
    )
  })
})

describe('arquivarIdeia', () => {
  test('arquiva; ideia inexistente é recusada; leitor não pode', async () => {
    const { ideiaId } = await criarIdeia(admin, { origem: 'ideia', texto: 'x' }, AGORA)
    await expect(arquivarIdeia(leitor, ideiaId)).rejects.toBeInstanceOf(ErroDeAutorizacao)
    await arquivarIdeia(admin, ideiaId)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe('arquivada')
    await expect(arquivarIdeia(admin, '00000000-0000-4000-8000-000000000000')).rejects.toThrow(
      'Ideia não encontrada.',
    )
  })
})

describe('listarIdeias', () => {
  test('traz a mais recente primeiro e não traz arquivada', async () => {
    const a = await criarIdeia(admin, { origem: 'ideia', texto: 'Primeira' }, AGORA)
    const b = await criarIdeia(
      admin,
      { origem: 'evolucao', texto: 'Segunda', projetoId: portal },
      depois(1),
    )
    const c = await criarIdeia(admin, { origem: 'ideia', texto: 'Terceira' }, depois(2))
    await arquivarIdeia(admin, c.ideiaId)
    await db.ideia.update({ where: { id: a.ideiaId }, data: { atualizadaEm: depois(5) } })
    await db.ideia.update({ where: { id: b.ideiaId }, data: { atualizadaEm: depois(3) } })

    const lista = await listarIdeias(leitor, depois(10))
    expect(lista.map((i) => i.titulo)).toEqual(['Primeira', 'Segunda'])
    expect(lista[1]).toMatchObject({
      origem: 'evolucao',
      projeto: 'Portal Exemplo',
      parceiro: 'claude:opus',
    })
    expect(lista[0]!.projeto).toBeNull()
    expect(lista[0]!.resumo).toEqual({
      selo: { texto: 'Rascunho', tom: 'neutro' },
      linha: 'Só conversa, nada decidido',
    })
  })

  test('mostra "2 pendências" quando há 2 pendências abertas', async () => {
    const { ideiaId } = await criarIdeia(admin, { origem: 'ideia', texto: 'Agenda' }, AGORA)
    await db.registroDaIdeia.createMany({
      data: [
        { ideiaId, tipo: 'pendencia', texto: 'Quantas salas?', estado: 'aberta', origem: {} },
        { ideiaId, tipo: 'pendencia', texto: 'Quem confirma?', estado: 'aberta', origem: {} },
        { ideiaId, tipo: 'pendencia', texto: 'Horário?', estado: 'resolvida', origem: {} },
        { ideiaId, tipo: 'decisao', texto: 'Por sala', estado: 'aprovada', origem: {} },
        { ideiaId, tipo: 'decisao', texto: 'Sem app', estado: 'proposta', origem: {} },
      ],
    })
    const [ideia] = await listarIdeias(admin, depois(1))
    expect(ideia!.resumo).toEqual({
      selo: { texto: '2 pendências', tom: 'atencao' },
      linha: '1 decisão aprovada',
    })
  })

  test('turno em curso e pergunta aberta aparecem no selo', async () => {
    const a = await criarIdeia(admin, { origem: 'ideia', texto: 'A' }, AGORA)
    const b = await criarIdeia(admin, { origem: 'ideia', texto: 'B' }, AGORA)
    await db.ideia.updateMany({ data: { estado: 'explorando' } })
    await db.turnoDePlanejamento.create({
      data: { ideiaId: a.ideiaId, finalidade: 'conversar', reservaExpiraEm: depois(30) },
    })
    await db.mensagemDaIdeia.create({
      data: {
        ideiaId: b.ideiaId,
        autor: 'parceiro',
        texto: 'Uma dúvida',
        pergunta: { texto: 'Quantas salas?', opcoes: [], bloqueia: false },
      },
    })
    const lista = await listarIdeias(admin, depois(1))
    const selo = (id: string) => lista.find((i) => i.id === id)!.resumo.selo.texto
    expect(selo(a.ideiaId)).toBe('Parceiro respondendo')
    expect(selo(b.ideiaId)).toBe('Espera você')
  })

  test('sujeito sem desenvolvimento.ler recebe ErroDeAutorizacao', async () => {
    const testador: Sujeito = {
      usuarioId: 't',
      papeis: [{ papel: 'TESTADOR', clienteId: null }],
    }
    await expect(listarIdeias(testador, AGORA)).rejects.toBeInstanceOf(ErroDeAutorizacao)
  })

  test('LEITOR restrito vê a ideia do seu cliente, não a de outro nem a sem cliente', async () => {
    const doCliente = await criarIdeia(
      admin,
      { origem: 'evolucao', texto: 'Da clínica', projetoId: projetoDaClinica },
      AGORA,
    )
    await criarIdeia(admin, { origem: 'ideia', texto: 'Da loja', clienteId: outroCliente }, AGORA)
    await criarIdeia(admin, { origem: 'ideia', texto: 'Solta' }, AGORA)
    await criarIdeia(admin, { origem: 'ideia', texto: 'Do cliente', clienteId: clinica }, AGORA)
    const restrito: Sujeito = {
      usuarioId: 'r',
      papeis: [{ papel: 'LEITOR', clienteId: clinica }],
    }
    const titulos = (await listarIdeias(restrito, depois(1))).map((i) => i.titulo).sort()
    expect(titulos).toEqual(['Da clínica', 'Do cliente'])
    expect(doCliente.ideiaId).toBeTruthy()
    // leitor global vê todas
    expect(await listarIdeias(leitor, depois(1))).toHaveLength(4)
  })
})
