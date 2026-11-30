import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import type { SessaoAtual } from '@/lib/auth/sessao'
import { db } from '@/lib/db'
import { abrirCanvas, criarTelaNoCanvas } from '@/modules/estudio/canvas-service'
import { limparBanco } from './banco-de-teste'

const { obterSessaoMock, modulos } = vi.hoisted(() => ({
  obterSessaoMock: vi.fn<() => Promise<SessaoAtual | null>>(),
  modulos: { estudio: true },
}))
vi.mock('@/lib/auth/sessao', () => ({ obterSessao: obterSessaoMock }))
vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? modulos.estudio : real.moduloAtivo(id),
  }
})

import { GET } from '@/app/(app)/estudio/[ideiaId]/canvas/versoes/[versaoId]/html/route'

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const TOKEN = 'quadro_0123456789abcdef'
const HTML =
  '<!doctype html><main><button data-ir="x">Confirmar</button><script>alert(1)</script></main>'

let admin: Sujeito
let clinica: string
let loja: string

const sessaoDe = (sujeito: Sujeito): SessaoAtual => ({
  sessaoId: 'ses-canvas-html',
  usuario: { id: sujeito.usuarioId, nome: 'Dono Exemplo', email: 'd@local.test', tema: 'sistema' },
  sujeito,
})

beforeEach(async () => {
  modulos.estudio = true
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-canvas-html@local.test', nome: 'Dono Exemplo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  obterSessaoMock.mockResolvedValue(sessaoDe(admin))
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  loja = (
    await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

async function versao(clienteId = clinica) {
  const ideia = await db.ideia.create({
    data: {
      titulo: 'Agenda online',
      origem: 'ideia',
      estado: 'explorando',
      clienteId,
      escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
      ferramentas: {},
    },
  })
  const { canvasId } = await abrirCanvas(admin, ideia.id, AGORA)
  const { versaoId } = await db.$transaction((tx) =>
    criarTelaNoCanvas(tx, canvasId, {
      nome: 'Seus dados',
      trilha: 'Paciente',
      formato: 'celular',
      html: HTML,
      autor: 'conversa',
      resumo: 'Primeira proposta',
    }),
  )
  return { ideiaId: ideia.id, versaoId }
}

const pedir = (ideiaId: string, versaoId: string, modo?: string, token?: string) =>
  GET(
    new Request(
      `http://localhost/estudio/${ideiaId}/canvas/versoes/${versaoId}/html?${new URLSearchParams({
        ...(modo ? { modo } : {}),
        ...(token ? { t: token } : {}),
      })}`,
    ),
    { params: Promise.resolve({ ideiaId, versaoId }) },
  )

describe('rota do HTML da versão (E7b)', () => {
  test('meta refresh do desenho é removida e o token do quadro vai no script', async () => {
    const { ideiaId, versaoId } = await versao()
    await db.versaoDaTela.update({
      where: { id: versaoId },
      data: {
        html: '<head><META HTTP-EQUIV="refresh" content="0;url=https://exemplo.invalid"></head><p>tela</p>',
      },
    })
    for (const modo of ['ver', 'selecionar']) {
      const corpo = await (await pedir(ideiaId, versaoId, modo, TOKEN)).text()
      expect(corpo.toLowerCase()).not.toContain('http-equiv')
      expect(corpo).toContain('<p>tela</p>')
    }
    const comScript = await (await pedir(ideiaId, versaoId, 'navegar', TOKEN)).text()
    expect(comScript).toContain(`"token":"${TOKEN}"`)
    const semToken = await (await pedir(ideiaId, versaoId, 'navegar')).text()
    expect(semToken).toContain('"token":""')
  })

  test('sem sessão → 401', async () => {
    const { ideiaId, versaoId } = await versao()
    obterSessaoMock.mockResolvedValue(null)
    expect((await pedir(ideiaId, versaoId)).status).toBe(401)
  })

  test('módulo estudio desligado → 404, sem dizer nada da versão', async () => {
    const { ideiaId, versaoId } = await versao()
    modulos.estudio = false
    const r = await pedir(ideiaId, versaoId, 'selecionar')
    expect(r.status).toBe(404)
    expect(await r.json()).toEqual({ erro: 'Não encontrado.' })
  })

  test('usuário sem desenvolvimento.ler → 403', async () => {
    const { ideiaId, versaoId } = await versao()
    obterSessaoMock.mockResolvedValue(
      sessaoDe({ usuarioId: admin.usuarioId, papeis: [{ papel: 'APROVADOR', clienteId: null }] }),
    )
    const r = await pedir(ideiaId, versaoId)
    expect(r.status).toBe(403)
    expect(await r.json()).toEqual({ erro: 'Sem permissão.' })
  })

  test('leitor sem acesso à ideia → 404', async () => {
    const { ideiaId, versaoId } = await versao()
    obterSessaoMock.mockResolvedValue(
      sessaoDe({ usuarioId: admin.usuarioId, papeis: [{ papel: 'LEITOR', clienteId: loja }] }),
    )
    const r = await pedir(ideiaId, versaoId)
    expect(r.status).toBe(404)
    expect(await r.json()).toEqual({ erro: 'Não encontrado.' })
  })

  test('versão de outra ideia pela URL desta → 404', async () => {
    const a = await versao()
    const b = await versao()
    expect((await pedir(a.ideiaId, b.versaoId)).status).toBe(404)
    expect((await pedir(a.ideiaId, 'nao-e-uuid')).status).toBe(404)
  })

  test('modo ver serve o HTML com o CSP sem scripts', async () => {
    const { ideiaId, versaoId } = await versao()
    const r = await pedir(ideiaId, versaoId)
    expect(r.status).toBe(200)
    expect(await r.text()).toBe(HTML)
    expect(r.headers.get('content-security-policy')).toMatch(/^sandbox;/)
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(r.headers.get('cache-control')).toBe('private, no-store')
  })

  test('modo inválido → ver', async () => {
    const { ideiaId, versaoId } = await versao()
    const r = await pedir(ideiaId, versaoId, 'tudo')
    expect(await r.text()).toBe(HTML)
    expect(r.headers.get('content-security-policy')).not.toContain('allow-scripts')
  })

  test('selecionar: nonce novo por resposta, igual no cabeçalho e no script', async () => {
    const { ideiaId, versaoId } = await versao()
    const nonces: string[] = []
    for (let i = 0; i < 2; i++) {
      const r = await pedir(ideiaId, versaoId, 'selecionar')
      const csp = r.headers.get('content-security-policy')!
      const nonce = /'nonce-([^']+)'/.exec(csp)![1]!
      const corpo = await r.text()
      expect(corpo).toContain(`<script nonce="${nonce}">`)
      expect(corpo).toContain('<script>alert(1)</script>')
      expect(csp).toContain('sandbox allow-scripts')
      expect(csp).not.toContain('allow-same-origin')
      nonces.push(nonce)
    }
    expect(nonces[0]).not.toBe(nonces[1])
  })
})
