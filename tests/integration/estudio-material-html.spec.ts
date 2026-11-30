import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import type { SessaoAtual } from '@/lib/auth/sessao'
import { db } from '@/lib/db'
import { limparBanco } from './banco-de-teste'

const { obterSessaoMock } = vi.hoisted(() => ({
  obterSessaoMock: vi.fn<() => Promise<SessaoAtual | null>>(),
}))
vi.mock('@/lib/auth/sessao', () => ({ obterSessao: obterSessaoMock }))
vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

import { renderToStaticMarkup } from 'react-dom/server'
import DiagramaDaIdeia from '@/app/(app)/estudio/[ideiaId]/materiais/[materialId]/page'
import { GET } from '@/app/(app)/estudio/[ideiaId]/materiais/[materialId]/html/route'
import { obterConversa } from '@/modules/estudio/queries'

const sessaoDe = (sujeito: Sujeito): SessaoAtual => ({
  sessaoId: 'ses-material',
  usuario: { id: sujeito.usuarioId, nome: 'Dono Exemplo', email: 'd@local.test', tema: 'sistema' },
  sujeito,
})

let admin: Sujeito
let clinica: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-material@local.test', nome: 'Dono Exemplo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  obterSessaoMock.mockResolvedValue(sessaoDe(admin))
})

afterAll(async () => {
  await db.$disconnect()
})

async function ideiaComDiagrama(html: string | null = '<svg>fluxo</svg>') {
  const ideia = await db.ideia.create({
    data: {
      titulo: 'Portal Exemplo',
      origem: 'ideia',
      estado: 'explorando',
      clienteId: clinica,
      escopo: { conversa: true, clientes: [clinica], projetos: [], padroes: false },
      ferramentas: {},
    },
  })
  const material = await db.materialDaIdeia.create({
    data: { ideiaId: ideia.id, tipo: 'diagrama', titulo: 'Fluxo do agendamento', html },
  })
  return { ideiaId: ideia.id, materialId: material.id }
}

const pedir = (ideiaId: string, materialId: string) =>
  GET(new Request(`http://flow/estudio/${ideiaId}/materiais/${materialId}/html`), {
    params: Promise.resolve({ ideiaId, materialId }),
  })

describe('HTML do diagrama (E9)', () => {
  test('devolve o HTML com o cabeçalho isolado', async () => {
    const { ideiaId, materialId } = await ideiaComDiagrama()
    const r = await pedir(ideiaId, materialId)
    expect(r.status).toBe(200)
    expect(await r.text()).toBe('<svg>fluxo</svg>')
    const csp = r.headers.get('content-security-policy') ?? ''
    expect(csp).toContain('sandbox allow-scripts')
    expect(csp).toContain("connect-src 'none'")
    expect(csp).toContain("form-action 'none'")
    expect(csp).not.toContain('allow-same-origin')
    expect(csp).toContain("frame-ancestors 'self'")
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('cache-control')).toBe('private, no-store')
  })

  test('tira <meta http-equiv> do diagrama (refresh levaria o quadro para fora)', async () => {
    const { ideiaId, materialId } = await ideiaComDiagrama(
      '<head><meta charset="utf-8"><META HTTP-EQUIV="Refresh" CONTENT="0;URL=https://exemplo.invalid"></head><svg>fluxo</svg>',
    )
    const corpo = await (await pedir(ideiaId, materialId)).text()
    expect(corpo.toLowerCase()).not.toContain('http-equiv')
    expect(corpo).toContain('<meta charset="utf-8">')
    expect(corpo).toContain('<svg>fluxo</svg>')
  })

  test('sem sessão → 401', async () => {
    const { ideiaId, materialId } = await ideiaComDiagrama()
    obterSessaoMock.mockResolvedValue(null)
    expect((await pedir(ideiaId, materialId)).status).toBe(401)
  })

  test('material de outra ideia → 404', async () => {
    const a = await ideiaComDiagrama()
    const b = await ideiaComDiagrama()
    expect((await pedir(b.ideiaId, a.materialId)).status).toBe(404)
  })

  test('leitor sem acesso → 404', async () => {
    const { ideiaId, materialId } = await ideiaComDiagrama()
    const outro = (
      await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
    ).id
    obterSessaoMock.mockResolvedValue(
      sessaoDe({ usuarioId: admin.usuarioId, papeis: [{ papel: 'LEITOR', clienteId: outro }] }),
    )
    expect((await pedir(ideiaId, materialId)).status).toBe(404)
  })

  test('material sem html e id fora do formato → 404', async () => {
    const { ideiaId, materialId } = await ideiaComDiagrama(null)
    expect((await pedir(ideiaId, materialId)).status).toBe(404)
    expect((await pedir(ideiaId, 'nao-e-uuid')).status).toBe(404)
  })

  test('a conversa traz as contagens do Canvas para o cartão e o selo Archify', async () => {
    const { ideiaId } = await ideiaComDiagrama()
    const canvas = await db.canvas.create({ data: { ideiaId, titulo: 'Portal Exemplo' } })
    const tela = (nome: string, ordem: number) =>
      db.telaDoCanvas.create({ data: { canvasId: canvas.id, nome, ordem } })
    const a = await tela('Escolher horário', 1)
    const b = await tela('Confirmar', 2)
    await db.versaoDaTela.createMany({
      data: [
        { telaId: a.id, numero: 1, html: '<main/>', autor: 'conversa', estado: 'aprovada' },
        { telaId: b.id, numero: 1, html: '<main/>', autor: 'conversa', estado: 'antiga' },
        { telaId: b.id, numero: 2, html: '<main/>', autor: 'conversa', estado: 'proposta' },
      ],
    })
    const conversa = await obterConversa(admin, ideiaId)
    expect(conversa?.canvas).toMatchObject({ telas: 2, aprovadas: 1, emRevisao: 1, versao: 2 })
    expect(conversa?.painel.materiais).toEqual([
      expect.objectContaining({ titulo: 'Fluxo do agendamento', selo: 'Archify' }),
    ])
  })

  test('a página do Flow embute o diagrama num iframe só com allow-scripts', async () => {
    const { ideiaId, materialId } = await ideiaComDiagrama()
    const pagina = await DiagramaDaIdeia({ params: Promise.resolve({ ideiaId, materialId }) })
    const html = renderToStaticMarkup(pagina)
    expect(html).toContain('Fluxo do agendamento')
    expect(html).toContain(`src="/estudio/${ideiaId}/materiais/${materialId}/html"`)
    expect(html).toContain('sandbox="allow-scripts"')
    expect(html).not.toContain('allow-top-navigation')
    expect(html).not.toContain('allow-same-origin')
    expect(html).not.toContain('<svg>fluxo</svg>')
  })

  test('a página dá 404 para quem não vê a ideia', async () => {
    const { ideiaId, materialId } = await ideiaComDiagrama()
    const outro = (
      await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
    ).id
    obterSessaoMock.mockResolvedValue(
      sessaoDe({ usuarioId: admin.usuarioId, papeis: [{ papel: 'LEITOR', clienteId: outro }] }),
    )
    await expect(
      DiagramaDaIdeia({ params: Promise.resolve({ ideiaId, materialId }) }),
    ).rejects.toThrow()
  })
})
