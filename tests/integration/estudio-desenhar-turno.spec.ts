import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { DURACAO_DA_RESERVA_MS } from '@/modules/fabrica-operacao/reserva'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import {
  AGORA,
  cenario as criarCenario,
  enviar,
  HTML_BASE,
  min,
  pedir as pedirDo,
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
  delete process.env.DOOP_URL_PUBLICA
  a = await prepararAmbiente('admin-desenhar@local.test')
})

afterEach(() => {
  delete process.env.DOOP_URL_PUBLICA
  delete process.env.DOOP_URL_INTERNA
  delete process.env.DOOP_CHAVE
})

afterAll(async () => {
  await db.$disconnect()
})

const cenario = async () => {
  const c = await criarCenario(a)
  return { ...c, pedidoId: c.pedidoId! }
}
const pedir = (agora: Date = AGORA) => pedirDo(a, agora)
const falhar = (t: TarefaParaWorker, agora: Date) =>
  enviar(a, t, { tipo: 'falha_tecnica', motivo: 'caiu' }, agora)

describe('a vez do turno desenhar (E8a)', () => {
  test('pedido aberto gera turno desenhar antes do conversar da mesma ideia', async () => {
    const { telaId } = await cenario()
    const t = await pedir()
    expect(t).toMatchObject({
      finalidade: 'desenhar',
      papel: 'designer',
      tipoDaEtapa: 'desenho',
      etapaChave: 'estudio',
      modelo: 'opus',
    })
    expect(t?.conversa).toBeUndefined()
    const d = t!.desenho!
    expect(d.html).toBe(HTML_BASE)
    expect(d.pacote).toEqual({
      ideia: { titulo: 'Portal Exemplo' },
      tela: { id: telaId, nome: 'Seus dados', trilha: 'Paciente', largura: 390, altura: 844 },
      base: { numero: 1 },
      elemento: { doopId: 'confirmar', seletor: 'body>main>button', nome: 'Confirmar', texto: '' },
      pedido: 'Deixar o botão maior',
      decisoesAprovadas: ['Agenda só online'],
      outrasTelas: [{ id: expect.any(String), nome: 'Escolher horário' }],
      identidade: 'Clínica Exemplo',
    })
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.finalidade).toBe('desenhar')
  })

  test('um turno por ideia por vez', async () => {
    await cenario()
    expect((await pedir())?.finalidade).toBe('desenhar')
    // a fala do dono continua sem resposta, mas o desenho está em curso
    expect(await pedir(min(0.1))).toBeNull()
  })

  test('o conversar em curso segura o desenhar da mesma ideia', async () => {
    const { pedidoId } = await cenario()
    await db.pedidoNaTela.update({ where: { id: pedidoId }, data: { estado: 'atendido' } })
    expect((await pedir())?.finalidade).toBe('conversar')
    await db.pedidoNaTela.update({ where: { id: pedidoId }, data: { estado: 'aberto' } })
    expect(await pedir(min(0.1))).toBeNull()
  })

  test('o pacote não tem URL nem chave do Doop', async () => {
    process.env.DOOP_URL_PUBLICA = 'https://oficina-exemplo.tailnet-exemplo.ts.net:8443'
    process.env.DOOP_URL_INTERNA = 'http://doop-interno:4400'
    process.env.DOOP_CHAVE = 'dpk_chave_de_teste_ficticia'
    const { telaId } = await cenario()
    await db.telaDoCanvas.update({
      where: { id: telaId },
      data: { externoId: 'frame-exemplo-1', versaoExterna: 'etag-1' },
    })
    const t = await pedir()
    const json = JSON.stringify(t)
    for (const proibido of ['DOOP', 'dpk_', 'tailnet-exemplo', 'doop-interno', 'frame-exemplo-1']) {
      expect(json).not.toContain(proibido)
    }
  })

  test('pedido vira em_curso com turnoId', async () => {
    const { pedidoId } = await cenario()
    const t = await pedir()
    const p = await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId } })
    expect(p).toMatchObject({ estado: 'em_curso', turnoId: t!.execucaoId })
  })

  test('turno desenhar vencido devolve o pedido para aberto e ele volta à fila', async () => {
    const { pedidoId } = await cenario()
    const t1 = await pedir()
    const depois = new Date(AGORA.getTime() + DURACAO_DA_RESERVA_MS + 1000)
    const t2 = await pedir(depois)
    expect(t2?.finalidade).toBe('desenhar')
    expect(t2?.execucaoId).not.toBe(t1?.execucaoId)
    const velho = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t1!.execucaoId } })
    expect(velho.falhou).toBe(true)
    const p = await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId } })
    expect(p).toMatchObject({ estado: 'em_curso', turnoId: t2!.execucaoId })
  })

  test('falha do turno devolve o pedido; na 3ª o pedido falha e o dono é avisado', async () => {
    const { ideiaId, pedidoId } = await cenario()
    let agora = AGORA
    for (let i = 1; i <= 3; i++) {
      const t = await pedir(agora)
      expect(t?.finalidade).toBe('desenhar')
      expect(await falhar(t!, agora)).toBe('aplicado')
      const p = await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId } })
      expect(p.estado).toBe(i < 3 ? 'aberto' : 'falhou')
      // depois do recuo
      agora = new Date(agora.getTime() + 60 * 60_000)
    }
    const aviso = await db.mensagemDaIdeia.findFirst({
      where: { ideiaId, autor: 'sistema', texto: { contains: 'tela 2' } },
    })
    expect(aviso?.texto).toBe(
      'O parceiro não conseguiu desenhar a tela 2 depois de três tentativas. Peça de novo.',
    )
    // o conversar segue a vida: a fala do dono ainda espera resposta
    expect((await pedir(agora))?.finalidade).toBe('conversar')
  })

  test('base que deixou de ser a vigente falha o pedido antes do turno', async () => {
    const { ideiaId, telaId, pedidoId } = await cenario()
    await db.versaoDaTela.create({
      data: { telaId, numero: 2, html: '<main>v2</main>', autor: 'conversa', resumo: 'Outra' },
    })
    await db.versaoDaTela.updateMany({ where: { telaId, numero: 1 }, data: { estado: 'antiga' } })
    expect((await pedir())?.finalidade).toBe('conversar')
    const p = await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId } })
    expect(p.estado).toBe('falhou')
    const aviso = await db.mensagemDaIdeia.findFirst({ where: { ideiaId, autor: 'sistema' } })
    expect(aviso?.texto).toBe('A tela 2 mudou antes de o parceiro começar; peça de novo.')
  })

  test('dono edita no Doop durante o turno e o turno falha: o pedido volta sobre a versão do dono', async () => {
    const { telaId, pedidoId } = await cenario()
    const t = await pedir()
    await db.versaoDaTela.updateMany({ where: { telaId }, data: { estado: 'antiga' } })
    const doDono = await db.versaoDaTela.create({
      data: {
        telaId,
        numero: 2,
        html: '<main>do dono</main>',
        autor: 'dono_no_doop',
        resumo: 'Editada no Doop',
        versaoExterna: 'etag-2',
      },
    })
    expect(await falhar(t!, AGORA)).toBe('aplicado')
    expect((await db.pedidoNaTela.findUniqueOrThrow({ where: { id: pedidoId } })).estado).toBe(
      'falhou',
    )
    const novo = await db.pedidoNaTela.findFirstOrThrow({ where: { telaId, estado: 'aberto' } })
    expect(novo).toMatchObject({ versaoBaseId: doDono.id, texto: 'Deixar o botão maior' })
    // e o próximo turno (depois do recuo) desenha sobre a versão do dono
    const t2 = await pedir(min(60))
    expect(t2?.finalidade).toBe('desenhar')
    expect(t2?.desenho?.html).toBe('<main>do dono</main>')
  })
})
