import { execFileSync } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { criarDemanda, registrarEvento } from '@/modules/demandas/service'
import {
  conferirVinculoDoExecutor,
  encaminharAoPaperclip,
  obterExecucaoPaperclip,
} from '@/modules/fabrica-operacao/paperclip-service'
import { registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'

let fabricaLigada = true

vi.mock('@/lib/modulos', async (importarOriginal) => {
  const original = await importarOriginal<typeof import('@/lib/modulos')>()
  return {
    ...original,
    moduloAtivo: (id: Parameters<typeof original.moduloAtivo>[0]) =>
      (id === 'fabrica-operacao' && fabricaLigada) || original.moduloAtivo(id),
  }
})

const repo = 'kustertech-exemplo/ensaio-flow'
const origem = 'http://127.0.0.1:43199'
const ambiente = process.env.PAPERCLIP_TEST_CONTAINER
const chave = Buffer.alloc(32, 1)
const assinar = (mensagem: string) => createHmac('sha256', chave).update(mensagem).digest('hex')

afterEach(() => {
  fabricaLigada = true
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function dadosDoTeste(empresa: string, canal: string) {
  const sufixo = randomUUID().slice(0, 8)
  const nomeDoRepo = `${repo}-${sufixo}`
  vi.stubEnv('PAPERCLIP_URL', origem)
  vi.stubEnv('PAPERCLIP_EMPRESA', empresa)
  vi.stubEnv('PAPERCLIP_CANAL', canal)
  vi.stubEnv('PAPERCLIP_TOKEN', 'somente-teste')
  vi.stubEnv('PAPERCLIP_PACOTE_CHAVE', chave.toString('base64'))
  vi.stubEnv('PAPERCLIP_REPOSITORIOS', nomeDoRepo)
  const usuario = await criarUsuario({
    nome: 'Administrador de ensaio',
    email: `paperclip-${sufixo}@teste.local`,
    senha: 'somente-para-teste-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  const admin: Sujeito = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({
    data: {
      nome: `Ensaio Flow ${sufixo}`,
      nomeNormalizado: `ensaio flow ${sufixo}`,
      motorPadrao: 'v2',
    },
  })
  const repositorio = await db.repositorioGitHub.create({
    data: {
      projetoId: projeto.id,
      nomeCompleto: nomeDoRepo,
      githubId: BigInt(`0x${sufixo}`),
      instalacaoId: BigInt(10),
      privado: false,
      urlHtml: 'https://github.com/' + nomeDoRepo,
      catalogadoEm: new Date(),
    },
  })
  return {
    admin,
    abrir: (paperclip: boolean) =>
      criarDemanda(admin, {
        projetoId: projeto.id,
        repositorioId: repositorio.id,
        titulo: 'Demanda fictícia',
        descricao: 'Executar verificação local.',
        nivel: 'vai_sozinho',
        temTela: false,
        anexos: [],
        paperclip,
      }),
  }
}

it('mantém a autoridade após falha no envio e nunca materializa plano antigo para o Paperclip', async () => {
  const empresa = randomUUID()
  const canal = 'flow'
  const { admin, abrir } = await dadosDoTeste(empresa, canal)
  const { id } = await abrir(true)
  const outra = await abrir(false)
  expect((await db.demanda.findUniqueOrThrow({ where: { id: outra.id } })).motor).toBe('v2')
  await expect(
    registrarPlanoAprovado(admin, { demandaId: id, conteudo: {}, etapas: [] }),
  ).rejects.toThrow('Paperclip')
  const tarefa = randomUUID()
  const buscar = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error('Paperclip fora'))
    .mockImplementation(async (_url, init) =>
      Response.json(
        init?.method === 'PATCH'
          ? {}
          : {
              tasks: [
                {
                  issue: {
                    id: tarefa,
                    companyId: empresa,
                    channel: canal,
                    identifier: 'TEST-1',
                    status: 'todo',
                    kvLabels: { 'flow.demanda': id },
                    claimAttemptCount: 0,
                    claimEpoch: 0,
                    claimLeaseExpiresAt: null,
                  },
                },
              ],
            },
      ),
    )
  vi.stubGlobal('fetch', buscar)
  await expect(encaminharAoPaperclip(admin, id)).rejects.toThrow('indisponível')
  expect(await db.demanda.findUniqueOrThrow({ where: { id } })).toMatchObject({
    motor: 'paperclip',
    paperclipTarefaId: null,
  })
  // tarefa ainda não vinculada à demanda: o executor recebe 409
  await expect(
    conferirVinculoDoExecutor(id, tarefa, 'Bearer ' + assinar(`vinculo:${id}:${tarefa}`)),
  ).resolves.toBe(409)
  await Promise.all([encaminharAoPaperclip(admin, id), encaminharAoPaperclip(admin, id)])
  const envios = buscar.mock.calls.filter(([, init]) => init?.method === 'POST')
  const liberacoes = buscar.mock.calls.filter(([, init]) => init?.method === 'PATCH')
  expect(envios.length).toBeGreaterThanOrEqual(2)
  expect(new Set(envios.map(([, init]) => init?.body)).size).toBe(1)
  expect(liberacoes).toHaveLength(2)
  expect(new Set(liberacoes.map(([url, init]) => String(url) + String(init?.body))).size).toBe(1)
  expect(await db.demanda.findUniqueOrThrow({ where: { id } })).toMatchObject({
    motor: 'paperclip',
    paperclipTarefaId: tarefa,
  })
  await expect(
    conferirVinculoDoExecutor(id, tarefa, 'Bearer ' + assinar(`vinculo:${id}:${tarefa}`)),
  ).resolves.toBe(200)
  const copia = randomUUID()
  await expect(
    conferirVinculoDoExecutor(id, copia, 'Bearer ' + assinar(`vinculo:${id}:${copia}`)),
  ).resolves.toBe(404)
  // 401: sem cabeçalho, assinatura de outra tarefa, formato inválido e sem configuração do Paperclip
  await expect(conferirVinculoDoExecutor(id, tarefa, null)).resolves.toBe(401)
  await expect(
    conferirVinculoDoExecutor(id, tarefa, 'Bearer ' + assinar(`vinculo:${id}:${copia}`)),
  ).resolves.toBe(401)
  await expect(conferirVinculoDoExecutor(id, tarefa, 'Bearer curto')).resolves.toBe(401)
  vi.stubEnv('PAPERCLIP_URL', '')
  await expect(
    conferirVinculoDoExecutor(id, tarefa, 'Bearer ' + assinar(`vinculo:${id}:${tarefa}`)),
  ).resolves.toBe(401)
})

it('recusa eventos da Fábrica e o encerramento do Paulo em demanda do Paperclip', async () => {
  const { abrir } = await dadosDoTeste(randomUUID(), 'flow')
  const { id } = await abrir(true)
  const outra = await abrir(false)
  const em = new Date()
  const encerrar = (demandaId: string, origem: 'paulo' | 'fabrica') =>
    registrarEvento({
      demandaId,
      idExterno: randomUUID(),
      evento: {
        tipo: 'encerrada_pelo_paulo',
        dados: {},
        ator: origem === 'paulo' ? 'paulo' : 'fabrica',
      },
      origem,
      em,
    })
  const motivo = 'Reconcilie a execução no Paperclip antes de encerrar a demanda.'
  await expect(encerrar(id, 'paulo')).resolves.toEqual({ resultado: 'recusado', motivo })
  await expect(encerrar(id, 'fabrica')).resolves.toEqual({ resultado: 'recusado', motivo })
  expect(await db.eventoDaDemanda.count({ where: { demandaId: id } })).toBe(1) // só `criada`
  // a mesma recusa não vale para demanda de outro motor
  expect((await encerrar(outra.id, 'paulo')).resultado).not.toBe('recusado')
})

it('recusa a admissão no Paperclip fora das condições de uma demanda simples', async () => {
  const { admin, abrir } = await dadosDoTeste(randomUUID(), 'flow')
  const base = async (projetoId: string, repositorioId: string) => ({
    projetoId,
    repositorioId,
    titulo: 'Demanda fictícia',
    descricao: null,
    nivel: 'vai_sozinho' as const,
    temTela: false,
    anexos: [] as File[],
    paperclip: true,
  })
  const { id } = await abrir(true)
  const demanda = await db.demanda.findUniqueOrThrow({ where: { id } })
  const dados = await base(demanda.projetoId, demanda.repositorioId)
  const simples = 'Paperclip recebe demandas simples'
  await expect(criarDemanda(admin, { ...dados, nivel: 'planejar_comigo' })).rejects.toThrow(simples)
  await expect(criarDemanda(admin, { ...dados, nivel: null })).rejects.toThrow(simples)
  await expect(criarDemanda(admin, { ...dados, temTela: true })).rejects.toThrow(simples)
  await expect(
    criarDemanda(admin, {
      ...dados,
      anexos: [new File(['x'], 'a.png', { type: 'image/png' })],
    }),
  ).rejects.toThrow(simples)
  await expect(
    criarDemanda(admin, { ...dados, modeloEscolhido: 'codex:gpt-5.6-luna' }),
  ).rejects.toThrow(simples)
  await expect(criarDemanda(admin, { ...dados, filaDeContas: ['conta'] })).rejects.toThrow(simples)
  await expect(criarDemanda(admin, { ...dados, planejamentoPesado: true })).rejects.toThrow(simples)
  // sem permissão: quem não é administrador nem chega à admissão
  const leitor: Sujeito = {
    usuarioId: admin.usuarioId,
    papeis: [{ papel: 'LEITOR', clienteId: null }],
  }
  await expect(criarDemanda(leitor, dados)).rejects.toThrow()
  // módulo da Fábrica desligado
  fabricaLigada = false
  await expect(criarDemanda(admin, dados)).rejects.toThrow(simples)
})

const BRIDGE = `
const fs = require('node:fs');
const { path, body, method } = JSON.parse(fs.readFileSync(0, 'utf8'));
const base = 'http://127.0.0.1:3100';
fetch(base + path, {
  method: method ?? (body == null ? 'GET' : 'POST'),
  headers: { Origin: base, 'Content-Type': 'application/json' },
  body,
  signal: AbortSignal.timeout(8000)
}).then(async r => console.log(JSON.stringify({ status: r.status, data: await r.text() })))
  .catch(() => { process.exitCode = 1 });
`

it.skipIf(!ambiente)(
  'percorre Flow, reserva e resultado no Paperclip fixado do piloto',
  async () => {
    const docker = (args: string[]) =>
      execFileSync('docker', args, { encoding: 'utf8', timeout: 30000 })
    expect(
      docker([
        'inspect',
        ambiente!,
        '--format',
        '{{.HostConfig.NetworkMode}} {{.Config.Image}}',
      ]).trim(),
    ).toBe(
      'none ghcr.io/paperclipai/paperclip@sha256:a6398e2a3398e66359a69aeb031a57624d81c668d265103458dbba9c9d561fef',
    )
    function chamar(path: string, body?: string, method?: string) {
      const bruto = execFileSync(
        'docker',
        ['exec', '-i', '--user', 'node', ambiente!, 'node', '-e', BRIDGE],
        {
          input: JSON.stringify({ path, body, method }),
          encoding: 'utf8',
          timeout: 30000,
        },
      )
      const { data, status } = JSON.parse(bruto)
      return new Response(status === 204 ? null : data, { status })
    }
    const [companhia] = await chamar('/api/companies').json()
    expect(companhia.name).toBe('KusterTech piloto CAIS')
    const empresa: string = companhia.id
    const canal = 'flow-integracao-' + randomUUID().slice(0, 8)
    expect(
      chamar(
        `/api/companies/${empresa}/channels`,
        JSON.stringify({
          path: canal,
          queueConfig: { defaultLeaseSec: 30, maxLeaseSec: 30, maxClaimAttempts: 2 },
        }),
      ).status,
    ).toBe(201)
    const { admin, abrir } = await dadosDoTeste(empresa, canal)
    const { id } = await abrir(true)
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      chamar(url.slice(origem.length), init?.body as string | undefined, init?.method),
    )
    await encaminharAoPaperclip(admin, id)
    const antes = await obterExecucaoPaperclip(admin, id)
    expect(antes?.situacao?.status).toBe('todo')
    const issueId = (await db.demanda.findUniqueOrThrow({ where: { id } })).paperclipTarefaId!
    const claim = await chamar(
      `/api/companies/${empresa}/tasks/claim`,
      JSON.stringify({ channel: canal, labels: ['flow.ready=true'], leaseSec: 30 }),
    ).json()
    expect((await obterExecucaoPaperclip(admin, id))?.situacao).toMatchObject({
      status: 'in_progress',
      tentativas: 1,
    })
    const mensagem = JSON.stringify({
      protocolo: 'flow.paperclip.v1',
      tarefaId: issueId,
      tentativa: 1,
      epoch: claim.claimEpoch,
      resumo: 'Verificação fictícia concluída',
      evidencias: ['Resultado sintético do teste de integração'],
      metricas: { segundos: 1 },
    })
    expect(
      chamar(
        `/api/issues/${issueId}/claim/complete`,
        JSON.stringify({
          claimToken: claim.claimToken,
          claimEpoch: claim.claimEpoch,
          message: JSON.stringify({ mensagem, assinatura: assinar('resultado:' + mensagem) }),
        }),
      ).status,
    ).toBe(200)
    expect((await obterExecucaoPaperclip(admin, id))?.situacao).toMatchObject({
      status: 'done',
      tentativas: 1,
      resultado: { metricas: { segundos: 1 } },
    })
    expect(await db.demanda.findUniqueOrThrow({ where: { id } })).toMatchObject({
      encerrada: null,
      entregueEm: null,
    })
  },
  180_000,
)
