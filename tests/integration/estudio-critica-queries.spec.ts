import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { criticaDoPrototipo, planoDoPrototipo } from '@/modules/estudio/__fixtures__/plano-mestre'
import {
  ESPERANDO_O_CRITICO,
  ESPERANDO_O_PLANEJADOR,
  obterCritica,
} from '@/modules/estudio/critica-queries'
import { decidirAchado, pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { PODE_APROVAR } from '@/modules/estudio/plano-mestre'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import {
  AGORA,
  canvasCom,
  ideiaEmConversa,
  min,
  prepararAmbiente,
  registro,
  type Ambiente,
} from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-critica-queries@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

async function pedir(agora: Date): Promise<TarefaParaWorker | null> {
  const r = await pedirTarefa(`Bearer ${a.token}`, agora, 'planejamento,estudio')
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

const responder = (t: TarefaParaWorker, saida: unknown, agora: Date) =>
  receberResultadoDoTurno(
    a.workerId,
    {
      idExterno: randomUUID(),
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: t.modelo ?? 'opus', saida },
    },
    agora,
  )

/** Ideia com o plano do protótipo consolidado (revisão 1 válida, ainda sem crítica). */
async function planoConsolidado() {
  const ideiaId = await ideiaEmConversa(a)
  const telas = await canvasCom(ideiaId, [['aprovada'], ['aprovada'], ['aprovada'], ['aprovada']])
  const pendenciaId = await registro(ideiaId, 'WhatsApp ou e-mail?', 'pendencia', 'aberta', true)
  const ids = telas.map((t) => t.telaId) as [string, string, string, string]
  const { planoMestreId } = await pedirConsolidacao(
    a.admin,
    ideiaId,
    { projetoId: null, repositorioId: a.repositorioId, temTela: true, telas: ids },
    min(-1),
  )
  const t = await pedir(AGORA)
  expect(t?.finalidade).toBe('consolidar')
  const plano = planoDoPrototipo({ repositorioId: a.repositorioId, telas: ids, pendenciaId })
  expect(await responder(t!, plano, AGORA)).toBe('aplicado')
  return { ideiaId, planoMestreId }
}

async function criticar(critica: unknown, agora: Date) {
  const t = await pedir(agora)
  expect(t?.finalidade).toBe('criticar_plano')
  expect(await responder(t!, critica, agora)).toBe('aplicado')
}

const SO_IMPORTANTES = {
  veredito: 'aprovado',
  resumo: '',
  achados: criticaDoPrototipo().achados.filter((x) => x.gravidade !== 'alta'),
}

describe('tela do crítico (E15b)', () => {
  test('leitor sem acesso → null; ideia sem plano mestre → null', async () => {
    const { ideiaId } = await planoConsolidado()
    const outro = (await db.cliente.create({ data: { nome: 'Outro', nomeNormalizado: 'outro' } }))
      .id
    const leitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: outro }] }
    expect(await obterCritica(leitor, ideiaId, min(1))).toBeNull()
    const semPlano = await ideiaEmConversa(a)
    expect(await obterCritica(a.admin, semPlano, min(1))).toBeNull()
  })

  test('sem crítica ainda → esperando "O crítico está revisando…"', async () => {
    const { ideiaId } = await planoConsolidado()
    const tela = await obterCritica(a.admin, ideiaId, min(1))
    expect(tela).toMatchObject({
      esperando: ESPERANDO_O_CRITICO,
      achados: [],
      decidir: false,
      podeAprovar: { ok: false, motivo: PODE_APROVAR.semCritica },
    })
  })

  test('quem mostra o modelo do crítico do turno; placar, sugestões e rodada atual', async () => {
    const { ideiaId } = await planoConsolidado()
    await criticar(SO_IMPORTANTES, min(1))
    const tela = await obterCritica(a.admin, ideiaId, min(2))
    // parceiro Opus → crítico Sonnet
    expect(tela!.quem).toBe('Revisão independente · Claude Sonnet')
    expect(tela!.placar).toEqual({ bloqueadores: 0, importantes: 2, sugestoes: 3 })
    expect(tela!.achados.map((x) => x.titulo)).toEqual([
      'Sem limite de pedidos por celular.',
      'Horário de verão e fuso não citados.',
    ])
    expect(tela!.sugestoes).toHaveLength(3)
    expect(tela!.rodadas[0]).toMatchObject({ rodada: 1, atual: true })
    expect(tela!).toMatchObject({
      esperando: null,
      decidir: true,
      versao: 1,
      podeAprovar: { ok: false, motivo: PODE_APROVAR.importantes },
    })
  })

  test('importantes aceitos como risco liberam a aprovação e mostram a decisão', async () => {
    const { ideiaId } = await planoConsolidado()
    await criticar(SO_IMPORTANTES, min(1))
    const tela1 = await obterCritica(a.admin, ideiaId, min(2))
    for (const x of tela1!.achados) {
      await decidirAchado(
        a.admin,
        tela1!.revisaoId!,
        { indice: x.indice, acao: 'aceitar_risco', nota: 'A clínica é pequena.' },
        min(3),
      )
    }
    const tela = await obterCritica(a.admin, ideiaId, min(4))
    expect(tela!.achados[0]!.decisao).toMatchObject({
      acao: 'aceitar_risco',
      nota: 'A clínica é pequena.',
    })
    expect(tela!.podeAprovar).toEqual({ ok: true })
  })

  test('corrigir um importante: o planejador refaz e a crítica anterior fica na tela sem ações', async () => {
    const { ideiaId } = await planoConsolidado()
    await criticar(SO_IMPORTANTES, min(1))
    const tela1 = await obterCritica(a.admin, ideiaId, min(2))
    await decidirAchado(a.admin, tela1!.revisaoId!, { indice: 0, acao: 'corrigir' }, min(3))
    const tela = await obterCritica(a.admin, ideiaId, min(4))
    expect(tela).toMatchObject({ esperando: ESPERANDO_O_PLANEJADOR, decidir: false })
    expect(tela!.achados[0]!.decisao?.acao).toBe('corrigir')
  })

  test('plano que acabou de nascer, sem versão: a tela abre e diz que o planejador trabalha', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await db.planoMestre.create({
      data: { ideiaId, projetoId: a.portal, titulo: 'Agenda online', estado: 'consolidando' },
    })
    const tela = await obterCritica(a.admin, ideiaId, min(1))
    expect(tela).toMatchObject({
      esperando: ESPERANDO_O_PLANEJADOR,
      achados: [],
      revisaoId: null,
      decidir: false,
      podeAprovar: { ok: false },
    })
  })

  test('achado aceito como risco que some na versão nova não aparece como corrigido', async () => {
    const { ideiaId } = await planoConsolidado()
    await criticar(SO_IMPORTANTES, min(1))
    const tela1 = await obterCritica(a.admin, ideiaId, min(2))
    await decidirAchado(a.admin, tela1!.revisaoId!, { indice: 0, acao: 'aceitar_risco' }, min(3))
    await decidirAchado(a.admin, tela1!.revisaoId!, { indice: 1, acao: 'corrigir' }, min(4))
    const t = await pedir(min(5))
    expect(t?.finalidade).toBe('consolidar')
    expect(await responder(t!, await ultimoConteudo(ideiaId), min(5))).toBe('aplicado')
    await criticar({ veredito: 'aprovado', resumo: '', achados: [] }, min(6))
    const tela = await obterCritica(a.admin, ideiaId, min(7))
    expect(tela!.corrigidos.map((c) => c.titulo)).toEqual(['Horário de verão e fuso não citados.'])
  })
})

async function ultimoConteudo(ideiaId: string) {
  const r = await db.revisaoDoPlanoMestre.findFirstOrThrow({
    where: { planoMestre: { ideiaId } },
    orderBy: { numero: 'desc' },
  })
  return r.conteudo
}
