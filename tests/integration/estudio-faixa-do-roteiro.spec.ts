import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { faixaDoRoteiro } from '@/modules/estudio/roteiro-queries'
import { textoDaParada } from '@/modules/estudio/roteiro'
import { ideiaEmConversa, prepararAmbiente, type Ambiente } from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' || real.moduloAtivo(id),
  }
})

let a: Ambiente
let ideiaId: string

const ETAPA_NO_AR = [
  {
    chave: 'no_ar',
    nome: 'No ar',
    rotulo: 'No ar',
    marco: 'no_ar',
    quemConclui: 'flow',
    puladaSemTela: false,
    esperaEm: [],
  },
]

async function roteiroCom(estado: string) {
  const r = await db.roteiro.create({ data: { ideiaId, estado } })
  const etapa = (
    chave: string,
    titulo: string,
    estadoDaEtapa: string,
    extra: { motivoDaParada?: string; dependeDe?: string[] } = {},
  ) =>
    db.etapaDoRoteiro.create({
      data: {
        roteiroId: r.id,
        chave,
        titulo,
        objetivo: titulo,
        criteriosDeSaida: [],
        foraDoEscopo: [],
        estado: estadoDaEtapa,
        motivoDaParada: extra.motivoDaParada ?? null,
        paradaEm: extra.motivoDaParada ? new Date() : null,
        dependeDe: extra.dependeDe ?? [],
      },
    })
  return { roteiro: r, etapa }
}

async function filha(
  planoMestreId: string,
  titulo: string,
  o: { encerrada?: string; noArEm?: Date; espera?: string } = {},
) {
  return db.demanda.create({
    data: {
      projetoId: a.portal,
      repositorioId: a.repositorioId,
      titulo,
      nivel: 'VAI_SOZINHO',
      temTela: false,
      origem: 'FLOW',
      etapas: ETAPA_NO_AR,
      etapaAtual: 'no_ar',
      planoMestreId,
      criteriosDoPlano: [`${titulo} funciona.`],
      encerrada: o.encerrada ?? null,
      noArEm: o.noArEm ?? null,
      espera: o.espera ?? null,
    },
  })
}

beforeEach(async () => {
  a = await prepararAmbiente('admin-faixa@local.test')
  ideiaId = await ideiaEmConversa(a)
})

afterAll(async () => {
  await db.$disconnect()
})

describe('faixaDoRoteiro', () => {
  test('sem roteiro, ou roteiro que ainda não foi aprovado: null', async () => {
    expect(await faixaDoRoteiro(a.admin, ideiaId)).toBeNull()
    const { etapa } = await roteiroCom('aguardando_dono')
    await etapa('e1', 'Base', 'aguardando')
    expect(await faixaDoRoteiro(a.admin, ideiaId)).toBeNull()
  })

  test('roteiro aprovado: etapas sem as substituídas, demandas com grupo e o motivo da parada', async () => {
    const { etapa } = await roteiroCom('aprovado')
    const e1 = await etapa('e1', 'Base', 'no_ar')
    const e2 = await etapa('e2', 'Painel', 'em_execucao', { dependeDe: ['e1'] })
    await etapa('e3', 'Relatórios', 'parada', { motivoDaParada: 'tela_nova', dependeDe: ['e2'] })
    await etapa('e4', 'Antiga', 'substituida')
    await etapa('e10', 'Publicação', 'aguardando', { dependeDe: ['e3'] })
    const p1 = await db.planoMestre.create({
      data: { ideiaId, etapaId: e1.id, estado: 'aprovado', projetoId: a.portal, titulo: 'Base' },
    })
    await filha(p1.id, 'Cadastro', { encerrada: 'no_ar', noArEm: new Date() })
    const p2 = await db.planoMestre.create({
      data: { ideiaId, etapaId: e2.id, estado: 'aprovado', projetoId: a.portal, titulo: 'Painel' },
    })
    await filha(p2.id, 'Tela do painel', { encerrada: 'no_ar', noArEm: new Date() })
    await filha(p2.id, 'Filtros')
    await filha(p2.id, 'Exportar', { espera: 'aprovar_desenho' })

    const f = await faixaDoRoteiro(a.admin, ideiaId)
    expect(f).not.toBeNull()
    expect(f!.etapas.map((e) => e.chave)).toEqual(['e1', 'e2', 'e3', 'e10'])
    expect(f!.podeRetomar).toBe(true)
    const [um, dois, tres] = f!.etapas
    expect(um!.demandas.map((d) => [d.titulo, d.grupo])).toEqual([['Cadastro', 'no_ar']])
    expect(dois!.demandas.map((d) => [d.titulo, d.grupo]).sort()).toEqual([
      ['Exportar', 'espera_voce'],
      ['Filtros', 'a_caminho'],
      ['Tela do painel', 'no_ar'],
    ])
    expect(dois!.dependeDe).toEqual(['e1'])
    expect(tres!.motivoDaParada).toBe(textoDaParada('tela_nova'))
    expect(tres!.motivo).toBe('tela_nova')
    expect(tres!.id).toBeTruthy()
    expect(um!.motivoDaParada).toBeUndefined()
  })

  test('sem configuracoes.gerenciar vê a faixa, mas não retoma', async () => {
    const { etapa } = await roteiroCom('aprovado')
    await etapa('e1', 'Base', 'aguardando')
    const leitor = {
      usuarioId: a.admin.usuarioId,
      papeis: [{ papel: 'LEITOR' as const, clienteId: a.clinica }],
    }
    const f = await faixaDoRoteiro(leitor, ideiaId)
    expect(f).not.toBeNull()
    expect(f!.podeRetomar).toBe(false)
  })

  test('leitor sem acesso à ideia: null', async () => {
    const { etapa } = await roteiroCom('aprovado')
    await etapa('e1', 'Base', 'aguardando')
    const outro = await db.cliente.create({
      data: { nome: 'Outro', nomeNormalizado: 'outro' },
    })
    const leitor = {
      usuarioId: a.admin.usuarioId,
      papeis: [{ papel: 'LEITOR' as const, clienteId: outro.id }],
    }
    expect(await faixaDoRoteiro(leitor, ideiaId)).toBeNull()
  })
})
