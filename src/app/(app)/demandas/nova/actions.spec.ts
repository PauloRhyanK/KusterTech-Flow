import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import type { SessaoAtual } from '@/lib/auth/sessao'

const { redirectMock, obterSessaoMock, criarDemandaMock, criarIdeiaMock, moduloAtivoMock } =
  vi.hoisted(() => ({
    redirectMock: vi.fn((url: string) => {
      throw new Error(`NEXT_REDIRECT:${url}`)
    }),
    obterSessaoMock: vi.fn<() => Promise<SessaoAtual | null>>(),
    criarDemandaMock: vi.fn(),
    criarIdeiaMock: vi.fn(),
    moduloAtivoMock: vi.fn<(id: string) => boolean>(() => false),
  }))

vi.mock('next/navigation', () => ({ redirect: redirectMock }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/log', () => ({ log: { error: vi.fn() } }))
vi.mock('@/lib/modulos-rota', () => ({ exigirModulo: vi.fn() }))
vi.mock('@/lib/auth/sessao', () => ({ obterSessao: obterSessaoMock }))
vi.mock('@/modules/demandas/service', () => ({ criarDemanda: criarDemandaMock }))
vi.mock('@/modules/estudio/service', () => ({ criarIdeiaDaDemanda: criarIdeiaMock }))
vi.mock('@/lib/modulos', () => ({ moduloAtivo: moduloAtivoMock }))

import { criarDemandaAction } from './actions'

const sujeito: Sujeito = { usuarioId: randomUUID(), papeis: [{ papel: 'ADMIN', clienteId: null }] }
const sessao: SessaoAtual = {
  sessaoId: 'ses-1',
  usuario: { id: sujeito.usuarioId, nome: 'Admin', email: 'a@kustertech.com.br', tema: 'sistema' },
  sujeito,
}

function formulario(extra: Record<string, string> = {}): FormData {
  const campos: Record<string, string> = {
    projetoId: randomUUID(),
    titulo: 'Pedido grande',
    descricao: '',
    nivel: 'aprovar_desenho',
    temTela: 'sim',
    ...extra,
  }
  const form = new FormData()
  for (const [k, v] of Object.entries(campos)) form.set(k, v)
  return form
}

describe('criarDemandaAction: planejamento pesado', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    obterSessaoMock.mockResolvedValue(sessao)
    criarDemandaMock.mockResolvedValue({ id: 'd1' })
  })

  test('sem o campo, a demanda vai sem planejamento pesado', async () => {
    await expect(criarDemandaAction({}, formulario())).rejects.toThrow('NEXT_REDIRECT:/demandas/d1')
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({ planejamentoPesado: false }),
    )
  })

  test('com o campo marcado, a demanda vai com planejamento pesado', async () => {
    await expect(criarDemandaAction({}, formulario({ planejamentoPesado: 'sim' }))).rejects.toThrow(
      'NEXT_REDIRECT:/demandas/d1',
    )
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({ planejamentoPesado: true }),
    )
  })

  test('valor estranho é recusado sem criar', async () => {
    const r = await criarDemandaAction({}, formulario({ planejamentoPesado: 'talvez' }))
    expect(r.erro).toBeTruthy()
    expect(criarDemandaMock).not.toHaveBeenCalled()
  })
})

describe('criarDemandaAction: vinda do Resolver', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    obterSessaoMock.mockResolvedValue(sessao)
    criarDemandaMock.mockResolvedValue({ id: 'd1' })
  })

  test('leva a demanda que está sendo resolvida', async () => {
    const resolver = randomUUID()
    await expect(criarDemandaAction({}, formulario({ resolver }))).rejects.toThrow('NEXT_REDIRECT')
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({ resolve: resolver }),
    )
  })
})

describe('criarDemandaAction: Planejar comigo e o Estúdio (E6)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    obterSessaoMock.mockResolvedValue(sessao)
    criarDemandaMock.mockResolvedValue({ id: 'd1' })
    criarIdeiaMock.mockResolvedValue({ ideiaId: 'i1' })
    moduloAtivoMock.mockImplementation((id: string) => id === 'estudio')
  })

  test('planejar_comigo com estudio ativo redireciona para /estudio/nova?ideia=', async () => {
    const projetoId = randomUUID()
    await expect(
      criarDemandaAction(
        {},
        formulario({
          projetoId,
          nivel: 'planejar_comigo',
          descricao: 'Pelo celular.',
          temTela: 'nao',
          planejamentoPesado: 'sim',
          modeloEscolhido: 'codex:gpt-6.2-astra',
        }),
      ),
    ).rejects.toThrow('NEXT_REDIRECT:/estudio/nova?ideia=i1')
    expect(criarIdeiaMock).toHaveBeenCalledWith(sujeito, {
      projetoId,
      titulo: 'Pedido grande',
      descricao: 'Pelo celular.',
      anexos: [],
      temTela: false,
      planejamentoPesado: true,
      modeloEscolhido: 'codex:gpt-6.2-astra',
      filaDeContas: [],
      tetosApiUsd: {},
    })
    expect(criarDemandaMock).not.toHaveBeenCalled()
  })

  test('com estudio desligado cria a demanda como hoje', async () => {
    moduloAtivoMock.mockReturnValue(false)
    await expect(criarDemandaAction({}, formulario({ nivel: 'planejar_comigo' }))).rejects.toThrow(
      'NEXT_REDIRECT:/demandas/d1',
    )
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({ nivel: 'planejar_comigo' }),
    )
    expect(criarIdeiaMock).not.toHaveBeenCalled()
  })

  test('vai_sozinho nunca passa pelo Estúdio', async () => {
    await expect(criarDemandaAction({}, formulario({ nivel: 'vai_sozinho' }))).rejects.toThrow(
      'NEXT_REDIRECT:/demandas/d1',
    )
    expect(criarIdeiaMock).not.toHaveBeenCalled()
  })

  test('erro do Estúdio volta para o formulário', async () => {
    const { ErroDeDominio } = await import('@/lib/erros')
    criarIdeiaMock.mockRejectedValue(new ErroDeDominio('Projeto não encontrado.'))
    const r = await criarDemandaAction({}, formulario({ nivel: 'planejar_comigo' }))
    expect(r.erro).toBe('Projeto não encontrado.')
  })
})

describe('criarDemandaAction: quem faz o trabalho (P3e)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    obterSessaoMock.mockResolvedValue(sessao)
    criarDemandaMock.mockResolvedValue({ id: 'd1' })
  })

  test('"A Fábrica escolhe" chega vazio e vai como null', async () => {
    await expect(criarDemandaAction({}, formulario({ modeloEscolhido: '' }))).rejects.toThrow(
      'NEXT_REDIRECT:/demandas/d1',
    )
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({ modeloEscolhido: null }),
    )
  })

  test('um modelo escolhido vai como executor:modelo', async () => {
    await expect(
      criarDemandaAction({}, formulario({ modeloEscolhido: 'codex:gpt-6.2-astra' })),
    ).rejects.toThrow('NEXT_REDIRECT:/demandas/d1')
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({ modeloEscolhido: 'codex:gpt-6.2-astra' }),
    )
  })

  test('formato estranho é recusado sem criar', async () => {
    const r = await criarDemandaAction({}, formulario({ modeloEscolhido: 'outro:x y' }))
    expect(r.erro).toBeTruthy()
    expect(criarDemandaMock).not.toHaveBeenCalled()
  })
})

describe('criarDemandaAction: fila de contas', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    obterSessaoMock.mockResolvedValue(sessao)
    criarDemandaMock.mockResolvedValue({ id: 'd1' })
    criarIdeiaMock.mockResolvedValue({ ideiaId: 'i1' })
    moduloAtivoMock.mockReturnValue(false)
  })

  const comFila = (extra: Record<string, string> = {}) => {
    const form = formulario({
      modeloEscolhido: 'claude:opus',
      'teto:fabrica-api': '50,5',
      ...extra,
    })
    form.append('contas', 'fabrica-api')
    form.append('contas', 'fabrica-reserva')
    return form
  }

  test('sem fila, vai vazia e sem teto', async () => {
    await expect(criarDemandaAction({}, formulario())).rejects.toThrow('NEXT_REDIRECT')
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({ filaDeContas: [], tetosApiUsd: {} }),
    )
  })

  test('repassa a fila na ordem e os tetos por conta à demanda', async () => {
    await expect(criarDemandaAction({}, comFila())).rejects.toThrow('NEXT_REDIRECT:/demandas/d1')
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({
        filaDeContas: ['fabrica-api', 'fabrica-reserva'],
        tetosApiUsd: { 'fabrica-api': 50.5 },
      }),
    )
  })

  test('repassa a fila e os tetos à ideia do Estúdio', async () => {
    moduloAtivoMock.mockImplementation((id: string) => id === 'estudio')
    await expect(criarDemandaAction({}, comFila({ nivel: 'planejar_comigo' }))).rejects.toThrow(
      'NEXT_REDIRECT:/estudio/nova?ideia=i1',
    )
    expect(criarIdeiaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({
        filaDeContas: ['fabrica-api', 'fabrica-reserva'],
        tetosApiUsd: { 'fabrica-api': 50.5 },
      }),
    )
  })

  test('duas chaves: cada uma leva o seu teto', async () => {
    const form = comFila({ 'teto:fabrica-api-2': '20' })
    form.append('contas', 'fabrica-api-2')
    await expect(criarDemandaAction({}, form)).rejects.toThrow('NEXT_REDIRECT:/demandas/d1')
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({ tetosApiUsd: { 'fabrica-api': 50.5, 'fabrica-api-2': 20 } }),
    )
  })

  test('teto vazio no campo chega ao service como teto que falta', async () => {
    await expect(criarDemandaAction({}, comFila({ 'teto:fabrica-api': '' }))).rejects.toThrow(
      'NEXT_REDIRECT:/demandas/d1',
    )
    expect(criarDemandaMock).toHaveBeenCalledWith(
      sujeito,
      expect.objectContaining({ tetosApiUsd: {} }),
    )
  })

  test.each(['muito', 'Infinity', 'NaN'])(
    'teto %j no campo chega ao service como valor inválido (o service recusa)',
    async (valor) => {
      await expect(criarDemandaAction({}, comFila({ 'teto:fabrica-api': valor }))).rejects.toThrow(
        'NEXT_REDIRECT:/demandas/d1',
      )
      const entrada = criarDemandaMock.mock.calls.at(-1)![1] as {
        tetosApiUsd: Record<string, number>
      }
      expect(Number.isFinite(entrada.tetosApiUsd['fabrica-api'])).toBe(false)
    },
  )
})
