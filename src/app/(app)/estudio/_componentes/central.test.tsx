import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

const empurrar = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: empurrar, refresh: vi.fn() }) }))
vi.mock('@/app/(app)/estudio/actions', () => ({
  criarIdeiaAction: vi.fn(async () => ({})),
}))
vi.mock('@/lib/ui/gravador-de-audio', () => ({
  minutos: (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`,
  GravadorDeAudio: ({ aoTerminar }: { aoTerminar: (a: unknown) => void }) => (
    <button
      type="button"
      aria-label="Gravar áudio"
      onClick={() =>
        aoTerminar({ blob: new Blob(['som']), duracaoSeg: 42, mime: 'audio/webm;codecs=opus' })
      }
    />
  ),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  empurrar.mockClear()
})

import { criarIdeiaAction } from '@/app/(app)/estudio/actions'
import { Central, type IdeiaDaCentral } from './central'

const IDEIAS: IdeiaDaCentral[] = [
  {
    id: 'i-1',
    titulo: 'Agenda online da Clínica Exemplo',
    origem: 'ideia',
    estado: 'explorando',
    projeto: null,
    parceiro: 'Claude · Opus',
    selo: { texto: '2 pendências', tom: 'atencao' },
    linha: '1 decisão aprovada',
    ha: 'há 10 min',
  },
  {
    id: 'i-2',
    titulo: 'Relatórios mensais do Portal Exemplo',
    origem: 'evolucao',
    estado: 'rascunho',
    projeto: 'Portal Exemplo',
    parceiro: 'Claude · Sonnet',
    selo: { texto: 'Rascunho', tom: 'neutro' },
    linha: 'Só conversa, nada decidido',
    ha: 'há 1 d',
  },
]

describe('Central do Estúdio', () => {
  test('leva à visão das features', () => {
    render(<Central ideias={IDEIAS} />)
    expect(screen.getByRole('link', { name: 'Visão das features' })).toHaveAttribute(
      'href',
      '/estudio/visao',
    )
  })

  test('mostra o título, a caixa e o parceiro padrão', () => {
    render(<Central ideias={IDEIAS} />)
    expect(
      screen.getByRole('heading', { level: 1, name: 'O que vamos criar?' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Comece do jeito que for mais fácil. Não precisa de projeto nem de demanda.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Sua ideia')).toHaveAttribute(
      'placeholder',
      'Conte a ideia do seu jeito. Pode colar texto, anexar arquivos ou gravar um áudio.',
    )
    expect(screen.getByText('Claude · Opus · assistido')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Anexar' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Gravar áudio' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Começar/ })).toHaveAttribute('type', 'submit')
  })

  test('mostra os seis começos com os rótulos do protótipo', () => {
    render(<Central ideias={[]} />)
    const comecos = within(screen.getByRole('group', { name: 'Como começar' }))
    for (const [rotulo, descricao] of [
      ['Ideia solta', 'Explorar sem compromisso'],
      ['Projeto novo', 'Do zero, com Canvas'],
      ['Evoluir um projeto', 'O parceiro lê o que já existe'],
      ['Reunião ou áudio', 'Vira transcrição e decisões'],
      ['Documento', 'PDF, texto ou planilha'],
      ['Demanda rápida', 'Vai direto para a Fábrica'],
    ]) {
      expect(comecos.getByText(rotulo!)).toBeInTheDocument()
      expect(comecos.getByText(descricao!)).toBeInTheDocument()
    }
  })

  test('Demanda rápida aponta para /demandas/nova', () => {
    render(<Central ideias={[]} />)
    expect(screen.getByRole('link', { name: /Demanda rápida/ })).toHaveAttribute(
      'href',
      '/demandas/nova',
    )
  })

  test('escolher Projeto novo manda origem=projeto_novo e foca a caixa', async () => {
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    const caixa = screen.getByLabelText('Sua ideia')
    const projetoNovo = screen.getByRole('button', { name: /Projeto novo/ })
    await usuario.click(projetoNovo)
    expect(projetoNovo).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Ideia solta/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(caixa).toHaveFocus()
    await usuario.type(caixa, 'Um app de estoque')
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(criarIdeiaAction).toHaveBeenCalled())
    const form = vi.mocked(criarIdeiaAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('origem')).toBe('projeto_novo')
    expect(form.get('texto')).toBe('Um app de estoque')
  })

  test('sem escolher começo, a origem é ideia', async () => {
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    await usuario.type(screen.getByLabelText('Sua ideia'), 'Algo')
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(criarIdeiaAction).toHaveBeenCalled())
    const form = vi.mocked(criarIdeiaAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('origem')).toBe('ideia')
  })

  test('mostra o erro devolvido pela ação', async () => {
    vi.mocked(criarIdeiaAction).mockResolvedValueOnce({ erro: 'Conte a ideia ou grave um áudio.' })
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Conte a ideia ou grave um áudio.')
  })

  test('lista Conversas com selo e parceiro', () => {
    render(<Central ideias={IDEIAS} />)
    const conversas = within(screen.getByRole('region', { name: 'Conversas' }))
    const agenda = conversas.getByRole('link', { name: /Agenda online da Clínica Exemplo/ })
    expect(agenda).toHaveAttribute('href', '/estudio/i-1')
    expect(within(agenda).getByText('Ideia · sem projeto ainda')).toBeInTheDocument()
    expect(within(agenda).getByText('1 decisão aprovada')).toBeInTheDocument()
    expect(within(agenda).getByText('há 10 min')).toBeInTheDocument()
    expect(within(agenda).getByText('2 pendências')).toHaveAttribute('data-tom', 'atencao')
    expect(within(agenda).getByText('Claude · Opus')).toBeInTheDocument()

    const portal = conversas.getByRole('link', { name: /Relatórios mensais/ })
    // rascunho ainda não escolheu como trabalhar
    expect(portal).toHaveAttribute('href', '/estudio/nova?ideia=i-2')
    expect(within(portal).getByText('Evolução · Portal Exemplo')).toBeInTheDocument()
    expect(within(portal).getByText('Claude · Sonnet')).toBeInTheDocument()
  })

  test('ideia ligada a uma demanda mostra o título dela junto da origem', () => {
    render(<Central ideias={[{ ...IDEIAS[0]!, demandaTitulo: 'Agendamento pelo site' }]} />)
    const conversas = within(screen.getByRole('region', { name: 'Conversas' }))
    const titulo = conversas.getByText('Agendamento pelo site')
    expect(titulo).toHaveClass('truncate')
    expect(titulo.parentElement).toContainElement(conversas.getByText('Ideia · sem projeto ainda'))
  })

  test('sem ideias mostra o estado vazio', () => {
    render(<Central ideias={[]} />)
    expect(screen.getByText('Nenhuma ideia ainda.')).toBeInTheDocument()
    expect(screen.getByText('Comece pela caixa acima.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Agenda/ })).toBeNull()
  })

  test('Central com áudio cria a ideia e envia o áudio', async () => {
    vi.mocked(criarIdeiaAction).mockResolvedValueOnce({ ideiaId: 'ideia-1' })
    const enviar = vi.fn(async () => new Response('{}', { status: 201 }))
    vi.stubGlobal('fetch', enviar)
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    await usuario.click(screen.getByRole('button', { name: 'Gravar áudio' }))
    expect(screen.getByText('Áudio 0:42')).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(empurrar).toHaveBeenCalledWith('/estudio/nova?ideia=ideia-1'))
    const form = vi.mocked(criarIdeiaAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('comAnexo')).toBe('1')
    expect(form.get('texto')).toBe('')
    const [url, init] = enviar.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/estudio/ideias/ideia-1/audio')
    const meta = JSON.parse(
      decodeURIComponent((init.headers as Record<string, string>)['x-material']!),
    )
    expect(meta).toMatchObject({ duracaoSeg: 42, gravadoNoEstudio: true, comoMensagem: true })
    expect((init.headers as Record<string, string>)['content-type']).toBe('audio/webm;codecs=opus')
  })

  test('envio do áudio que falha mostra o erro e não cria outra ideia ao tentar de novo', async () => {
    vi.mocked(criarIdeiaAction).mockResolvedValueOnce({ ideiaId: 'ideia-2' })
    const enviar = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ erro: 'Arquivo vazio.' }), { status: 400 }),
      )
      .mockResolvedValueOnce(new Response('{}', { status: 201 }))
    vi.stubGlobal('fetch', enviar)
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    await usuario.click(screen.getByRole('button', { name: 'Gravar áudio' }))
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Arquivo vazio.')
    const criadas = vi.mocked(criarIdeiaAction).mock.calls.length
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(empurrar).toHaveBeenCalledWith('/estudio/nova?ideia=ideia-2'))
    expect(vi.mocked(criarIdeiaAction).mock.calls.length).toBe(criadas)
  })

  test('Central com zip cria a ideia e envia o pacote', async () => {
    vi.mocked(criarIdeiaAction).mockResolvedValueOnce({ ideiaId: 'ideia-zip' })
    const enviar = vi.fn(
      async () =>
        new Response(JSON.stringify({ pacoteId: 'p1', fontes: 3, naoEntraram: [] }), {
          status: 201,
        }),
    )
    vi.stubGlobal('fetch', enviar)
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    const zip = new File(['PK'], 'AgroFlow-Planejamento.zip', { type: 'application/zip' })
    await usuario.upload(screen.getByLabelText('Arquivo para anexar'), zip)
    expect(await screen.findByText('AgroFlow-Planejamento.zip')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(empurrar).toHaveBeenCalledWith('/estudio/nova?ideia=ideia-zip'))
    const [url, init] = enviar.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/estudio/ideias/ideia-zip/pacote')
    expect((init.body as FormData).getAll('arquivos')).toHaveLength(1)
  })

  test('Central com vários arquivos envia um pacote só', async () => {
    vi.mocked(criarIdeiaAction).mockResolvedValueOnce({ ideiaId: 'ideia-varios' })
    const enviar = vi.fn(
      async () =>
        new Response(JSON.stringify({ pacoteId: 'p2', fontes: 2, naoEntraram: [] }), {
          status: 201,
        }),
    )
    vi.stubGlobal('fetch', enviar)
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    const a = new File(['# A'], 'a.md', { type: 'text/markdown' })
    const b = new File(['# B'], 'b.md', { type: 'text/markdown' })
    await usuario.upload(screen.getByLabelText('Arquivo para anexar'), [a, b])
    expect(await screen.findByText('2 arquivos')).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(empurrar).toHaveBeenCalledWith('/estudio/nova?ideia=ideia-varios'))
    const [url, init] = enviar.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/estudio/ideias/ideia-varios/pacote')
    expect((init.body as FormData).getAll('arquivos')).toHaveLength(2)
  })

  test('pacote recusado mostra o motivo e tentar de novo não cria outra ideia', async () => {
    vi.mocked(criarIdeiaAction).mockResolvedValueOnce({ ideiaId: 'ideia-ruim' })
    const enviar = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ motivo: 'zip_invalido' }), { status: 422 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ pacoteId: 'p3', fontes: 1, naoEntraram: [] }), {
          status: 201,
        }),
      )
    vi.stubGlobal('fetch', enviar)
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    const zip = new File(['x'], 'quebrado.zip', { type: 'application/zip' })
    await usuario.upload(screen.getByLabelText('Arquivo para anexar'), zip)
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Não consegui abrir esse zip.')
    const criadas = vi.mocked(criarIdeiaAction).mock.calls.length
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(empurrar).toHaveBeenCalledWith('/estudio/nova?ideia=ideia-ruim'))
    expect(vi.mocked(criarIdeiaAction).mock.calls.length).toBe(criadas)
  })

  test('pacote sem nenhum arquivo aceito mostra o motivo e o que ficou de fora', async () => {
    vi.mocked(criarIdeiaAction).mockResolvedValueOnce({ ideiaId: 'ideia-vazia' })
    const enviar = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            motivo: 'vazio',
            naoEntraram: [{ caminho: 'plano/logo.png', motivo: 'tipo_nao_aceito' }],
          }),
          { status: 422 },
        ),
    )
    vi.stubGlobal('fetch', enviar)
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    const zip = new File(['PK'], 'so-imagens.zip', { type: 'application/zip' })
    await usuario.upload(screen.getByLabelText('Arquivo para anexar'), zip)
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nenhum arquivo do pacote pôde entrar.',
    )
    expect(screen.getByText('plano/logo.png · tipo não aceito')).toBeInTheDocument()
    expect(empurrar).not.toHaveBeenCalled()
  })

  test('várias imagens são recusadas sem criar ideia', async () => {
    const usuario = userEvent.setup({ applyAccept: false })
    render(<Central ideias={[]} />)
    const a = new File(['x'], 'a.png', { type: 'image/png' })
    const b = new File(['y'], 'b.jpg', { type: 'image/jpeg' })
    await usuario.upload(screen.getByLabelText('Arquivo para anexar'), [a, b])
    expect(await screen.findByRole('alert')).toHaveTextContent('Imagens ainda não entram')
    expect(screen.queryByText('2 arquivos')).toBeNull()
    expect(criarIdeiaAction).not.toHaveBeenCalled()
  })

  test('anexo de áudio pede quem autorizou', async () => {
    vi.mocked(criarIdeiaAction).mockResolvedValueOnce({ ideiaId: 'ideia-3' })
    const enviar = vi.fn(async () => new Response('{}', { status: 201 }))
    vi.stubGlobal('fetch', enviar)
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    const arquivo = new File(['som'], 'reuniao.m4a', { type: 'audio/mp4' })
    await usuario.upload(screen.getByLabelText('Arquivo para anexar'), arquivo)
    expect(await screen.findByText('reuniao.m4a', {}, { timeout: 3000 })).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Diga quem autorizou a gravação.')
    expect(enviar).not.toHaveBeenCalled()
    await usuario.type(screen.getByLabelText('Quem autorizou a gravação?'), 'O cliente')
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(empurrar).toHaveBeenCalledWith('/estudio/nova?ideia=ideia-3'))
    const init = (enviar.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(
      JSON.parse(decodeURIComponent((init.headers as Record<string, string>)['x-material']!)),
    ).toMatchObject({ nome: 'reuniao.m4a', gravadoNoEstudio: false, consentimento: 'O cliente' })
  })

  test('imagem é recusada na hora', async () => {
    const usuario = userEvent.setup({ applyAccept: false })
    render(<Central ideias={[]} />)
    await usuario.upload(
      screen.getByLabelText('Arquivo para anexar'),
      new File(['x'], 'foto.png', { type: 'image/png' }),
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Imagens ainda não entram no Estúdio. Descreva a imagem ou anexe um PDF.',
    )
    expect(screen.queryByText('foto.png')).toBeNull()
  })
})

describe('Em andamento na Central', () => {
  test('vem depois de Conversas, vazio por padrão', () => {
    render(<Central ideias={IDEIAS} />)
    const conversas = screen.getByRole('region', { name: 'Conversas' })
    const andamento = screen.getByRole('region', { name: 'Em andamento' })
    expect(conversas.compareDocumentPosition(andamento)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(within(andamento).getByText('Nada em andamento.')).toBeInTheDocument()
  })

  test('repassa as demandas recebidas', () => {
    render(
      <Central
        ideias={IDEIAS}
        emAndamento={[
          {
            id: 'd-9',
            titulo: 'Demanda Exemplo',
            projeto: 'Portal Exemplo',
            situacao: { texto: 'Trabalhando', tom: 'execucao' },
          },
        ]}
      />,
    )
    expect(screen.getByRole('link', { name: /Demanda Exemplo/ })).toHaveAttribute(
      'href',
      '/estudio/demandas/d-9',
    )
  })
})
