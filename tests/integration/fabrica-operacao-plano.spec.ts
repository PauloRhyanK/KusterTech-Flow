import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  aprovarRevisao,
  criarWorker,
  pegarTarefa,
  proporRevisao,
  receberResultado,
  registrarPlanoAprovado,
  type EtapaDoPlano,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-29T15:00:00.000Z')

let admin: Sujeito
let demandaId: string
let repositorioId: string
let w1: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-operacao@local.test',
    nome: 'Admin Operação',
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
        titulo: 'Piloto',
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
})

afterAll(async () => {
  await db.$disconnect()
})

const etapa = (chave: string, extra: Partial<EtapaDoPlano> = {}): EtapaDoPlano => ({
  chave,
  tipo: 'implementacao',
  papel: 'engenheiro',
  instrucoes: `Faça ${chave}.`,
  verificacao: 'pnpm test',
  repositorioId,
  arquivos: [`src/${chave}/**`],
  dependeDe: [],
  prioridade: 0,
  ...extra,
})

const conteudo = (objetivo = 'Ver o custo de cada cliente.') => ({
  objetivo,
  entregas: ['Página Custos'],
  foraDoEscopo: [],
  riscos: [],
  criterios: ['Um número por cliente'],
  suposicoes: [],
  estimativa: { etapas: 1, horas: 1, cota: 'baixa' },
  triagem: { risco: 'baixo' },
  reutilizacao: [],
  decisoes: [],
  // com o plano aprovado, o planejador diz onde a mudança entra (aqui sem etapa saindo)
  mudanca: { resumo: 'Ajuste do plano.', etapas: [] },
})

const propor = (etapas: EtapaDoPlano[], objetivo?: string) =>
  proporRevisao({ demandaId, conteudo: conteudo(objetivo), etapas, origem: 'planejador' }, AGORA)

/** Até o M4b o crítico é marcado direto no banco. */
const criticar = (revisaoId: string) =>
  db.revisaoDoPlano.update({
    where: { id: revisaoId },
    data: { estado: 'criticada', critica: { veredito: 'aprovado', achados: [] } },
  })

async function aprovado(etapas: EtapaDoPlano[], objetivo?: string) {
  const r = await propor(etapas, objetivo)
  await criticar(r.revisaoId)
  await aprovarRevisao(admin, { revisaoId: r.revisaoId, hash: r.hash }, AGORA)
  return r
}

describe('revisões do plano (M4a)', () => {
  test('plano do planejador incompleto fica inválido, com os problemas, e não admite nada', async () => {
    const r = await proporRevisao(
      { demandaId, conteudo: { objetivo: 'x' }, etapas: [etapa('a')], origem: 'planejador' },
      AGORA,
    )
    expect(r.estado).toBe('invalida')
    expect(r.problemas.join(' ')).toMatch(/entregas/)
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
  })

  test('sem crítica não aprova; hash diferente não aprova; a versão exata aprova e admite', async () => {
    const r = await propor([etapa('a')])
    expect(r.estado).toBe('validada')
    await expect(aprovarRevisao(admin, { revisaoId: r.revisaoId, hash: r.hash })).rejects.toThrow(
      /ainda não pode/,
    )
    await criticar(r.revisaoId)
    await expect(
      aprovarRevisao(admin, { revisaoId: r.revisaoId, hash: 'f'.repeat(64) }),
    ).rejects.toThrow(/mudou/)
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    await aprovarRevisao(admin, { revisaoId: r.revisaoId, hash: r.hash }, AGORA)
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ etapaChave: 'a' })
  })

  test('aprovar uma versão velha quando já existe outra é recusado', async () => {
    const r1 = await propor([etapa('a')])
    await criticar(r1.revisaoId)
    await propor([etapa('b')])
    await expect(aprovarRevisao(admin, { revisaoId: r1.revisaoId, hash: r1.hash })).rejects.toThrow(
      /versão 2/,
    )
  })

  test('mudança material depois da aprovação para a admissão até a nova aprovação', async () => {
    await aprovado([etapa('a'), etapa('b', { dependeDe: ['a'] })])
    const r2 = await proporRevisao(
      {
        demandaId,
        conteudo: {
          ...conteudo('Outro objetivo.'),
          mudanca: {
            resumo: 'Troca b por c.',
            etapas: [
              { chave: 'b', efeito: 'sai' },
              { chave: 'c', efeito: 'nova' },
            ],
          },
        },
        etapas: [etapa('a'), etapa('c')],
        origem: 'planejador',
      },
      AGORA,
    )
    expect(r2.estado).toBe('validada')
    expect(r2.mudancas).toEqual(expect.arrayContaining(['objetivo', 'etapa c nova']))
    expect(await pegarTarefa(w1, AGORA)).toBeNull()

    await criticar(r2.revisaoId)
    await aprovarRevisao(admin, { revisaoId: r2.revisaoId, hash: r2.hash }, AGORA)
    const b = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'b' } })
    expect(b).toMatchObject({ estado: 'cancelada' })
    expect(await pegarTarefa(w1, AGORA)).not.toBeNull()
  })

  test('ajuste não material herda a aprovação e mantém a mesma etapa (com a execução em curso)', async () => {
    const r1 = await aprovado([etapa('a'), etapa('b')])
    const t = await pegarTarefa(w1, AGORA)
    const emCurso = await db.etapaOperacional.findUniqueOrThrow({ where: { id: t!.etapaId } })

    // a revisão ampliou o alcance desta etapa: a versão nova do plano não desfaz
    await db.eventoOperacional.create({
      data: {
        idExterno: `gate:${emCurso.id}:sha:corrigir:1`,
        entidade: 'etapa',
        entidadeId: emCurso.id,
        tipo: 'gate_corrigir',
        origem: 'flow',
        dados: { alcanceAmpliado: ['src/fora/pedido.ts'] },
        em: AGORA,
      },
    })

    const r2 = await propor([
      etapa('a', { instrucoes: 'Faça a com cuidado.' }),
      etapa('b', { instrucoes: 'Faça b com cuidado.' }),
    ])
    expect(r2.estado).toBe('aprovada')
    const rev2 = await db.revisaoDoPlano.findUniqueOrThrow({ where: { id: r2.revisaoId } })
    expect(rev2).toMatchObject({ aprovacaoHerdadaDe: r1.revisaoId, aprovadaPorId: admin.usuarioId })

    const mesma = await db.etapaOperacional.findUniqueOrThrow({ where: { id: emCurso.id } })
    expect(mesma).toMatchObject({ revisaoId: r2.revisaoId, estado: 'executando' })
    expect(mesma.instrucoes).toMatch(/com cuidado/)
    expect(mesma.arquivos).toEqual([...emCurso.arquivos, 'src/fora/pedido.ts'])
    expect(
      await receberResultado(
        w1,
        {
          idExterno: 'fim-1',
          execucaoId: t!.execucaoId,
          geracao: t!.geracao,
          resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/5' },
        },
        AGORA,
      ),
    ).toBe('aplicado')
  })

  test('campos fora da definição (estado, PR) são descartados antes de gravar', async () => {
    const r = await proporRevisao(
      {
        demandaId,
        conteudo: conteudo(),
        etapas: [{ ...etapa('a'), estado: 'concluida', prUrl: 'https://github.com/o/r/pull/9' }],
        origem: 'planejador',
      },
      AGORA,
    )
    await criticar(r.revisaoId)
    await aprovarRevisao(admin, { revisaoId: r.revisaoId, hash: r.hash }, AGORA)
    const a = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(a).toMatchObject({ estado: 'pendente', prUrl: null })
  })

  test('etapas malformadas viram plano inválido, sem erro', async () => {
    const r = await proporRevisao(
      { demandaId, conteudo: conteudo(), etapas: [{ chave: 1 }], origem: 'planejador' },
      AGORA,
    )
    expect(r).toMatchObject({ estado: 'invalida' })
  })

  test('o script do dono continua registrando plano aprovado sem crítica', async () => {
    const { revisaoId } = await registrarPlanoAprovado(admin, {
      demandaId,
      conteudo: { objetivo: 'solto' },
      etapas: [etapa('a')],
    })
    const rev = await db.revisaoDoPlano.findUniqueOrThrow({ where: { id: revisaoId } })
    expect(rev.estado).toBe('aprovada')
    expect(await pegarTarefa(w1, AGORA)).not.toBeNull()
  })
})
