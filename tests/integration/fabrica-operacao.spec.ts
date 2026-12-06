import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { resolvidosSozinhosHoje } from '@/modules/decidir/queries'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  pedirTarefa,
  receberResultadoDoWorker,
  receberSinal,
} from '@/modules/fabrica-operacao/recepcao'
import { obterPainelDeOperacao } from '@/modules/fabrica-operacao/queries'
import { DURACAO_DA_RESERVA_MS } from '@/modules/fabrica-operacao/reserva'
import {
  autenticarWorker,
  cancelarEtapasDeDemandasEncerradas,
  criarWorker,
  pegarTarefa,
  receberResultado,
  registrarPlanoAprovado,
  revogarWorker,
  sinalizar,
  type EtapaDoPlano,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-27T15:00:00.000Z')
const depois = (ms: number) => new Date(AGORA.getTime() + ms)
const MIN = 60_000

let admin: Sujeito
let demandaId: string
let repositorioId: string
let w1: string
let w2: string
let token1: string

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
  token1 = criado1.token
  w2 = (await criarWorker(admin, 'oficina-2')).id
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

async function plano(etapas: EtapaDoPlano[]) {
  return registrarPlanoAprovado(admin, { demandaId, conteudo: { objetivo: 'teste' }, etapas })
}

const estadoDa = async (chave: string) =>
  (await db.etapaOperacional.findFirstOrThrow({ where: { chave } })).estado

describe('workers', () => {
  test('token autentica; revogado deixa de autenticar', async () => {
    expect(await autenticarWorker(`Bearer ${token1}`)).toEqual({ id: w1 })
    expect(await autenticarWorker('Bearer fw_errado')).toBeNull()
    expect(await autenticarWorker(null)).toBeNull()
    await revogarWorker(admin, w1)
    expect(await autenticarWorker(`Bearer ${token1}`)).toBeNull()
  })
})

describe('plano aprovado', () => {
  test('cria revisão aprovada com hash, etapas e marca a demanda como v2', async () => {
    const { revisaoId } = await plano([etapa('a'), etapa('b', { dependeDe: ['a'] })])
    const revisao = await db.revisaoDoPlano.findUniqueOrThrow({ where: { id: revisaoId } })
    expect(revisao).toMatchObject({ numero: 1, aprovadaPorId: admin.usuarioId })
    expect(revisao.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await db.etapaOperacional.count({ where: { revisaoId } })).toBe(2)
    expect((await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).motor).toBe('v2')
  })

  test('implementação sem instruções é recusada', async () => {
    await expect(plano([etapa('a', { instrucoes: '  ' })])).rejects.toThrow(/instruções/)
  })

  test('dependência inexistente é recusada', async () => {
    await expect(plano([etapa('a', { dependeDe: ['fantasma'] })])).rejects.toThrow(/fantasma/)
  })

  test('revisão sem aprovação não oferece trabalho', async () => {
    await plano([etapa('a')])
    await db.revisaoDoPlano.updateMany({ data: { aprovadaEm: null, aprovadaPorId: null } })
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
  })
})

describe('pegarTarefa', () => {
  test('entrega a etapa elegível com reserva e geração 1', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({
      tipo: 'executar',
      geracao: 1,
      papel: 'engenheiro',
      etapaChave: 'a',
      tipoDaEtapa: 'implementacao',
      instrucoes: 'Faça a.',
      repo: 'exemplo/flow',
      prUrl: null,
      expiraEm: depois(DURACAO_DA_RESERVA_MS).toISOString(),
    })
    expect(await estadoDa('a')).toBe('executando')
    expect(await pegarTarefa(w2, AGORA)).toBeNull()
  })

  test('dois workers ao mesmo tempo nunca levam a mesma etapa', async () => {
    await plano([etapa('a')])
    const [x, y] = await Promise.all([pegarTarefa(w1, AGORA), pegarTarefa(w2, AGORA)])
    expect([x, y].filter((t) => t !== null)).toHaveLength(1)
    expect(await db.execucaoOperacional.count()).toBe(1)
  })

  test('dependente só sai depois de a dependência terminar', async () => {
    await plano([etapa('a', { tipo: 'leitura' }), etapa('b', { dependeDe: ['a'] })])
    const t = await pegarTarefa(w1, AGORA)
    expect(await pegarTarefa(w2, AGORA)).toBeNull()
    await receberResultado(
      w1,
      { idExterno: 'r1', execucaoId: t!.execucaoId, geracao: 1, resultado: { tipo: 'sem_pr' } },
      AGORA,
    )
    expect(await estadoDa('a')).toBe('concluida')
    expect((await pegarTarefa(w2, AGORA))?.etapaId).toBe(
      (await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'b' } })).id,
    )
  })

  test('colisão de arquivos com etapa em execução segura a candidata', async () => {
    await plano([etapa('a', { arquivos: ['src/**'] }), etapa('b', { arquivos: ['src/b.ts'] })])
    expect(await pegarTarefa(w1, AGORA)).not.toBeNull()
    expect(await pegarTarefa(w2, AGORA)).toBeNull()
  })

  test('etapa em recuo não é oferecida antes da hora', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    await receberResultado(
      w1,
      {
        idExterno: 'r1',
        execucaoId: t!.execucaoId,
        geracao: 1,
        resultado: { tipo: 'falha_tecnica', motivo: 'rede' },
      },
      AGORA,
    )
    expect(await pegarTarefa(w1, depois(4 * MIN))).toBeNull()
    expect(await pegarTarefa(w1, depois(5 * MIN))).toMatchObject({ tipo: 'executar' })
  })

  test('worker pausado não recebe tarefa', async () => {
    await plano([etapa('a')])
    await db.workerDaFabrica.update({ where: { id: w1 }, data: { pausado: true } })
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
  })
})

describe('reserva vencida', () => {
  test('outro worker recebe a mesma execução para reconciliar; o envio antigo é obsoleto', async () => {
    await plano([etapa('a')])
    const t1 = await pegarTarefa(w1, AGORA)
    const tarde = depois(DURACAO_DA_RESERVA_MS + 1)
    const t2 = await pegarTarefa(w2, tarde)
    expect(t2).toMatchObject({ tipo: 'reconciliar', execucaoId: t1!.execucaoId, geracao: 2 })
    expect(await sinalizar(w1, t1!.execucaoId, 1, tarde)).toBe('obsoleto')
    expect(
      await receberResultado(
        w1,
        {
          idExterno: 'velho',
          execucaoId: t1!.execucaoId,
          geracao: 1,
          resultado: { tipo: 'sem_pr' },
        },
        tarde,
      ),
    ).toBe('obsoleto')
    expect(await estadoDa('a')).toBe('executando')
  })

  test('sinal renova a reserva e impede a reatribuição', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(await sinalizar(w1, t!.execucaoId, 1, depois(60_000))).toBe('renovado')
    expect(await pegarTarefa(w2, depois(DURACAO_DA_RESERVA_MS + 1))).toBeNull()
  })
})

describe('receberResultado', () => {
  test('PR aberto vai aos gates e libera a vaga', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    const envio = {
      idExterno: 'r1',
      execucaoId: t!.execucaoId,
      geracao: 1,
      resultado: { tipo: 'pr_aberto' as const, prUrl: 'https://github.com/exemplo/flow/pull/7' },
    }
    expect(await receberResultado(w1, envio, AGORA)).toBe('aplicado')
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e).toMatchObject({ estado: 'aguardando_gates', prUrl: envio.resultado.prUrl })
    const ex = await db.execucaoOperacional.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(ex.encerradaEm).not.toBeNull()
  })

  test('mesmo idExterno e conteúdo é repetido; conteúdo diferente é conflito', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    const base = { idExterno: 'r1', execucaoId: t!.execucaoId, geracao: 1 }
    const falha = { tipo: 'falha_tecnica' as const, motivo: 'rede' }
    expect(await receberResultado(w1, { ...base, resultado: falha }, AGORA)).toBe('aplicado')
    expect(await receberResultado(w1, { ...base, resultado: falha }, AGORA)).toBe('repetido')
    expect(await receberResultado(w1, { ...base, resultado: { tipo: 'sem_pr' } }, AGORA)).toBe(
      'conflito',
    )
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e.falhasTecnicas).toBe(1)
    expect(await db.eventoOperacional.count()).toBe(1)
  })

  test('resultado incerto mantém a execução aberta para reconciliar', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    await receberResultado(
      w1,
      { idExterno: 'r1', execucaoId: t!.execucaoId, geracao: 1, resultado: { tipo: 'incerto' } },
      AGORA,
    )
    const ex = await db.execucaoOperacional.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(ex.encerradaEm).toBeNull()
    expect(await estadoDa('a')).toBe('executando')
  })

  test('sem_pr com checagem vermelha: guarda o porquê e a próxima execução o recebe com os arquivos', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).toMatchObject({ arquivos: ['src/a/**'], correcao: null })
    const resultado = {
      tipo: 'sem_pr' as const,
      motivo: 'checagem_vermelha' as const,
      resumo: 'src/a/x.ts: erro de tipo',
    }
    expect(
      await receberResultado(
        w1,
        { idExterno: 'r1', execucaoId: t!.execucaoId, geracao: 1, resultado },
        AGORA,
      ),
    ).toBe('aplicado')
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e).toMatchObject({ estado: 'pendente', falhasTecnicas: 1 })
    expect(e.motivo).toBe('a checagem rápida ficou vermelha: src/a/x.ts: erro de tipo')
    expect(e.pedidoDeCorrecao).toContain('A última tentativa não chegou ao PR')
    const ex = await db.execucaoOperacional.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(ex.resultado).toMatchObject(resultado)
    const segunda = await pegarTarefa(w1, depois(120 * MIN))
    expect(segunda).toMatchObject({ etapaChave: 'a', arquivos: ['src/a/**'] })
    expect(segunda!.correcao).toContain('src/a/x.ts: erro de tipo')
  })

  test('sem_pr sem motivo (worker antigo) não deixa pedido', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    await receberResultado(
      w1,
      { idExterno: 'r1', execucaoId: t!.execucaoId, geracao: 1, resultado: { tipo: 'sem_pr' } },
      AGORA,
    )
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e).toMatchObject({ motivo: 'execução terminou sem PR', pedidoDeCorrecao: null })
  })

  test('outro worker não pode enviar resultado da execução', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(
      await receberResultado(
        w2,
        { idExterno: 'r1', execucaoId: t!.execucaoId, geracao: 1, resultado: { tipo: 'sem_pr' } },
        AGORA,
      ),
    ).toBe('obsoleto')
  })
})

describe('recepção HTTP do worker', () => {
  const entrada = (corpo: unknown, o: { auth?: string | null; tipo?: string } = {}) => {
    const texto = typeof corpo === 'string' ? corpo : JSON.stringify(corpo)
    return {
      authorization: o.auth === undefined ? `Bearer ${token1}` : o.auth,
      contentType: o.tipo ?? 'application/json',
      contentLength: String(Buffer.byteLength(texto)),
      corpo: async () => texto,
    }
  }

  test('sem token é 401; sem trabalho devolve tarefa nula', async () => {
    expect((await pedirTarefa(null, AGORA)).status).toBe(401)
    expect(await pedirTarefa(`Bearer ${token1}`, AGORA)).toEqual({
      status: 200,
      corpo: { tarefa: null },
    })
  })

  test('fluxo completo: pede, sinaliza, envia; reenvio é repetido', async () => {
    await plano([etapa('a')])
    const { corpo } = await pedirTarefa(`Bearer ${token1}`, AGORA)
    const tarefa = (corpo as { tarefa: { execucaoId: string } }).tarefa
    expect((await receberSinal(tarefa.execucaoId, entrada({ geracao: 1 }), AGORA)).status).toBe(200)
    const envio = {
      idExterno: 'r1',
      geracao: 1,
      resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/7' },
    }
    expect(await receberResultadoDoWorker(tarefa.execucaoId, entrada(envio), AGORA)).toEqual({
      status: 200,
      corpo: { resultado: 'aplicado' },
    })
    expect(await receberResultadoDoWorker(tarefa.execucaoId, entrada(envio), AGORA)).toEqual({
      status: 200,
      corpo: { resultado: 'repetido' },
    })
    const conflito = { ...envio, resultado: { tipo: 'sem_pr' } }
    expect(
      (await receberResultadoDoWorker(tarefa.execucaoId, entrada(conflito), AGORA)).status,
    ).toBe(409)
    // a execução encerrou: o sinal agora é obsoleto e o worker deve parar
    expect((await receberSinal(tarefa.execucaoId, entrada({ geracao: 1 }), AGORA)).status).toBe(409)
  })

  test.each([
    ['não é JSON', '{', 'application/json', 422],
    [
      'tipo desconhecido',
      { idExterno: 'x', geracao: 1, resultado: { tipo: 'talvez' } },
      'application/json',
      422,
    ],
    [
      'geração zero',
      { idExterno: 'x', geracao: 0, resultado: { tipo: 'sem_pr' } },
      'application/json',
      422,
    ],
    [
      'campo a mais',
      { idExterno: 'x', geracao: 1, resultado: { tipo: 'sem_pr', x: 1 } },
      'application/json',
      422,
    ],
    [
      'shaBase inválido',
      {
        idExterno: 'x',
        geracao: 1,
        resultado: { tipo: 'verificacao', sha: 'a'.repeat(40), codigo: 0, shaBase: 'curto' },
      },
      'application/json',
      422,
    ],
    [
      'motivo do sem_pr fora da lista',
      { idExterno: 'x', geracao: 1, resultado: { tipo: 'sem_pr', motivo: 'outro' } },
      'application/json',
      422,
    ],
    [
      'content-type errado',
      { idExterno: 'x', geracao: 1, resultado: { tipo: 'sem_pr' } },
      'text/plain',
      415,
    ],
  ])('%s é recusado', async (_, corpo, tipo, status) => {
    const id = '11111111-1111-4111-8111-111111111111'
    expect((await receberResultadoDoWorker(id, entrada(corpo, { tipo }), AGORA)).status).toBe(
      status,
    )
  })

  test('id que não é UUID é 404; token de fonte (ff_) não serve', async () => {
    const ok = { idExterno: 'x', geracao: 1, resultado: { tipo: 'sem_pr' } }
    expect((await receberResultadoDoWorker('abc', entrada(ok), AGORA)).status).toBe(404)
    expect(
      (await receberResultadoDoWorker('abc', entrada(ok, { auth: 'Bearer ff_qualquer' }), AGORA))
        .status,
    ).toBe(401)
  })
})

describe('achados da revisão independente', () => {
  test('execução encerrada com reserva vencida nunca é reatribuída', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    await db.execucaoOperacional.update({
      where: { id: t!.execucaoId },
      data: { encerradaEm: AGORA, reservaExpiraEm: AGORA },
    })
    expect(await pegarTarefa(w2, depois(DURACAO_DA_RESERVA_MS + 1))).toBeNull()
  })

  test('etapa de revisão superada que ainda ocupa arquivos segura a nova revisão', async () => {
    await plano([etapa('a', { arquivos: ['src/x/**'] })])
    expect(await pegarTarefa(w1, AGORA)).not.toBeNull()
    await plano([etapa('b', { arquivos: ['src/x/y.ts'] })])
    expect(await pegarTarefa(w2, AGORA)).toBeNull()
  })

  test('reenvio simultâneo do mesmo resultado: um aplicado e um repetido', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    const envio = {
      idExterno: 'r1',
      execucaoId: t!.execucaoId,
      geracao: 1,
      resultado: { tipo: 'incerto' as const },
    }
    const r = await Promise.all([
      receberResultado(w1, envio, AGORA),
      receberResultado(w1, envio, AGORA),
    ])
    expect([...r].sort()).toEqual(['aplicado', 'repetido'])
  })

  test('plano com ciclo é recusado', async () => {
    await expect(
      plano([etapa('a', { dependeDe: ['b'] }), etapa('b', { dependeDe: ['a'] })]),
    ).rejects.toThrow(/ciclo/)
  })

  test('repositório de outro projeto é recusado', async () => {
    const outro = await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9102),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/outro',
        urlHtml: 'https://github.com/exemplo/outro',
        privado: false,
        catalogadoEm: AGORA,
      } as never,
    })
    await expect(plano([etapa('a', { repositorioId: outro.id })])).rejects.toThrow(/repositório/)
  })

  test('reconciliação que nunca termina bloqueia a etapa', async () => {
    await plano([etapa('a')])
    let instante = AGORA
    let t = await pegarTarefa(w1, instante)
    for (let i = 0; i < 10 && t !== null; i++) {
      instante = new Date(instante.getTime() + DURACAO_DA_RESERVA_MS + 1)
      t = await pegarTarefa(i % 2 ? w1 : w2, instante)
    }
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e.estado).toBe('bloqueada')
    expect(e.motivo).toMatch(/reconcilia/)
    expect(await db.execucaoOperacional.count({ where: { encerradaEm: null } })).toBe(0)
  })

  test('prUrl que não é PR do GitHub é recusado na recepção', async () => {
    const corpo = JSON.stringify({
      idExterno: 'x',
      geracao: 1,
      resultado: { tipo: 'pr_aberto', prUrl: 'javascript:alert(1)' },
    })
    const r = await receberResultadoDoWorker(
      '11111111-1111-4111-8111-111111111111',
      {
        authorization: `Bearer ${token1}`,
        contentType: 'application/json',
        contentLength: String(corpo.length),
        corpo: async () => corpo,
      },
      AGORA,
    )
    expect(r.status).toBe(422)
  })
})

describe('painel da operação', () => {
  test('reflete a etapa em execução e a máquina ocupada', async () => {
    await plano([
      etapa('a', { papel: 'revisor', tipo: 'leitura' }),
      etapa('b', { dependeDe: ['a'] }),
    ])
    await pegarTarefa(w1, AGORA)
    const p = await obterPainelDeOperacao(admin, depois(6 * MIN))
    expect(p.situacao.tipo).toBe('andando')
    expect(p.emAndamento[0]).toMatchObject({
      titulo: 'Piloto',
      cor: 'conferindo',
      agora: { texto: 'Revisor conferindo o código', desde: 'há 6 min' },
    })
    expect(p.maquinas.find((m) => m.nome === 'oficina-1')).toMatchObject({
      estado: 'sem_sinal',
    })
  })

  test('sem permissão é recusado', async () => {
    await expect(
      obterPainelDeOperacao({ usuarioId: admin.usuarioId, papeis: [] }, AGORA),
    ).rejects.toThrow()
  })
})

describe('gates do PR', () => {
  const SHA = 'a'.repeat(40)
  const OUTRO = 'b'.repeat(40)

  async function emGates(sha: string | null = SHA) {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    await receberResultado(
      w1,
      {
        idExterno: 'pr',
        execucaoId: t!.execucaoId,
        geracao: 1,
        resultado: { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/7' },
      },
      AGORA,
    )
    await db.etapaOperacional.updateMany({ data: { headSha: sha } })
    return (await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })).id
  }

  const enviar = (t: { execucaoId: string }, resultado: never, id = 'g1', quando = AGORA) =>
    receberResultado(w1, { idExterno: id, execucaoId: t.execucaoId, geracao: 1, resultado }, quando)

  test('a verificação guarda o main usado (shaBase)', async () => {
    const id = await emGates()
    const v = await pegarTarefa(w1, AGORA)
    const base = 'c'.repeat(40)
    await enviar(v!, { tipo: 'verificacao', sha: SHA, codigo: 0, shaBase: base } as never)
    const ev = await db.evidenciaDaEtapa.findFirstOrThrow({
      where: { etapaId: id, tipo: 'verificacao' },
    })
    expect(ev.dados).toEqual({ codigo: 0, shaBase: base })
  })

  test('sem head não oferece gate', async () => {
    await emGates(null)
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
  })

  test('verifica primeiro, revisa depois, e a etapa não muda de estado', async () => {
    await emGates()
    const v = await pegarTarefa(w1, AGORA)
    expect(v).toMatchObject({
      finalidade: 'verificar',
      sha: SHA,
      verificacao: 'pnpm test',
      papel: 'verificador',
    })
    expect(await enviar(v!, { tipo: 'verificacao', sha: SHA, codigo: 0 } as never)).toBe('aplicado')
    expect(await estadoDa('a')).toBe('aguardando_gates')
    const r = await pegarTarefa(w1, AGORA)
    expect(r).toMatchObject({ finalidade: 'revisar', sha: SHA, papel: 'revisor' })
    await enviar(
      r!,
      { tipo: 'revisao', sha: SHA, veredito: { resultado: 'aprovado', achados: [] } } as never,
      'g2',
    )
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    const ev = await db.evidenciaDaEtapa.findMany({ orderBy: { criadaEm: 'asc' } })
    expect(ev.map((e) => [e.tipo, e.sha])).toEqual([
      ['verificacao', SHA],
      ['revisao', SHA],
    ])
    expect(ev[1]!.dados).toEqual({ resultado: 'aprovado', achados: [] })
  })

  test('verificação vermelha não pede revisão', async () => {
    await emGates()
    const v = await pegarTarefa(w1, AGORA)
    await enviar(v!, { tipo: 'verificacao', sha: SHA, codigo: 1 } as never)
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
  })

  test('verificação vermelha pela rede guarda o fim da saída; texto sujo ou longo é recusado', async () => {
    await emGates()
    const v = await pegarTarefa(w1, AGORA)
    const pelaRede = (resultado: object, idExterno: string) => {
      const texto = JSON.stringify({ idExterno, geracao: 1, resultado })
      return receberResultadoDoWorker(
        v!.execucaoId,
        {
          authorization: `Bearer ${token1}`,
          contentType: 'application/json',
          contentLength: String(Buffer.byteLength(texto)),
          corpo: async () => texto,
        },
        AGORA,
      )
    }
    const base = { tipo: 'verificacao', sha: SHA, codigo: 1 }
    expect((await pelaRede({ ...base, saida: 'erro\u0000' }, 'v0')).status).toBe(422)
    expect((await pelaRede({ ...base, saida: 'x'.repeat(4001) }, 'v1')).status).toBe(422)
    const saida = 'FAIL nomeAntigo ainda aparece em src/a.ts\n\tlinha 3'
    expect(await pelaRede({ ...base, saida }, 'v2')).toEqual({
      status: 200,
      corpo: { resultado: 'aplicado' },
    })
    const ev = await db.evidenciaDaEtapa.findFirstOrThrow()
    expect(ev.dados).toEqual({ codigo: 1, saida })
  })

  test('evidência de outro SHA não vale e conta como falha', async () => {
    await emGates()
    const v = await pegarTarefa(w1, AGORA)
    await enviar(v!, { tipo: 'verificacao', sha: OUTRO, codigo: 0 } as never)
    expect(await db.evidenciaDaEtapa.count()).toBe(0)
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e.proximaTentativaEm).toEqual(depois(5 * MIN))
  })

  test('falha técnica no gate recua; na 3ª bloqueia', async () => {
    await emGates()
    let quando = AGORA
    for (let i = 1; i <= 3; i++) {
      const v = await pegarTarefa(w1, quando)
      expect(v).toMatchObject({ finalidade: 'verificar' })
      await enviar(v!, { tipo: 'falha_tecnica', motivo: 'docker caiu' } as never, `f${i}`, quando)
      quando = depois(i * 60 * MIN)
    }
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e.estado).toBe('bloqueada')
    expect(e.motivo).toMatch(/verificação falhou 3 vezes/)
  })

  test('falha de ambiente no gate trava só no teto de segurança; a verificação boa zera a sequência', async () => {
    await emGates()
    let quando = AGORA
    const falhar = async (i: number) => {
      const v = await pegarTarefa(w1, quando)
      expect(v).toMatchObject({ finalidade: 'verificar' })
      const motivo = 'verificador: o docker não respondeu'
      await enviar(v!, { tipo: 'falha_tecnica', motivo } as never, `s${i}`, quando)
      quando = depois(i * 120 * MIN)
    }
    for (let i = 1; i <= 3; i++) await falhar(i)
    const v = await pegarTarefa(w1, quando)
    await enviar(v!, { tipo: 'verificacao', sha: SHA, codigo: 0 } as never, 'ok', quando)
    expect(
      (await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })).falhasDeAmbiente,
    ).toBe(0)
    await db.evidenciaDaEtapa.deleteMany()
    for (let i = 4; i <= 13; i++) await falhar(i)
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e).toMatchObject({ estado: 'bloqueada', falhasDeAmbiente: 10 })
    expect(e.motivo).toMatch(/^a máquina falhou 10 vezes seguidas na verificação: verificador:/)
  })

  test('head novo pede verificação nova', async () => {
    await emGates()
    const v = await pegarTarefa(w1, AGORA)
    await enviar(v!, { tipo: 'verificacao', sha: SHA, codigo: 0 } as never)
    await db.etapaOperacional.updateMany({ data: { headSha: OUTRO } })
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ finalidade: 'verificar', sha: OUTRO })
  })

  test('correção leva os motivos do gate', async () => {
    const id = await emGates()
    await db.etapaOperacional.update({
      where: { id },
      data: {
        estado: 'pendente',
        correcoes: 1,
        motivo: 'CI vermelho',
        pedidoDeCorrecao: 'CI vermelho',
        headSha: null,
      },
    })
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({
      finalidade: 'executar',
      correcao: 'CI vermelho',
      prUrl: 'https://github.com/exemplo/flow/pull/7',
    })
  })

  test('resultado de gate atrasado não mexe numa etapa que já saiu dos gates', async () => {
    const id = await emGates()
    const v = await pegarTarefa(w1, AGORA)
    await db.etapaOperacional.update({ where: { id }, data: { estado: 'mergeada' } })
    for (let i = 1; i <= 3; i++) {
      await db.execucaoOperacional.updateMany({
        where: { id: v!.execucaoId },
        data: { encerradaEm: null },
      })
      await enviar(v!, { tipo: 'falha_tecnica', motivo: 'docker' } as never, `x${i}`)
    }
    expect(await db.etapaOperacional.findUniqueOrThrow({ where: { id } })).toMatchObject({
      estado: 'mergeada',
      motivo: null,
    })
  })

  test('head mudou durante o gate não conta como falha e espera 1 min', async () => {
    await emGates()
    const v = await pegarTarefa(w1, AGORA)
    await enviar(v!, { tipo: 'cancelada' } as never)
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e.proximaTentativaEm).toEqual(depois(1 * MIN))
    expect(await pegarTarefa(w1, depois(1 * MIN))).toMatchObject({ finalidade: 'verificar' })
  })

  test('evidência de outro SHA conta como falha e não recua para sempre', async () => {
    await emGates()
    let quando = AGORA
    for (let i = 1; i <= 3; i++) {
      const v = await pegarTarefa(w1, quando)
      await enviar(v!, { tipo: 'verificacao', sha: OUTRO, codigo: 0 } as never, `o${i}`, quando)
      quando = depois(i * 60 * MIN)
    }
    expect((await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })).estado).toBe(
      'bloqueada',
    )
  })

  test('a instrução do dono ao retomar vai ao agente mesmo sem PR nem correção (D6)', async () => {
    await plano([etapa('a')])
    const pedido = 'Instrução do dono ao retomar: use o campo novo'
    await db.etapaOperacional.updateMany({ data: { pedidoDeCorrecao: pedido } })
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ finalidade: 'executar', correcao: pedido })
  })

  test('a correção vem do pedido guardado, não do último motivo', async () => {
    const id = await emGates()
    await db.etapaOperacional.update({
      where: { id },
      data: {
        estado: 'pendente',
        correcoes: 1,
        motivo: 'execução terminou sem PR',
        pedidoDeCorrecao: 'CI vermelho',
        headSha: null,
      },
    })
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ correcao: 'CI vermelho' })
  })

  test('verificação que estoura o tempo é da máquina: verifica de novo, sem correção e sem travar', async () => {
    await emGates()
    let quando = AGORA
    const esperas = [5, 15, 30, 60, 60]
    for (let i = 1; i <= 5; i++) {
      const v = await pegarTarefa(w1, quando)
      expect(v).toMatchObject({ finalidade: 'verificar', sha: SHA })
      const tempo = {
        tipo: 'verificacao',
        sha: SHA,
        codigo: 124,
        saida: 'tempo esgotado após 1800 s',
      }
      await enviar(v!, tempo as never, `t${i}`, quando)
      expect(await db.evidenciaDaEtapa.count()).toBe(0)
      const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
      expect(e.proximaTentativaEm).toEqual(new Date(quando.getTime() + esperas[i - 1]! * MIN))
      quando = e.proximaTentativaEm!
    }
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e).toMatchObject({ estado: 'aguardando_gates', correcoes: 0, falhasDeAmbiente: 5 })
    expect(e.motivo).toMatch(/^esperando a máquina: a verificação estourou o tempo/)
  })

  test('falha do verificador no gate nunca trava a etapa', async () => {
    await emGates()
    let quando = AGORA
    for (let i = 1; i <= 5; i++) {
      const v = await pegarTarefa(w1, quando)
      expect(v).toMatchObject({ finalidade: 'verificar' })
      const motivo = 'verificador: o docker não respondeu'
      await enviar(v!, { tipo: 'falha_tecnica', motivo } as never, `d${i}`, quando)
      quando = depois(i * 120 * MIN)
    }
    const e = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    expect(e).toMatchObject({ estado: 'aguardando_gates', falhasDeAmbiente: 5 })
  })

  test('correção que não muda nada depois de verificação vermelha verifica de novo o mesmo SHA', async () => {
    const id = await emGates()
    const v = await pegarTarefa(w1, AGORA)
    await enviar(v!, { tipo: 'verificacao', sha: SHA, codigo: 1, saida: 'FAIL' } as never)
    // o avaliador pediu a correção (o head fica gravado)
    await db.etapaOperacional.update({
      where: { id },
      data: { estado: 'pendente', correcoes: 1, motivo: 'verificação falhou (código 1)' },
    })
    const c = await pegarTarefa(w1, AGORA)
    expect(c).toMatchObject({ finalidade: 'executar' })
    expect(await enviar(c!, { tipo: 'sem_pr' } as never, 'c1')).toBe('aplicado')
    expect(await estadoDa('a')).toBe('aguardando_gates')
    expect(await db.evidenciaDaEtapa.count({ where: { tipo: 'verificacao' } })).toBe(0)
    expect(await pegarTarefa(w1, AGORA)).toMatchObject({ finalidade: 'verificar', sha: SHA })
  })

  test('correção que não muda nada depois da revisão mantém a verificação verde', async () => {
    const id = await emGates()
    await db.evidenciaDaEtapa.createMany({
      data: [
        { etapaId: id, tipo: 'verificacao', sha: SHA, dados: { codigo: 0 } },
        { etapaId: id, tipo: 'revisao', sha: SHA, dados: { resultado: 'correcoes', achados: [] } },
      ],
    })
    await db.etapaOperacional.update({
      where: { id },
      data: { estado: 'pendente', correcoes: 1, motivo: 'revisão pediu correções' },
    })
    const c = await pegarTarefa(w1, AGORA)
    await enviar(c!, { tipo: 'sem_pr' } as never, 'c1')
    expect(await estadoDa('a')).toBe('aguardando_gates')
    expect(await db.evidenciaDaEtapa.count()).toBe(2)
  })

  test('implementação sem verificação é recusada no plano', async () => {
    await expect(plano([etapa('z', { verificacao: '' })])).rejects.toThrow(/verificação/)
  })
})

describe('resolvidos sozinhos hoje (D9)', () => {
  test('conta a etapa em que a falha da máquina de hoje foi seguida de um sucesso', async () => {
    await plano([etapa('a'), etapa('b'), etapa('c')])
    const ids = Object.fromEntries(
      (await db.etapaOperacional.findMany({ select: { id: true, chave: true } })).map((e) => [
        e.chave,
        e.id,
      ]),
    )
    const agora = new Date()
    const antes = (min: number) => new Date(agora.getTime() - min * 60_000)
    const execucao = (etapaId: string, tentativa: number, resultado: object, encerradaEm: Date) =>
      db.execucaoOperacional.create({
        data: { etapaId, tentativa, papel: 'engenheiro', resultado, encerradaEm },
      })
    const maquina = { tipo: 'falha_tecnica', motivo: 'o docker não respondeu a tempo (run)' }
    await execucao(ids.a!, 1, maquina, antes(3))
    await execucao(
      ids.a!,
      2,
      { tipo: 'pr_aberto', prUrl: 'https://github.com/exemplo/flow/pull/1' },
      antes(2),
    )
    // ainda esperando a máquina
    await execucao(ids.b!, 1, maquina, antes(2))
    // a falha de ontem não conta; depois dela veio código
    await execucao(ids.c!, 1, maquina, new Date(agora.getTime() - 2 * 86_400_000))
    await execucao(ids.c!, 2, { tipo: 'sem_pr' }, antes(1))
    expect(await resolvidosSozinhosHoje(agora)).toBe(1)
  })
})

describe('demanda encerrada para as etapas', () => {
  test('o worker não pega etapa de demanda encerrada e o ciclo cancela as abertas', async () => {
    await plano([etapa('a'), etapa('b')])
    await db.demanda.update({ where: { id: demandaId }, data: { encerrada: 'descartada' } })
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    expect(await cancelarEtapasDeDemandasEncerradas()).toBe(2)
    const estados = (await db.etapaOperacional.findMany({ orderBy: { chave: 'asc' } })).map((e) => [
      e.chave,
      e.estado,
      e.motivo,
    ])
    expect(estados).toEqual([
      ['a', 'cancelada', 'demanda encerrada'],
      ['b', 'cancelada', 'demanda encerrada'],
    ])
    expect(await cancelarEtapasDeDemandasEncerradas()).toBe(0)
  })

  test('etapa executando só é cancelada depois que a execução termina', async () => {
    await plano([etapa('a')])
    const t = await pegarTarefa(w1, AGORA)
    expect(t).not.toBeNull()
    await db.demanda.update({ where: { id: demandaId }, data: { encerrada: 'descartada' } })
    expect(await cancelarEtapasDeDemandasEncerradas()).toBe(0)
    expect(await estadoDa('a')).toBe('executando')
  })

  test('gate de demanda encerrada não é oferecido e o item da fila sai', async () => {
    await plano([etapa('a')])
    const linha = await db.etapaOperacional.findFirstOrThrow({ where: { chave: 'a' } })
    await db.etapaOperacional.update({
      where: { id: linha.id },
      data: {
        estado: 'aguardando_gates',
        prUrl: 'https://github.com/exemplo/flow/pull/7',
        headSha: 'a'.repeat(40),
      },
    })
    const item = await db.itemDaFila.create({
      data: {
        repositorioId: linha.repositorioId,
        prNumero: 7,
        prUrl: 'https://github.com/exemplo/flow/pull/7',
        etapaId: linha.id,
        headSha: 'a'.repeat(40),
        estado: 'na_vez',
      },
    })
    await db.demanda.update({ where: { id: demandaId }, data: { encerrada: 'descartada' } })
    expect(await pegarTarefa(w1, AGORA)).toBeNull()
    await cancelarEtapasDeDemandasEncerradas()
    expect(await db.itemDaFila.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({
      estado: 'cancelado',
      motivo: 'demanda encerrada',
    })
  })

  test('demanda aberta não é tocada', async () => {
    await plano([etapa('a')])
    expect(await cancelarEtapasDeDemandasEncerradas()).toBe(0)
    expect(await estadoDa('a')).toBe('pendente')
  })
})
