/** Aprovar o plano mestre (E14a, Task 20): as filhas nascem de uma vez, na ordem, e só quem pode começa. */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { TRAVA_DOS_EVENTOS_SQL } from '@/modules/demandas/service'
import {
  aprovarPlanoMestre,
  decidirAchado,
  MENSAGEM_DA_APROVACAO,
  PLANO_JA_APROVADO,
  TELA_MUDOU,
} from '@/modules/estudio/plano-mestre-service'
import { PODE_APROVAR } from '@/modules/estudio/plano-mestre'
import { TRAVA_DA_IDEIA } from '@/modules/estudio/service'
import { TRAVA_DO_PLANEJAMENTO } from '@/modules/fabrica-operacao/turnos-reserva'
import { planoPronto, SO_IMPORTANTES } from './estudio-aprovacao-cenario'
import {
  min,
  prepararAmbiente,
  registro,
  repositorio,
  type Ambiente,
} from './estudio-plano-mestre-cenario'
import { cifraDeTeste } from './chave-de-teste'

const modulos = vi.hoisted(() => ({ fabrica: true }))
vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? true : id === 'fabrica-operacao' ? modulos.fabrica : real.moduloAtivo(id),
  }
})

let a: Ambiente

beforeEach(async () => {
  modulos.fabrica = true
  a = await prepararAmbiente('admin-aprovar-plano@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

const aprovar = (p: { ideiaId: string; revisaoId: string; hash: string }, s: Sujeito = a.admin) =>
  aprovarPlanoMestre(s, p.ideiaId, { revisaoId: p.revisaoId, hash: p.hash }, min(10))

const filhas = (planoMestreId: string) =>
  db.demanda.findMany({ where: { planoMestreId }, orderBy: { ordemNoPlano: 'asc' } })

describe('aprovar o plano mestre (E14a)', () => {
  test('aprova o plano do protótipo e cria 4 demandas v2 na ordem com dependências por id', async () => {
    const p = await planoPronto(a)
    const r = await aprovar(p)
    expect(r.demandas.map((d) => [d.ordem, d.liberada])).toEqual([
      [1, true],
      [2, false],
      [3, false],
      [4, false],
    ])
    const fs = await filhas(p.planoMestreId)
    expect(fs.map((f) => f.id)).toEqual(r.demandas.map((d) => d.id))
    const [d1, d2, d3, d4] = fs
    expect(fs.map((f) => f.titulo)).toEqual(p.plano.demandas.map((d) => d.titulo))
    expect(new Set(fs.map((f) => f.motor))).toEqual(new Set(['v2']))
    expect(new Set(fs.map((f) => f.ideiaId))).toEqual(new Set([p.ideiaId]))
    expect(d1!.dependeDe).toEqual([])
    expect(d2!.dependeDe).toEqual([d1!.id])
    expect(d3!.dependeDe).toEqual([d1!.id])
    expect(d4!.dependeDe).toEqual([d2!.id, d3!.id])
    expect(d4!.aguardaDecisao).toEqual([p.pendenciaId])
    expect(d1!.criteriosDoPlano).toEqual(p.plano.demandas[0]!.criterios)
    expect(d1!.escopoDoPlano).toEqual({
      repositorios: [a.repositorioId],
      toca: p.plano.demandas[0]!.toca,
      foraDoEscopo: ['Pagamento da consulta.'],
      pedidoDoCliente: false,
    })
    expect(d1!.descricao).toMatch(
      /^Parte 1 de 4 do plano mestre "Agenda online da Clínica Exemplo"/,
    )
    expect(d1!.descricao).toContain(
      'Riscos aceitos pelo dono:\n- Sem limite de pedidos por celular.',
    )

    const plano = await db.planoMestre.findUniqueOrThrow({ where: { id: p.planoMestreId } })
    expect(plano).toMatchObject({
      estado: 'aprovado',
      aprovadoPorId: a.admin.usuarioId,
      revisaoAprovadaId: p.revisaoId,
    })
    expect(
      (await db.revisaoDoPlanoMestre.findUniqueOrThrow({ where: { id: p.revisaoId } })).estado,
    ).toBe('aprovada')
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id: p.ideiaId } })
    expect(ideia.estado).toBe('consolidada')
    expect((await db.canvas.findUniqueOrThrow({ where: { ideiaId: p.ideiaId } })).projetoId).toBe(
      a.portal,
    )
    const ultima = await db.mensagemDaIdeia.findFirstOrThrow({
      where: { ideiaId: p.ideiaId },
      orderBy: { seq: 'desc' },
    })
    expect(ultima).toMatchObject({ autor: 'sistema', texto: MENSAGEM_DA_APROVACAO })
    // o evento `criada` de cada filha (motor v2 pelo `abrirDemanda`)
    expect(await db.eventoDaDemanda.count({ where: { tipo: 'criada' } })).toBe(4)
  })

  test('as filhas herdam a fila de contas e os tetos da ideia', async () => {
    await db.contaDeExecucao.create({
      data: {
        chave: 'fabrica-api',
        tipo: 'api',
        chaveApiCifrada: cifraDeTeste(),
        executor: 'claude',
        rotulo: 'Chave de API',
        ordem: 9,
        ligada: true,
        modeloPadrao: 'sonnet',
        modelos: ['opus', 'sonnet', 'haiku'],
      },
    })
    const p = await planoPronto(a)
    await db.ideia.update({
      where: { id: p.ideiaId },
      data: {
        filaDeContas: ['fabrica-reserva', 'fabrica-api'],
        tetosApiUsd: { 'fabrica-api': 12.5 },
      },
    })
    await aprovar(p)
    const fs = await filhas(p.planoMestreId)
    expect(fs).toHaveLength(4)
    for (const f of fs) {
      expect(f.filaDeContas).toEqual(['fabrica-reserva', 'fabrica-api'])
      expect(f.tetosApiUsd).toEqual({ 'fabrica-api': 12.5 })
    }
  })

  test('conta da fila que não está mais ligada sai da herança das filhas', async () => {
    const p = await planoPronto(a)
    await db.ideia.update({
      where: { id: p.ideiaId },
      data: { filaDeContas: ['fabrica-reserva', 'fabrica'], tetosApiUsd: { 'fabrica-api': 12.5 } },
    })
    await db.contaDeExecucao.update({ where: { chave: 'fabrica' }, data: { ligada: false } })
    await aprovar(p)
    for (const f of await filhas(p.planoMestreId)) {
      expect(f.filaDeContas).toEqual(['fabrica-reserva'])
      expect(f.tetosApiUsd).toEqual({})
    }
  })

  test('só a 1 nasce liberada, com o registro da aprovação', async () => {
    const p = await planoPronto(a)
    await aprovar(p)
    const fs = await filhas(p.planoMestreId)
    expect(fs.map((f) => f.liberadaEm !== null)).toEqual([true, false, false, false])
    expect(fs[0]!.liberacao).toMatchObject({
      motivo: 'aprovacao',
      dependencias: [],
      pendencias: [],
    })
    expect(fs[1]!.liberacao).toBeNull()
  })

  test('sem pedido de cliente as filhas são vai_sozinho; com pedido de cliente, aprovar_desenho', async () => {
    const p = await planoPronto(a)
    await aprovar(p)
    expect(new Set((await filhas(p.planoMestreId)).map((f) => f.nivel))).toEqual(
      new Set(['VAI_SOZINHO']),
    )

    const q = await planoPronto(a)
    await db.ideia.update({ where: { id: q.ideiaId }, data: { pedidoDoCliente: true } })
    await aprovar(q)
    expect(new Set((await filhas(q.planoMestreId)).map((f) => f.nivel))).toEqual(
      new Set(['APROVAR_DESENHO']),
    )
  })

  test('telas aprovadas vão na filha certa', async () => {
    const p = await planoPronto(a)
    await aprovar(p)
    const versao = async (telaId: string) =>
      (await db.versaoDaTela.findFirstOrThrow({ where: { telaId, estado: 'aprovada' } })).id
    const fs = await filhas(p.planoMestreId)
    expect(fs.map((f) => f.temTela)).toEqual([false, true, true, false])
    expect(fs[1]!.telasAprovadas).toEqual([
      await versao(p.telas[0]),
      await versao(p.telas[1]),
      await versao(p.telas[2]),
    ])
    expect(fs[2]!.telasAprovadas).toEqual([await versao(p.telas[3])])
    expect(fs[0]!.telasAprovadas).toEqual([])
  })

  test('hash diferente recusa', async () => {
    const p = await planoPronto(a)
    await expect(aprovar({ ...p, hash: 'outro' })).rejects.toThrow(
      'O plano mudou: veja a versão 1 antes de aprovar.',
    )
    expect(await db.demanda.count()).toBe(0)
  })

  test('revisão que não é a última recusa', async () => {
    const p = await planoPronto(a)
    await db.revisaoDoPlanoMestre.create({
      data: {
        planoMestreId: p.planoMestreId,
        numero: 2,
        conteudo: p.plano,
        hash: 'h2',
        estado: 'validada',
        baseDoPainel: { decisoes: [], telas: [], pendencias: [] },
        motivo: 'pedido_do_dono',
      },
    })
    await expect(aprovar(p)).rejects.toThrow('O plano mudou: veja a versão 2 antes de aprovar.')
    expect(await db.demanda.count()).toBe(0)
  })

  test('painel mudou recusa', async () => {
    const p = await planoPronto(a)
    await registro(p.ideiaId, 'Lembrete um dia antes.', 'decisao', 'aprovada')
    await expect(aprovar(p)).rejects.toThrow(PODE_APROVAR.painel)
    expect(await db.demanda.count()).toBe(0)
  })

  test('bloqueador aberto recusa', async () => {
    const p = await planoPronto(a, {
      critica: {
        veredito: 'ajustar',
        resumo: '',
        achados: [{ gravidade: 'alta', texto: 'Qualquer usuário vê os pacientes.' }],
      },
    })
    // o plano espera o parceiro refazer; forçado a `pronto`, a conferência ainda vê o bloqueador
    await db.planoMestre.update({ where: { id: p.planoMestreId }, data: { estado: 'pronto' } })
    await db.turnoDePlanejamento.updateMany({ data: { encerradoEm: min(0) } })
    await expect(aprovar(p)).rejects.toThrow(PODE_APROVAR.bloqueador)
    expect(await db.demanda.count()).toBe(0)
  })

  test('importante sem decisão recusa', async () => {
    const p = await planoPronto(a, { critica: SO_IMPORTANTES })
    await decidirAchado(a.admin, p.revisaoId, { indice: 0, acao: 'aceitar_risco' }, min(-1))
    await db.planoMestre.update({ where: { id: p.planoMestreId }, data: { estado: 'pronto' } })
    await expect(aprovar(p)).rejects.toThrow(PODE_APROVAR.importantes)
    expect(await db.demanda.count()).toBe(0)
  })

  test('tela com versão nova depois do plano recusa', async () => {
    const p = await planoPronto(a)
    await db.versaoDaTela.create({
      data: {
        telaId: p.telas[3],
        numero: 2,
        html: '<main>v2</main>',
        autor: 'parceiro',
        estado: 'proposta',
      },
    })
    await expect(aprovar(p)).rejects.toThrow(TELA_MUDOU)
    expect(await db.demanda.count()).toBe(0)
  })

  test('falha no meio (repositório da d3 saiu) não deixa nenhuma filha', async () => {
    const outro = await repositorio(a.portal, 2)
    const p = await planoPronto(a, { ajustar: (pl) => (pl.demandas[2]!.repositorioId = outro) })
    await db.repositorioGitHub.update({ where: { id: outro }, data: { arquivadoNoGitHub: true } })
    await expect(aprovar(p)).rejects.toThrow(
      'O repositório da demanda 3 não está mais disponível; consolide de novo.',
    )
    expect(await db.demanda.count()).toBe(0)
    expect(await db.eventoDaDemanda.count()).toBe(0)
    expect(
      (await db.planoMestre.findUniqueOrThrow({ where: { id: p.planoMestreId } })).estado,
    ).toBe('pronto')
    expect((await db.ideia.findUniqueOrThrow({ where: { id: p.ideiaId } })).estado).toBe(
      'explorando',
    )
  })

  test('projeto arquivado recusa sem deixar filha', async () => {
    const p = await planoPronto(a)
    await db.projeto.update({ where: { id: a.portal }, data: { arquivadoEm: min(0) } })
    await expect(aprovar(p)).rejects.toThrow('Projeto arquivado não recebe demandas.')
    expect(await db.demanda.count()).toBe(0)
  })

  test('clique duplo concorrente cria uma vez só', async () => {
    const p = await planoPronto(a)
    const r = await Promise.allSettled([aprovar(p), aprovar(p)])
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    const recusada = r.find((x) => x.status === 'rejected') as PromiseRejectedResult
    expect(String(recusada.reason)).toContain(PLANO_JA_APROVADO)
    expect(await db.demanda.count()).toBe(4)
  })

  test('aprovação concorrente com quem aplica turno (planejamento → ideia) não trava', async () => {
    const p = await planoPronto(a)
    // o caminho de quem aplica turno: TRAVA_DO_PLANEJAMENTO → TRAVA_DA_IDEIA, segurando um pouco
    const turno = db.$transaction(async (tx) => {
      await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
      await tx.$executeRaw(TRAVA_DA_IDEIA(p.ideiaId))
      await tx.$executeRaw`SELECT pg_sleep(0.3)`
      await tx.$executeRaw(TRAVA_DOS_EVENTOS_SQL)
    })
    const r = await Promise.allSettled([turno, aprovar(p)])
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(await db.demanda.count()).toBe(4)
  })

  test('leitor sem permissão não aprova; sem acesso à ideia, "Ideia não encontrada."', async () => {
    const p = await planoPronto(a)
    const leitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: null }] }
    await expect(aprovar(p, leitor)).rejects.toBeInstanceOf(ErroDeAutorizacao)
    await expect(
      aprovarPlanoMestre(
        a.admin,
        '00000000-0000-4000-8000-000000000000',
        { revisaoId: p.revisaoId, hash: p.hash },
        min(10),
      ),
    ).rejects.toThrow('Ideia não encontrada.')
    expect(await db.demanda.count()).toBe(0)
  })

  test('módulo fabrica-operacao desligado recusa', async () => {
    const p = await planoPronto(a)
    modulos.fabrica = false
    await expect(aprovar(p)).rejects.toThrow(PODE_APROVAR.fabrica)
    expect(await db.demanda.count()).toBe(0)
  })
})
