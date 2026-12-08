import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'

const enviar = vi.fn()
vi.mock('@/modules/avisos/telegram', () => ({ enviarTelegram: (...a: unknown[]) => enviar(...a) }))
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import { obterCotas } from '@/modules/fabrica-operacao/queries-das-cotas'
import {
  alternarConta,
  criarWorker,
  pegarTarefa,
  receberResultado,
  registrarContas,
  registrarPlanoAprovado,
  sinalizar,
  type EtapaDoPlano,
} from '@/modules/fabrica-operacao/service'
import { criarDemanda } from '@/modules/demandas/service'
import { forcarModeloMaisForte } from '@/modules/fabrica-operacao/modelo-forte-service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

// a escolha do modelo só vale com a Fábrica 2.0 ligada (o catálogo lê isto na primeira consulta)
process.env.FLOW_MODULOS_EXTRAS = 'fabrica-operacao'

const AGORA = new Date('2026-12-01T15:00:00.000Z')
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

let admin: Sujeito
let demandaId: string
let repositorioId: string
let w1: string
let w2: string
let token1: string
let token2: string

beforeEach(async () => {
  await limparBanco()
  enviar.mockReset()
  enviar.mockResolvedValue('enviado')
  const usuario = await criarUsuario({
    email: 'admin-contas@local.test',
    nome: 'Admin Contas',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9101),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/flow',
        urlHtml: 'https://github.com/exemplo/flow',
        privado: false,
        projetoId: projeto.id,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  demandaId = (
    await db.demanda.create({
      data: {
        projetoId: projeto.id,
        repositorioId,
        titulo: 'Contas',
        nivel: 'VAI_SOZINHO',
        temTela: false,
        origem: 'FLOW',
        etapas: MODELO_PADRAO as never,
        etapaAtual: 'recebida',
      } as never,
    })
  ).id
  const criado1 = await criarWorker(admin, 'oficina-1')
  w1 = criado1.id
  token1 = criado1.token
  const criado2 = await criarWorker(admin, 'oficina-2')
  w2 = criado2.id
  token2 = criado2.token
})

afterAll(async () => {
  await db.$disconnect()
})

const etapa = (chave: string): EtapaDoPlano => ({
  chave,
  tipo: 'implementacao',
  papel: 'backend',
  instrucoes: `Faça ${chave}.`,
  verificacao: 'pnpm test',
  repositorioId,
  arquivos: [`src/${chave}/**`],
  dependeDe: [],
  prioridade: 0,
})

const plano = (etapas: EtapaDoPlano[]) =>
  registrarPlanoAprovado(admin, {
    demandaId,
    conteudo: { objetivo: 'x', triagem: { risco: 'baixo' } },
    etapas,
  })

/** A conta da execução avisa que a cota acabou até `ate`. */
async function semCota(workerId: string, execucaoId: string, geracao: number, ate: Date) {
  await receberResultado(
    workerId,
    {
      idExterno: `lim-${execucaoId}`,
      execucaoId,
      geracao,
      resultado: { tipo: 'limite_de_uso', retornoEm: ate.toISOString() },
    },
    AGORA,
  )
}

const execucao = (id: string) => db.execucaoOperacional.findUniqueOrThrow({ where: { id } })

describe('contas de execução (P3b)', () => {
  test('a migration semeia as quatro contas; só as Claude nascem ligadas', async () => {
    const contas = await db.contaDeExecucao.findMany({ orderBy: { ordem: 'asc' } })
    expect(contas.map((c) => [c.chave, c.executor, c.ligada])).toEqual([
      ['fabrica', 'claude', true],
      ['fabrica-reserva', 'claude', true],
      ['fabrica-codex', 'codex', false],
      ['fabrica-agy', 'agy', false],
    ])
  })

  test('worker sem o cabeçalho X-Fabrica-Contas → só a principal (worker antigo segue igual)', async () => {
    await plano([etapa('a')])
    const r = await pedirTarefa(`Bearer ${token1}`, AGORA)
    const t = (r.corpo as { tarefa: { execucaoId: string; conta: string } }).tarefa
    expect(t.conta).toBe('fabrica')
    expect(await execucao(t.execucaoId)).toMatchObject({
      conta: 'fabrica',
      contaPrevista: 'fabrica',
    })
  })

  describe('login vencido (I1: um aviso por conta e dia; resolve depois de 2 h limpa)', () => {
    const pedirDe = (token: string, agora: Date, vencido: string | null) =>
      pedirTarefa(`Bearer ${token}`, agora, null, null, 'fabrica', null, vencido)
    const pedir = (agora: Date, vencido: string | null) => pedirDe(token1, agora, vencido)
    const avisos = () =>
      db.eventoOperacional.findMany({ where: { tipo: 'aviso_do_plantao' }, orderBy: { em: 'asc' } })
    const resolvidos = () => db.eventoOperacional.findMany({ where: { tipo: 'aviso_resolvido' } })
    const coluna = async (id: string) =>
      (await db.workerDaFabrica.findUniqueOrThrow({ where: { id } })).loginVencido

    test('grava a coluna e avisa uma vez, com a chave da conta e do dia e o rótulo no título', async () => {
      await pedir(AGORA, 'fabrica-reserva, MAIÚSCULA')
      expect(await coluna(w1)).toEqual(['fabrica-reserva'])
      const [aviso] = await avisos()
      expect(aviso!.entidadeId).toBe('login-vencido:fabrica-reserva:2026-12-01')
      const { rotulo } = await db.contaDeExecucao.findUniqueOrThrow({
        where: { chave: 'fabrica-reserva' },
      })
      expect(aviso!.dados).toMatchObject({
        titulo: `Login vencido na conta ${rotulo}`,
        href: '/fabrica/cotas',
      })
      expect(enviar).toHaveBeenCalledTimes(1)

      await pedir(depois(2), 'fabrica-reserva')
      // o cabeçalho sumiu: a coluna limpa, mas o aviso não é resolvido só por isso
      await pedir(depois(5), null)
      expect(await coluna(w1)).toEqual([])
      expect(await avisos()).toHaveLength(1)
      expect(await resolvidos()).toEqual([])
      expect(enviar).toHaveBeenCalledTimes(1)
    })

    test('cabeçalho piscando a cada 30 min por 6 h: um aviso só e nada resolvido', async () => {
      for (let m = 0; m <= 360; m += 30) {
        await pedir(depois(m), 'fabrica-reserva')
        await pedir(depois(m + 15), null)
      }
      expect(await avisos()).toHaveLength(1)
      expect(await resolvidos()).toEqual([])
      expect(enviar).toHaveBeenCalledTimes(1)
    })

    test('dois workers com a mesma conta vencida: um aviso só', async () => {
      await pedirDe(token1, AGORA, 'fabrica-reserva')
      await pedirDe(token2, depois(1), 'fabrica-reserva')
      expect(await coluna(w1)).toEqual(['fabrica-reserva'])
      expect(await coluna(w2)).toEqual(['fabrica-reserva'])
      expect(await avisos()).toHaveLength(1)
      expect(enviar).toHaveBeenCalledTimes(1)
    })

    test('2 h sem nenhum worker com a conta vencida: o aviso é resolvido (e não antes)', async () => {
      await pedir(AGORA, 'fabrica-reserva')
      await pedir(depois(10), null)
      await pedir(depois(60), null)
      expect(await resolvidos()).toEqual([])
      await pedir(depois(121), null)
      expect((await resolvidos()).map((e) => e.entidadeId)).toEqual([
        'login-vencido:fabrica-reserva:2026-12-01',
      ])
      await pedir(depois(130), null)
      expect(await resolvidos()).toHaveLength(1)
      // venceu de novo no mesmo dia: a chave do dia já foi avisada, nada de mensagem nova
      await pedir(depois(140), 'fabrica-reserva')
      expect(await avisos()).toHaveLength(1)
      expect(enviar).toHaveBeenCalledTimes(1)
    })

    test('outro worker (não revogado) ainda com a conta na coluna segura a resolução', async () => {
      await pedirDe(token2, AGORA, 'fabrica-reserva')
      await pedirDe(token1, depois(1), null)
      await pedirDe(token1, depois(180), null)
      expect(await resolvidos()).toEqual([])
      await db.workerDaFabrica.update({ where: { id: w2 }, data: { revogadoEm: depois(181) } })
      await pedirDe(token1, depois(182), null)
      expect(await resolvidos()).toHaveLength(1)
    })

    test('no dia seguinte, ainda vencida: um aviso novo', async () => {
      await pedir(AGORA, 'fabrica-reserva')
      await pedir(depois(24 * 60), 'fabrica-reserva')
      expect((await avisos()).map((e) => e.entidadeId)).toEqual([
        'login-vencido:fabrica-reserva:2026-12-01',
        'login-vencido:fabrica-reserva:2026-12-02',
      ])
      expect(enviar).toHaveBeenCalledTimes(2)
    })
  })

  test('login vencido: falha ao avisar não grava a coluna; o pedido seguinte avisa e grava', async () => {
    const pedir = (agora: Date, vencido: string) =>
      pedirTarefa(`Bearer ${token1}`, agora, null, null, 'fabrica', null, vencido)
    const coluna = async () =>
      (await db.workerDaFabrica.findUniqueOrThrow({ where: { id: w1 } })).loginVencido
    enviar.mockRejectedValueOnce(new Error('telegram fora'))
    expect((await pedir(AGORA, 'fabrica-reserva')).status).toBe(500)
    expect(await coluna()).toEqual([])
    await pedir(AGORA, 'fabrica-reserva')
    expect(await coluna()).toEqual(['fabrica-reserva'])
    expect(await db.eventoOperacional.count({ where: { tipo: 'aviso_do_plantao' } })).toBe(1)
  })

  test('login vencido: conta desconhecida e a 11ª são ignoradas', async () => {
    const extras = Array.from({ length: 10 }, (_, i) => `conta-extra-${String(i).padStart(2, '0')}`)
    await db.contaDeExecucao.createMany({
      data: extras.map((chave, i) => ({
        chave,
        executor: 'claude',
        rotulo: chave,
        ordem: 100 + i,
        ligada: false,
        modeloPadrao: 'sonnet',
        modelos: ['sonnet'],
      })),
    })
    const cabecalho = ['desconhecida', ...extras, 'fabrica-reserva'].join(',')
    await pedirTarefa(`Bearer ${token1}`, AGORA, null, null, 'fabrica', null, cabecalho)
    const salvas = (await db.workerDaFabrica.findUniqueOrThrow({ where: { id: w1 } })).loginVencido
    expect(salvas).toHaveLength(10)
    expect(salvas).not.toContain('desconhecida')
    expect(await db.eventoOperacional.count({ where: { tipo: 'aviso_do_plantao' } })).toBe(10)
  })

  test('pedirTarefa não entrega tarefa de conta não declarada', async () => {
    await db.contaDeExecucao.update({ where: { chave: 'fabrica-codex' }, data: { ligada: true } })
    await registrarContas(w2, 'fabrica', AGORA)
    await plano([etapa('a')])
    const r = await pedirTarefa(`Bearer ${token1}`, AGORA, null, null, 'fabrica-codex')
    // a principal tem cota e é de outro worker: o Codex não entra no lugar dela
    expect((r.corpo as { tarefa: unknown }).tarefa).toBeNull()
    expect(await pegarTarefa(w2, AGORA)).toMatchObject({ conta: 'fabrica' })
  })

  test('principal sem cota, reserva ligada e declarada → execução na reserva com contaPrevista fabrica', async () => {
    await registrarContas(w1, 'fabrica, fabrica-reserva', AGORA)
    await plano([etapa('a'), etapa('b')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ conta: 'fabrica' })
    await semCota(w1, t!.execucaoId, t!.geracao, depois(120))

    const t2 = await pegarTarefa(w1, depois(1))
    expect(t2).toMatchObject({ conta: 'fabrica-reserva', modelo: 'sonnet', executor: 'claude' })
    expect(await execucao(t2!.execucaoId)).toMatchObject({
      conta: 'fabrica-reserva',
      contaPrevista: 'fabrica',
    })
  })

  test('as duas Claude trabalham juntas, cada uma no seu worker, sem contar como troca (D6)', async () => {
    await registrarContas(w1, 'fabrica', AGORA)
    await registrarContas(w2, 'fabrica-reserva', AGORA)
    await plano([etapa('a'), etapa('b')])
    const a = await pegarTarefa(w1, AGORA)
    const b = await pegarTarefa(w2, AGORA)
    expect(a).toMatchObject({ conta: 'fabrica' })
    expect(b).toMatchObject({ conta: 'fabrica-reserva' })
    expect(await execucao(b!.execucaoId)).toMatchObject({ contaPrevista: 'fabrica-reserva' })
  })

  test('worker só da principal espera enquanto ela está sem cota (a reserva é de outro worker)', async () => {
    await registrarContas(w1, 'fabrica', AGORA)
    await registrarContas(w2, 'fabrica-reserva', AGORA)
    await plano([etapa('a'), etapa('b')])
    const t = await pegarTarefa(w1, AGORA)
    await semCota(w1, t!.execucaoId, t!.geracao, depois(120))
    expect(await pegarTarefa(w1, depois(1))).toBeNull()
    expect(await pegarTarefa(w2, depois(1))).toMatchObject({ conta: 'fabrica-reserva' })
  })

  test('desligar a conta não cancela a execução aberta; só as próximas deixam de usá-la', async () => {
    await registrarContas(w1, 'fabrica-reserva', AGORA)
    await plano([etapa('a'), etapa('b')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ conta: 'fabrica-reserva' })
    await db.contaDeExecucao.update({
      where: { chave: 'fabrica-reserva' },
      data: { ligada: false },
    })
    expect(await sinalizar(w1, t!.execucaoId, t!.geracao, depois(1))).toBe('renovado')
    expect(await execucao(t!.execucaoId)).toMatchObject({ encerradaEm: null })
    expect(await pegarTarefa(w1, depois(2))).toBeNull()
  })

  test('nova tentativa de uma etapa que rodou na reserva volta à principal quando ela tem cota', async () => {
    await registrarContas(w1, 'fabrica,fabrica-reserva', AGORA)
    await plano([etapa('a')])
    const linha = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    // a principal avisou, noutra execução já encerrada, que a cota volta em 30 min
    await db.execucaoOperacional.create({
      data: {
        etapaId: linha.id,
        tentativa: 99,
        papel: 'backend',
        executor: 'claude',
        conta: 'fabrica',
        modelo: 'sonnet',
        encerradaEm: AGORA,
        resultado: { tipo: 'limite_de_uso', retornoEm: depois(30).toISOString() },
      },
    })
    const naReserva = await pegarTarefa(w1, depois(1))
    expect(naReserva).toMatchObject({ etapaChave: 'a', conta: 'fabrica-reserva' })
    await receberResultado(
      w1,
      {
        idExterno: 'falha-a',
        execucaoId: naReserva!.execucaoId,
        geracao: naReserva!.geracao,
        resultado: { tipo: 'falha_tecnica', motivo: 'caiu' },
      },
      depois(2),
    )
    const deNovo = await pegarTarefa(w1, depois(45))
    expect(deNovo).toMatchObject({ etapaChave: 'a', conta: 'fabrica' })
    expect(await execucao(deNovo!.execucaoId)).toMatchObject({ contaPrevista: 'fabrica' })
  })

  test('revisão repetida segue a regra da revisão, não a conta da vez anterior', async () => {
    await registrarContas(w1, 'fabrica', AGORA)
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    await db.execucaoOperacional.update({
      where: { id: t!.execucaoId },
      data: { encerradaEm: AGORA, reservaExpiraEm: null },
    })
    // uma revisão que rodou na reserva num worker que caiu (reserva vencida)
    const revisao = await db.execucaoOperacional.create({
      data: {
        etapaId: t!.etapaId,
        tentativa: 2,
        papel: 'revisor',
        finalidade: 'revisar',
        executor: 'claude',
        conta: 'fabrica-reserva',
        contaPrevista: 'fabrica',
        modelo: 'opus',
        sha: 'a'.repeat(40),
        workerId: w2,
        geracao: 1,
        reservaExpiraEm: depois(-1),
        iniciadaEm: depois(-30),
      },
    })
    const repetida = await pegarTarefa(w1, AGORA)
    expect(repetida).toMatchObject({
      execucaoId: revisao.id,
      finalidade: 'revisar',
      conta: 'fabrica',
    })
    expect(await execucao(revisao.id)).toMatchObject({
      conta: 'fabrica',
      contaPrevista: 'fabrica',
      modelo: 'opus',
      workerId: w1,
    })
  })

  test('conta declarada por dois workers fica com o mais antigo', async () => {
    await registrarContas(w1, 'fabrica-reserva', AGORA)
    await registrarContas(w2, 'fabrica-reserva', AGORA)
    await plano([etapa('a'), etapa('b')])
    expect(await pegarTarefa(w2, AGORA)).toBeNull()
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ conta: 'fabrica-reserva' })
  })

  test('reconciliar uma execução de outra conta não leva conta (não roda o agente)', async () => {
    await registrarContas(w1, 'fabrica-reserva', AGORA)
    await registrarContas(w2, 'fabrica', AGORA)
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ conta: 'fabrica-reserva' })
    const r = await pegarTarefa(w2, depois(60))
    expect(r).toMatchObject({ execucaoId: t!.execucaoId, tipo: 'reconciliar', conta: null })
  })

  describe('modelo escolhido pelo dono (P3e)', () => {
    beforeEach(async () => {
      await db.contaDeExecucao.update({ where: { chave: 'fabrica-codex' }, data: { ligada: true } })
      await db.demanda.update({
        where: { id: demandaId },
        data: { modeloEscolhido: 'codex:gpt-6.2-astra' },
      })
    })

    test('a etapa vai para o modelo escolhido, sem contar como troca', async () => {
      await registrarContas(w1, 'fabrica,fabrica-codex', AGORA)
      await plano([etapa('a')])
      const t = await pegarTarefa(w1, AGORA)
      expect(t).toMatchObject({
        conta: 'fabrica-codex',
        executor: 'codex',
        modelo: 'gpt-6.2-astra',
      })
      expect(await execucao(t!.execucaoId)).toMatchObject({ contaPrevista: 'fabrica-codex' })
    })

    test('modelo escolhido sem cota: a etapa espera e nada troca (D3)', async () => {
      await registrarContas(w1, 'fabrica,fabrica-codex', AGORA)
      await plano([etapa('a')])
      const linha = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
      await db.execucaoOperacional.create({
        data: {
          etapaId: linha.id,
          tentativa: 99,
          papel: 'backend',
          executor: 'codex',
          conta: 'fabrica-codex',
          modelo: 'gpt-6.2-astra',
          encerradaEm: AGORA,
          resultado: { tipo: 'limite_de_uso', retornoEm: depois(60).toISOString() },
        },
      })
      expect(await pegarTarefa(w1, depois(1))).toBeNull()
      expect(await pegarTarefa(w1, depois(61))).toMatchObject({ conta: 'fabrica-codex' })
    })

    test('conta do modelo desligada: a etapa espera em vez de ir para o Claude', async () => {
      await db.contaDeExecucao.update({
        where: { chave: 'fabrica-codex' },
        data: { ligada: false },
      })
      await registrarContas(w1, 'fabrica,fabrica-codex', AGORA)
      await plano([etapa('a')])
      expect(await pegarTarefa(w1, AGORA)).toBeNull()
    })

    test('criar demanda com modelo de conta desligada é recusado', async () => {
      await db.contaDeExecucao.update({
        where: { chave: 'fabrica-codex' },
        data: { ligada: false },
      })
      await expect(
        criarDemanda(admin, {
          projetoId: (await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).projetoId,
          repositorioId,
          titulo: 'Com modelo',
          descricao: null,
          temTela: false,
          anexos: [],
          modeloEscolhido: 'codex:gpt-6.2-astra',
        }),
      ).rejects.toThrow('Esse modelo não está disponível')
      const { id } = await criarDemanda(admin, {
        projetoId: (await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).projetoId,
        repositorioId,
        titulo: 'Com modelo do Claude',
        descricao: null,
        temTela: false,
        anexos: [],
        modeloEscolhido: 'claude:opus',
      })
      expect(await db.demanda.findUniqueOrThrow({ where: { id } })).toMatchObject({
        modeloEscolhido: 'claude:opus',
      })
    })
  })

  describe('tela Contas e cotas (P3f)', () => {
    test('o dono desliga e religa uma conta; fica registrado quem mexeu', async () => {
      expect(await alternarConta(admin, 'fabrica-reserva', false)).toEqual({
        rotulo: 'Claude reserva',
        ligada: false,
      })
      expect(
        await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica-reserva' } }),
      ).toMatchObject({ ligada: false, atualizadaPorId: admin.usuarioId })
      await alternarConta(admin, 'fabrica-reserva', true)
      expect(
        await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica-reserva' } }),
      ).toMatchObject({ ligada: true })
    })

    test('sem configuracoes.gerenciar não liga nem desliga', async () => {
      const leitor: Sujeito = {
        usuarioId: admin.usuarioId,
        papeis: [{ papel: 'LEITOR', clienteId: null }],
      }
      await expect(alternarConta(leitor, 'fabrica', false)).rejects.toThrow()
      expect(
        await db.contaDeExecucao.findUniqueOrThrow({ where: { chave: 'fabrica' } }),
      ).toMatchObject({ ligada: true })
      expect((await obterCotas(leitor, AGORA)).podeAlterar).toBe(false)
    })

    test('conta que não existe → erro de domínio', async () => {
      await expect(alternarConta(admin, 'nao-existe', true)).rejects.toThrow(
        'Conta não encontrada.',
      )
    })

    test('principal sem cota e reserva livre: cartões, troca contada e faixa', async () => {
      await registrarContas(w1, 'fabrica, fabrica-reserva', AGORA)
      await plano([etapa('a'), etapa('b')])
      const t = await pegarTarefa(w1, AGORA)
      await semCota(w1, t!.execucaoId, t!.geracao, depois(120))
      await pegarTarefa(w1, depois(1))

      const cotas = await obterCotas(admin, depois(2))
      expect(cotas.podeAlterar).toBe(true)
      const por = new Map(cotas.cartoes.map((c) => [c.chave, c]))
      expect(por.get('fabrica')).toMatchObject({ estado: 'sem_cota', voltaEm: depois(120) })
      expect(por.get('fabrica-reserva')).toMatchObject({ estado: 'livre', trocas7d: 1 })
      expect(por.get('fabrica-codex')).toMatchObject({ estado: 'desligada' })
      expect(cotas.faixa).toEqual({
        tipo: 'atencao',
        texto: 'Claude principal sem cota até 14:00 — seguindo na reserva.',
      })
    })
  })
})

describe('modelo mais forte na retomada (D7)', () => {
  test('grava o degrau acima na etapa travada e a próxima execução sai com ele', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ modelo: 'sonnet' })
    await db.execucaoOperacional.update({
      where: { id: t!.execucaoId },
      data: { encerradaEm: AGORA, reservaExpiraEm: null },
    })
    await db.etapaOperacional.updateMany({ data: { estado: 'bloqueada', motivo: 'x' } })
    expect(await forcarModeloMaisForte(admin, demandaId)).toEqual({
      modelo: 'claude:opus',
      rotulo: 'Opus',
    })
    // a retomada do Decidir devolve a etapa à fila
    await db.etapaOperacional.updateMany({ data: { estado: 'pendente', motivo: null } })
    expect(await pegarTarefa(w1, depois(1))).toMatchObject({ executor: 'claude', modelo: 'opus' })
  })

  test('já no mais forte, ou sem conta com ele: erro claro e nada muda', async () => {
    await plano([etapa('a')])
    const e = await db.etapaOperacional.findFirstOrThrow()
    await db.execucaoOperacional.create({
      data: {
        etapaId: e.id,
        tentativa: 1,
        papel: 'backend',
        executor: 'claude',
        modelo: 'opus',
        encerradaEm: AGORA,
      },
    })
    await db.etapaOperacional.updateMany({ data: { estado: 'bloqueada' } })
    await expect(forcarModeloMaisForte(admin, demandaId)).rejects.toThrow(
      /já rodam no modelo mais forte/,
    )
    await db.execucaoOperacional.updateMany({ data: { modelo: 'sonnet' } })
    await db.contaDeExecucao.updateMany({ data: { modelos: ['sonnet'] } })
    await expect(forcarModeloMaisForte(admin, demandaId)).rejects.toThrow(
      /Nenhuma conta que roda esta demanda tem o Opus/,
    )
    expect((await db.etapaOperacional.findFirstOrThrow()).modeloForcado).toBeNull()
  })

  test('a etapa já no mais forte fica; as outras sobem', async () => {
    await plano([etapa('a'), etapa('b')])
    for (const [chave, modelo] of [
      ['a', 'sonnet'],
      ['b', 'opus'],
    ] as const) {
      const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave } })
      await db.execucaoOperacional.create({
        data: {
          etapaId: e.id,
          tentativa: 1,
          papel: 'backend',
          executor: 'claude',
          modelo,
          encerradaEm: AGORA,
        },
      })
    }
    await db.etapaOperacional.updateMany({ data: { estado: 'bloqueada' } })
    await forcarModeloMaisForte(admin, demandaId)
    const porChave = Object.fromEntries(
      (await db.etapaOperacional.findMany()).map((e) => [e.chave, e.modeloForcado]),
    )
    expect(porChave).toEqual({ a: 'claude:opus', b: null })
  })

  test('sem fila, a chave de API não conta como conta que roda o modelo', async () => {
    await plano([etapa('a')])
    await db.etapaOperacional.updateMany({ data: { estado: 'bloqueada' } })
    await db.contaDeExecucao.updateMany({ data: { modelos: ['sonnet'] } })
    await db.contaDeExecucao.create({
      data: {
        chave: 'fabrica-api',
        rotulo: 'Chave de API',
        chaveApiCifrada: 'cifrada-de-teste',
        executor: 'claude',
        tipo: 'api',
        ligada: true,
        ordem: 9,
        modeloPadrao: 'opus',
        modelos: ['opus'],
      } as never,
    })
    await expect(forcarModeloMaisForte(admin, demandaId)).rejects.toThrow(/Nenhuma conta/)
  })

  test('sem permissão de gerenciar projetos, recusa', async () => {
    await expect(
      forcarModeloMaisForte({ usuarioId: admin.usuarioId, papeis: [] }, demandaId),
    ).rejects.toThrow()
  })
})
