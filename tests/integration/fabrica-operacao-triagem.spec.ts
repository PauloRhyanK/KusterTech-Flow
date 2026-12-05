import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { confirmarCartao } from '@/modules/decidir/confirmacao'
import { obterPilha } from '@/modules/decidir/queries'
import { abrirItem, ajustarCartao, responderRapido } from '@/modules/decidir/service'
import { RESPOSTA_PADRAO_DA_RECUSA } from '@/modules/demandas/service'
import { criarFonteFixtures } from '@/modules/github/fonte-fixtures'
import { abrirDemanda } from '@/modules/demandas/service'
import type { Origem } from '@/modules/demandas/model'
import { pegarTurno, receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { criarWorker } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date()
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

let admin: Sujeito
let w1: string
const projetos: Record<'v2' | 'legado', { projetoId: string; repositorioId: string }> = {} as never

async function criarProjeto(motor: 'v2' | 'legado', githubId: number) {
  const projetoId = (
    await db.projeto.create({
      data: { nome: `P ${motor}`, nomeNormalizado: `p ${motor}`, motorPadrao: motor },
    })
  ).id
  const repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(githubId),
        instalacaoId: BigInt(1),
        nomeCompleto: `exemplo/${motor}`,
        urlHtml: `https://github.com/exemplo/${motor}`,
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  return { projetoId, repositorioId }
}

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-triagem@local.test',
    nome: 'Admin',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetos.v2 = await criarProjeto('v2', 9601)
  projetos.legado = await criarProjeto('legado', 9602)
  w1 = (await criarWorker(admin, 'oficina-1')).id
})

afterAll(async () => {
  await db.$disconnect()
})

async function abrir(
  origem: Origem,
  motor: 'v2' | 'legado' = 'v2',
  descricao = 'A tela não abre.',
) {
  const { id } = await db.$transaction((tx) =>
    abrirDemanda(
      tx,
      {
        ...projetos[motor],
        titulo: `Pedido ${origem}`,
        descricao,
        tipo: null,
        nivel: 'vai_sozinho',
        temTela: false,
        origem,
      },
      AGORA,
    ),
  )
  return id
}

const demanda = (id: string) => db.demanda.findUniqueOrThrow({ where: { id } })

describe('triagem na entrada (F4, 4.13)', () => {
  test('pedido de usuário no motor v2 nasce em triagem', async () => {
    const d = await demanda(await abrir('usuario'))
    expect(d).toMatchObject({ motor: 'v2', espera: 'triagem', esperaDesde: AGORA })
  })

  test('GlitchTip, Flow e sessão nascem sem espera', async () => {
    for (const origem of ['glitchtip', 'flow', 'sessao'] as const) {
      expect((await demanda(await abrir(origem))).espera).toBeNull()
    }
  })

  test('pedido de usuário em projeto do motor legado segue o caminho de hoje', async () => {
    const d = await demanda(await abrir('usuario', 'legado'))
    expect(d).toMatchObject({ motor: 'legado', espera: null })
  })

  test('o planejamento não pega a demanda em triagem', async () => {
    await abrir('usuario')
    const t = await pegarTurno(w1, AGORA)
    expect(t?.finalidade).not.toBe('planejar')
    const doDono = await abrir('flow')
    const t2 = await pegarTurno(w1, AGORA)
    expect(t2).toMatchObject({ finalidade: 'planejar' })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t2!.execucaoId } })
    expect(turno.demandaId).toBe(doDono)
  })
})

let envios = 0
const responder = (turnoId: string, resultado: object, agora = AGORA) =>
  receberResultadoDoTurno(
    w1,
    { idExterno: `t-${++envios}`, turnoId, geracao: 1, resultado: resultado as never },
    agora,
  )
const analise = (saida: object) => ({ tipo: 'turno', modelo: 'sonnet', saida })

describe('turno analisar_pedido (F4)', () => {
  test('é oferecido para o pedido de usuário em triagem, no Sonnet, com o pacote da análise', async () => {
    const id = await abrir('usuario')
    const t = await pegarTurno(w1, AGORA)
    expect(t).toMatchObject({
      finalidade: 'analisar_pedido',
      papel: 'analista',
      repo: 'exemplo/v2',
      modelo: 'sonnet',
      analise: {
        titulo: 'Pedido usuario',
        descricao: 'A tela não abre.',
        relato: null,
        projeto: 'P v2',
        regrasConhecidas: [],
      },
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno).toMatchObject({ demandaId: id, finalidade: 'analisar_pedido' })
    // um turno por vez
    expect(await pegarTurno(w1, AGORA)).toBeNull()
  })

  test('bug claro: a análise fica na demanda e o planejamento começa', async () => {
    const id = await abrir('usuario')
    const t = await pegarTurno(w1, AGORA)
    expect(
      await responder(
        t!.execucaoId,
        analise({ classe: 'bug_claro', analise: 'Erro 500 em Pedidos.', recomendacao: 'aceitar' }),
      ),
    ).toBe('aplicado')
    const d = await demanda(id)
    expect(d.espera).toBeNull()
    expect(d.analiseDoPedido).toMatchObject({
      classe: 'bug_claro',
      analise: 'Erro 500 em Pedidos.',
    })
    const ev = await db.eventoDaDemanda.findMany({
      where: { demandaId: id, tipo: 'triagem_bug_claro' },
    })
    expect(ev).toHaveLength(1)
    expect(await pegarTurno(w1, AGORA)).toMatchObject({ finalidade: 'planejar' })
  })

  test('pedido: a demanda continua na triagem, com a análise, e não planeja', async () => {
    const id = await abrir('usuario')
    const t = await pegarTurno(w1, AGORA)
    expect(
      await responder(
        t!.execucaoId,
        analise({
          classe: 'pedido',
          analise: 'Pede uma função nova.',
          recomendacao: 'recusar',
          respostaAoUsuario: 'Isso já existe em Relatórios.',
        }),
      ),
    ).toBe('aplicado')
    const d = await demanda(id)
    expect(d.espera).toBe('triagem')
    expect(d.analiseDoPedido).toMatchObject({
      classe: 'pedido',
      recomendacao: 'recusar',
      respostaAoUsuario: 'Isso já existe em Relatórios.',
    })
    expect(await pegarTurno(w1, depois(5))).toBeNull()
  })

  test('saída fora do formato é falha; na terceira a demanda vai ao Decidir sem a análise', async () => {
    const id = await abrir('usuario')
    let agora = AGORA
    for (let i = 0; i < 3; i++) {
      const t = await pegarTurno(w1, agora)
      expect(t).toMatchObject({ finalidade: 'analisar_pedido' })
      const r =
        i === 0
          ? analise({ classe: 'pedido', analise: 'x', recomendacao: 'ajustar' })
          : { tipo: 'falha_tecnica', motivo: 'caiu' }
      expect(await responder(t!.execucaoId, r, agora)).toBe('aplicado')
      agora = new Date(agora.getTime() + 24 * 60 * 60_000)
    }
    const d = await demanda(id)
    expect(d.espera).toBe('triagem')
    expect(d.analiseDoPedido).toMatchObject({ falhou: true })
    expect(await pegarTurno(w1, agora)).toBeNull()
  })
})

/** Um pedido de usuário analisado como `pedido`, com a recomendação dada; com `relato`, ligado a um relato. */
async function pedidoAnalisado(saida: object, comRelato = true) {
  const id = await abrir('usuario', 'v2', 'Quero baixar a lista de pessoas.')
  let relatoId: string | null = null
  if (comRelato) {
    const sistema = await db.sistemaConectado.create({
      data: { nome: 'Sistema', url: 'https://s.exemplo.com/v1', ...projetos.v2 },
    })
    relatoId = (
      await db.relato.create({
        data: {
          sistemaId: sistema.id,
          idExterno: randomUUID(),
          resultado: 'SEGUE',
          canal: 'SISTEMA',
          em: AGORA,
          autorIdExterno: 'u-1',
          autorNome: 'Ana',
          autorPapel: 'Assessora',
          texto: 'Quero baixar a lista de pessoas.',
          demandaId: id,
        },
      })
    ).id
  }
  const t = await pegarTurno(w1, AGORA)
  // só os anexos: o texto cru do relato pode trazer nomes; o limpo já está na descrição (revisão da F4)
  expect(t?.analise?.relato).toEqual(comRelato ? { anexos: [] } : null)
  expect(JSON.stringify(t?.analise)).not.toContain('Ana')
  expect(await responder(t!.execucaoId, analise({ classe: 'pedido', ...saida }))).toBe('aplicado')
  const item = (await obterPilha(admin, AGORA)).itens.find(
    (i) => i.ref.tipo === 'demanda' && i.ref.demandaId === id,
  )!
  return { id, relatoId, item }
}

async function confirmar(chave: string, campos: unknown) {
  const { conversaId } = await abrirItem(admin, chave, AGORA, { fonte: () => criarFonteFixtures() })
  const { cartaoId } = await ajustarCartao(admin, { conversaId, campos }, AGORA)
  return confirmarCartao(admin, cartaoId, AGORA, { fonte: criarFonteFixtures() })
}

describe('o pedido de usuário no Decidir (F4)', () => {
  test('o item traz a pergunta, a análise e os botões com a recomendada primeiro', async () => {
    const { item } = await pedidoAnalisado({
      analise: 'Pede exportar a lista.',
      recomendacao: 'recusar',
      respostaAoUsuario: 'Já existe em Relatórios.',
    })
    expect(item).toMatchObject({
      tipo: 'triagem',
      pergunta: 'Um usuário pediu isto. Seguimos?',
      pedido: 'Quero baixar a lista de pessoas.',
      analiseDoPedido: {
        analise: 'Pede exportar a lista.',
        recomendacao: 'Recomendo recusar o pedido.',
      },
    })
    expect(item.analiseDoPedido!.acoes.map((a) => a.rotulo)).toEqual([
      'Recusar',
      'Aceitar',
      'Ajustar e aceitar',
    ])
  })

  test('aceitar: a espera sai e o planejamento começa', async () => {
    const { id, item } = await pedidoAnalisado({ analise: 'Claro.', recomendacao: 'aceitar' })
    expect(await confirmar(item.chave, { acao: 'aceitar_pedido' })).toMatchObject({
      resultado: 'confirmado',
    })
    expect((await demanda(id)).espera).toBeNull()
    expect(
      await db.eventoDaDemanda.count({ where: { demandaId: id, tipo: 'triagem_aceita' } }),
    ).toBe(1)
    expect(await pegarTurno(w1, AGORA)).toMatchObject({ finalidade: 'planejar' })
  })

  test('ajustar: o texto vira a descrição; vazio é recusado com a mensagem clara', async () => {
    const { id, item } = await pedidoAnalisado({
      analise: 'Vago.',
      recomendacao: 'ajustar',
      textoAjustado: 'Exportar a lista de pessoas em CSV.',
    })
    const { conversaId } = await abrirItem(admin, item.chave, AGORA, {
      fonte: () => criarFonteFixtures(),
    })
    expect(
      await responderRapido(
        admin,
        { conversaId, id: randomUUID(), chave: 'ajustar_pedido' },
        AGORA,
      ),
    ).toMatchObject({ faltam: ['texto'] })
    await expect(
      ajustarCartao(admin, { conversaId, campos: { acao: 'ajustar_pedido', texto: '   ' } }, AGORA),
    ).rejects.toThrow('Escreva o texto ajustado do pedido.')
    expect(
      await confirmar(item.chave, { acao: 'ajustar_pedido', texto: '  Exportar em CSV.  ' }),
    ).toMatchObject({ resultado: 'confirmado' })
    expect(await demanda(id)).toMatchObject({ espera: null, descricao: 'Exportar em CSV.' })
  })

  test('recusar: encerra a demanda e manda a resposta (editada pelo dono) ao relato', async () => {
    const { id, relatoId, item } = await pedidoAnalisado({
      analise: 'Já existe.',
      recomendacao: 'recusar',
      respostaAoUsuario: 'Já existe em Relatórios.',
    })
    expect(
      await confirmar(item.chave, {
        acao: 'recusar_pedido',
        resposta: 'Já existe: Relatórios > Exportar.',
      }),
    ).toMatchObject({ resultado: 'confirmado' })
    expect(await demanda(id)).toMatchObject({ encerrada: 'descartada', espera: null })
    expect(await db.envioDeAndamento.findMany({ where: { relatoId: relatoId! } })).toEqual([
      expect.objectContaining({
        estado: 'recusado',
        mensagem: 'Já existe: Relatórios > Exportar.',
        origem: 'paulo',
        situacao: 'PENDENTE',
      }),
    ])
    expect(await pegarTurno(w1, AGORA)).toBeNull()
  })

  test('recusar sem resposta escrita usa a resposta padrão', async () => {
    const { relatoId, item } = await pedidoAnalisado({ analise: 'a', recomendacao: 'aceitar' })
    await confirmar(item.chave, { acao: 'recusar_pedido', resposta: '' })
    expect(
      (await db.envioDeAndamento.findFirstOrThrow({ where: { relatoId: relatoId! } })).mensagem,
    ).toBe(RESPOSTA_PADRAO_DA_RECUSA)
  })

  test('recusar uma demanda sem relato ligado só encerra, sem envio e sem quebrar', async () => {
    const { id, item } = await pedidoAnalisado(
      { analise: 'a', recomendacao: 'recusar', respostaAoUsuario: 'Não.' },
      false,
    )
    expect(await confirmar(item.chave, { acao: 'recusar_pedido', resposta: 'Não.' })).toMatchObject(
      { resultado: 'confirmado' },
    )
    expect((await demanda(id)).encerrada).toBe('descartada')
    expect(await db.envioDeAndamento.count()).toBe(0)
  })

  test('a análise que falhou: o item aparece sem recomendação, com o aviso', async () => {
    const id = await abrir('usuario')
    await db.demanda.update({ where: { id }, data: { analiseDoPedido: { falhou: true } } })
    const item = (await obterPilha(admin, AGORA)).itens.find(
      (i) => i.ref.tipo === 'demanda' && i.ref.demandaId === id,
    )
    expect(item?.analiseDoPedido).toMatchObject({ falhou: true, recomendacao: null })
    expect(item?.analiseDoPedido?.aviso).toMatch(/A análise falhou/)
  })
})
