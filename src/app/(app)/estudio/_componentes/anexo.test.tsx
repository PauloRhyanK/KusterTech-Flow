import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  ACEITOS,
  AnexoPendente,
  enviarAnexo,
  enviarPacote,
  ListaDoQueNaoEntrou,
  vaiParaPacote,
} from './anexo'

const arq = (nome: string, tipo = 'text/markdown') => new File(['x'], nome, { type: tipo })
const resposta = (status: number, corpo: object) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })

afterEach(() => vi.unstubAllGlobals())

describe('roteamento do anexo', () => {
  test('o seletor aceita .zip e .csv', () => {
    expect(ACEITOS).toContain('.zip')
    expect(ACEITOS).toContain('.csv')
  })

  test('um arquivo de áudio, pdf ou texto continua na rota de arquivo único', () => {
    expect(vaiParaPacote([arq('a.mp3', 'audio/mpeg')])).toBe(false)
    expect(vaiParaPacote([arq('a.pdf', 'application/pdf')])).toBe(false)
    expect(vaiParaPacote([arq('a.md')])).toBe(false)
  })

  test('um zip ou 2+ arquivos vão para o pacote', () => {
    expect(vaiParaPacote([arq('p.zip', 'application/zip')])).toBe(true)
    expect(vaiParaPacote([arq('p.ZIP', '')])).toBe(true)
    expect(vaiParaPacote([arq('a.md'), arq('b.md')])).toBe(true)
  })

  test('um .csv sozinho vai para o pacote (a rota de arquivo único não lê csv)', () => {
    expect(vaiParaPacote([arq('dados.csv', 'text/csv')])).toBe(true)
    expect(vaiParaPacote([arq('DADOS.CSV', '')])).toBe(true)
  })

  test('um áudio vai para /audio e o zip para /pacote com os arquivos no campo "arquivos"', async () => {
    const fetchFalso = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      resposta(201, { pacoteId: 'p', fontes: 2, naoEntraram: [] }),
    )
    vi.stubGlobal('fetch', fetchFalso)
    await enviarAnexo(
      'i-1',
      {
        tipo: 'arquivo',
        arquivo: arq('a.mp3', 'audio/mpeg'),
        mime: 'audio/mpeg',
        duracaoSeg: 5,
      },
      'o cliente',
    )
    expect(fetchFalso.mock.calls[0]![0]).toBe('/api/estudio/ideias/i-1/audio')

    const r = await enviarPacote('i-1', [arq('a.md'), arq('b.md')])
    expect(r).toEqual({ erro: null, naoEntraram: [] })
    const [url, init] = fetchFalso.mock.calls[1]!
    expect(url).toBe('/api/estudio/ideias/i-1/pacote')
    expect((init!.body as FormData).getAll('arquivos')).toHaveLength(2)
  })
})

describe('resposta do pacote', () => {
  test('devolve o que não entrou numa resposta 201', async () => {
    const naoEntraram = [{ caminho: 'x.png', motivo: 'tipo_nao_aceito' }]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => resposta(201, { pacoteId: 'p', fontes: 1, naoEntraram })),
    )
    expect(await enviarPacote('i-1', [arq('a.md'), arq('x.png', 'image/png')])).toEqual({
      erro: null,
      naoEntraram,
    })
  })

  test.each([
    [413, 'arquivos_demais', /arquivos/i],
    [413, 'grande_demais', /grande/i],
    [422, 'zip_invalido', /zip/i],
    [422, 'vazio', /nenhum/i],
  ])('recusa %i %s com mensagem legível', async (status, motivo, esperado) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => resposta(status, { motivo })),
    )
    const r = await enviarPacote('i-1', [arq('p.zip', 'application/zip')])
    expect(r.erro).toMatch(esperado)
  })

  test('tudo recusado (422 vazio) traz a lista do que não entrou', async () => {
    const naoEntraram = [{ caminho: 'a.png', motivo: 'tipo_nao_aceito' }]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => resposta(422, { motivo: 'vazio', naoEntraram })),
    )
    const r = await enviarPacote('i-1', [arq('a.png', 'image/png'), arq('b.png', 'image/png')])
    expect(r.erro).toMatch(/nenhum/i)
    expect(r.naoEntraram).toEqual(naoEntraram)
  })

  test('415 e falha de rede dão mensagem', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => resposta(415, { erro: 'Esse arquivo não parece um zip.' })),
    )
    expect((await enviarPacote('i-1', [arq('p.zip')])).erro).toBe('Esse arquivo não parece um zip.')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('rede'))),
    )
    expect((await enviarPacote('i-1', [arq('p.zip')])).erro).toMatch(/tente de novo/i)
  })
})

describe('lista do que não entrou', () => {
  test('mostra cada caminho com o motivo legível', () => {
    render(
      <ListaDoQueNaoEntrou
        naoEntraram={[
          { caminho: 'a.png', motivo: 'tipo_nao_aceito' },
          { caminho: '../b.md', motivo: 'caminho_invalido' },
          { caminho: 'c.pdf', motivo: 'grande_demais' },
        ]}
      />,
    )
    expect(screen.getByText(/a\.png/)).toHaveTextContent('tipo não aceito')
    expect(screen.getByText(/\.\.\/b\.md/)).toHaveTextContent('caminho inválido')
    expect(screen.getByText(/c\.pdf/)).toHaveTextContent('grande demais')
  })

  test('sem nada que ficou de fora, não mostra nada', () => {
    const { container } = render(<ListaDoQueNaoEntrou naoEntraram={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('anexo pendente de pacote', () => {
  const props = { consentimento: '', aoMudarConsentimento: () => {}, id: 'c' }

  test('vários arquivos mostram a contagem e nunca pedem quem autorizou', () => {
    render(
      <AnexoPendente
        {...props}
        anexo={{ tipo: 'pacote', arquivos: [arq('a.md'), arq('b.md'), arq('c.md')] }}
        aoTirar={() => {}}
      />,
    )
    expect(screen.getByText('3 arquivos')).toBeInTheDocument()
    expect(screen.queryByText(/quem autorizou/i)).toBeNull()
  })

  test('um zip mostra o nome e dá para tirar', async () => {
    const aoTirar = vi.fn()
    render(
      <AnexoPendente
        {...props}
        anexo={{ tipo: 'pacote', arquivos: [arq('cais.zip', 'application/zip')] }}
        aoTirar={aoTirar}
      />,
    )
    expect(screen.getByText('cais.zip')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Tirar o anexo' }))
    expect(aoTirar).toHaveBeenCalled()
  })
})
