import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import type { RoteiroProposto } from '@/modules/estudio/contrato'
import { roteiroParaAprovar } from '@/modules/estudio/roteiro-queries'
import {
  canvasCom,
  ideiaEmConversa,
  prepararAmbiente,
  type Ambiente,
} from './estudio-plano-mestre-cenario'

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
let telaId: string

const ARQUIVOS = ['README.md', 'marcos/m1.md', 'marcos/m2.md', 'legado/v1.pdf']

const etapa = (chave: string, titulo: string, materiais: string[], dependeDe: string[] = []) => ({
  chave,
  titulo,
  objetivo: `Entregar ${titulo.toLowerCase()}.`,
  materiais,
  telas: chave === 'e2' ? [telaId] : [],
  dependeDe,
  criteriosDeSaida: [`${titulo} no ar.`, 'Igual ao desenho aprovado.'],
  aguarda: [],
  foraDoEscopo: [],
})

const roteiro = (): RoteiroProposto => ({
  tipo: 'roteiro',
  resumo: 'Dois marcos.',
  etapas: [
    etapa('e1', 'Base', ['README.md', 'marcos/m1.md']),
    etapa('e2', 'Painel', ['marcos/m2.md'], ['e1']),
  ],
  arquivosFora: [{ caminho: 'legado/v1.pdf', motivo: 'Versão antiga, trocada pelo canvas.' }],
})

const CRITICA = { veredito: 'aprovado', resumo: 'Boa divisão.', achados: [] }

async function criar(
  estado: string,
  revisoes: { estado: string; problemas?: string[]; critica?: unknown }[],
) {
  const r = await db.roteiro.create({ data: { ideiaId, estado } })
  for (const [i, v] of revisoes.entries()) {
    await db.revisaoDoRoteiro.create({
      data: {
        roteiroId: r.id,
        numero: i + 1,
        conteudo: roteiro() as never,
        estado: v.estado,
        problemas: v.problemas ?? undefined,
        critica: (v.critica ?? undefined) as never,
      },
    })
  }
  return r
}

beforeEach(async () => {
  a = await prepararAmbiente('admin-roteiro-queries@local.test')
  await db.usuarioPapel.create({ data: { usuarioId: a.admin.usuarioId, papel: 'ADMIN' } })
  ideiaId = await ideiaEmConversa(a)
  telaId = (await canvasCom(ideiaId, [['aprovada']]))[0]!.telaId
  const pacote = await db.pacoteDaIdeia.create({
    data: {
      ideiaId,
      titulo: 'p.zip',
      criadoPorId: a.admin.usuarioId,
      naoEntraram: [],
      estado: 'ativo',
    },
  })
  for (const caminho of ARQUIVOS) {
    await db.fonteDeConhecimento.create({
      data: {
        titulo: caminho,
        tipo: 'documento',
        ideiaId,
        pacoteId: pacote.id,
        caminho,
        estado: 'disponivel',
        criadaPorId: a.admin.usuarioId,
      },
    })
  }
})

afterAll(async () => {
  await db.$disconnect()
})

describe('roteiroParaAprovar', () => {
  test('versão válida esperando o dono: etapas em ordem, dependências, telas, fora, crítico e cobertura', async () => {
    const r = await criar('aguardando_dono', [{ estado: 'criticada', critica: CRITICA }])
    const t = await roteiroParaAprovar(a.admin, ideiaId)
    expect(t).not.toBeNull()
    expect(t!.roteiroId).toBe(r.id)
    expect(t!.versao).toBe(1)
    expect(t!.etapas.map((e) => [e.chave, e.depois])).toEqual([
      ['e1', 'Começa livre'],
      ['e2', 'Depois de e1'],
    ])
    expect(t!.etapas[1]!.telas).toEqual([{ id: telaId, nome: 'Tela 1 da agenda' }])
    expect(t!.etapas[0]!.criterios).toHaveLength(2)
    expect(t!.arquivosFora).toEqual([
      { caminho: 'legado/v1.pdf', motivo: 'Versão antiga, trocada pelo canvas.' },
    ])
    expect(t!.critica).toEqual({
      texto: 'Crítico: nenhum bloqueador',
      tom: 'ok',
      cobertura: 'Cobertura: 3 de 4 arquivos em etapas',
    })
    expect(t!.comecam).toEqual(['e1'])
    expect(t!.invalida).toBeNull()
    expect(t!.pode).toEqual({ ok: true })
    expect(t!.aprovado).toBe(false)
  })

  test('versão mais nova inválida: problemas, aprovação travada e a última válida à vista', async () => {
    await criar('consolidando', [
      { estado: 'substituida', critica: CRITICA },
      { estado: 'invalida', problemas: ['e5 depende de e9, que não existe.'] },
    ])
    const t = await roteiroParaAprovar(a.admin, ideiaId)
    expect(t!.versao).toBe(1)
    expect(t!.etapas).toHaveLength(2)
    expect(t!.invalida).toEqual({ numero: 2, problemas: ['e5 depende de e9, que não existe.'] })
    expect(t!.pode.ok).toBe(false)
  })

  test('sem roteiro, ou roteiro ainda em andamento: null', async () => {
    expect(await roteiroParaAprovar(a.admin, ideiaId)).toBeNull()
    await criar('criticando', [{ estado: 'validada' }])
    expect(await roteiroParaAprovar(a.admin, ideiaId)).toBeNull()
  })

  test('leitor sem configuracoes.gerenciar vê o roteiro, mas não pode aprovar', async () => {
    await criar('aguardando_dono', [{ estado: 'criticada', critica: CRITICA }])
    const leitor = {
      usuarioId: a.admin.usuarioId,
      papeis: [{ papel: 'LEITOR' as const, clienteId: null }],
    }
    const t = await roteiroParaAprovar(leitor, ideiaId)
    expect(t).not.toBeNull()
    expect(t!.pode).toEqual({ ok: false, motivo: 'Só quem administra o Flow aprova o roteiro.' })
  })

  test('roteiro aprovado: marca aprovado', async () => {
    await criar('aprovado', [{ estado: 'aprovada', critica: CRITICA }])
    const t = await roteiroParaAprovar(a.admin, ideiaId)
    expect(t!.aprovado).toBe(true)
    expect(t!.pode.ok).toBe(false)
  })
})
