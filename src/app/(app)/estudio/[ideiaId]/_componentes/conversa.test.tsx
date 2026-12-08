import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const atualizar = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: atualizar }) }))
vi.mock('@/lib/ui/gravador-de-audio', () => ({
  minutos: (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`,
  GravadorDeAudio: ({ aoTerminar }: { aoTerminar: (a: unknown) => void }) => (
    <button
      type="button"
      aria-label="Gravar áudio"
      onClick={() => aoTerminar({ blob: new Blob(['som']), duracaoSeg: 42, mime: 'audio/webm' })}
    />
  ),
}))
vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  responderAction: vi.fn(async () => ({})),
  decidirAction: vi.fn(async () => ({})),
  resolverAction: vi.fn(async () => ({})),
  liberarWebAction: vi.fn(async () => ({})),
  pedirEspecialistaAction: vi.fn(async () => ({})),
  cancelarEspecialistaAction: vi.fn(async () => ({})),
  pedirCriticaAction: vi.fn(async () => ({})),
  retomarAoVivoAction: vi.fn(async () => ({})),
}))

import { liberarWebAction, responderAction } from '@/app/(app)/estudio/[ideiaId]/actions'
import type { TelaDaConversa } from '@/modules/estudio/queries'
import { Conversa } from './conversa'

const ID = '11111111-1111-4111-8111-111111111111'

const TELA: TelaDaConversa = {
  ideia: {
    id: ID,
    titulo: 'Agenda online da Clínica Exemplo',
    origem: 'ideia',
    origemRotulo: 'Ideia',
    projeto: null,
    parceiroRotulo: 'Claude · Opus',
    autonomiaRotulo: 'Assistido',
    webLiberada: false,
    pesquisaSoComClaude: false,
    siteDoProjeto: null,
    estado: 'explorando',
  },
  mensagens: [
    {
      id: 'm1',
      autor: 'dono',
      texto: 'Quero que os pacientes marquem consulta sozinhos.',
      quando: new Date('2026-11-30T12:12:00.000Z'),
      quem: 'Paulo',
      audio: null,
      ferramentas: [],
      pergunta: null,
      aberta: false,
    },
    {
      id: 'm2',
      autor: 'parceiro',
      texto: 'Vejo dois caminhos.',
      quando: new Date('2026-11-30T12:13:00.000Z'),
      quem: 'Claude Opus',
      audio: null,
      ferramentas: [
        {
          nome: 'conhecimento',
          resumo: 'Regras da clínica',
          fontes: [{ rotulo: 'Retorno só até 30 dias · reunião 12/11', ref: 'fonte:x#1' }],
        },
      ],
      pergunta: {
        texto: 'Como o paciente recebe a confirmação?',
        opcoes: ['WhatsApp', 'E-mail'],
        bloqueia: true,
      },
      aberta: true,
    },
  ],
  painel: {
    decisoes: [
      {
        id: 'd1',
        texto: 'Paciente marca sem criar conta.',
        selo: { texto: 'Aprovada', tom: 'sucesso' },
        detalhe: 'você · 09:20',
        decidir: false,
        resolver: false,
      },
      {
        id: 'd2',
        texto: 'Não pedir o motivo da consulta.',
        selo: { texto: 'Proposta', tom: 'atencao' },
        detalhe: 'proposta do parceiro',
        decidir: true,
        resolver: false,
      },
    ],
    pendencias: [
      {
        id: 'p1',
        texto: 'Como o paciente recebe a confirmação?',
        selo: { texto: 'Espera você', tom: 'atencao' },
        detalhe: 'bloqueia o plano',
        decidir: false,
        resolver: true,
      },
      {
        id: 'p2',
        texto: 'Quem pode cancelar?',
        selo: { texto: 'Aberta', tom: 'neutro' },
        detalhe: null,
        decidir: false,
        resolver: true,
      },
    ],
    materiais: [],
  },
  espera: null,
  aoVivo: { ligada: false, atendenteNoAr: false, resposta: null, versao: 0 },
  consolidar: { ok: false, motivo: 'Escolha o projeto onde a demanda vai nascer.' },
  ferramentasManuais: [{ nome: 'conhecimento', rotulo: 'Base de conhecimento' }],
  desenhos: 'nao',
  canvas: null,
  especialistas: {
    papeis: [{ valor: 'seguranca', rotulo: 'Segurança', ajuda: 'Dados, acesso, riscos' }],
    modelos: [{ valor: 'claude:sonnet', rotulo: 'Claude · Sonnet', nota: 'Padrão', ligado: true }],
    padrao: 'claude:sonnet',
    fila: [],
  },
}

const FALA_DO_ESPECIALISTA = {
  id: 'm3',
  autor: 'especialista' as const,
  papel: 'seguranca' as const,
  rotulo: 'Especialista em segurança · Claude Sonnet · segunda opinião',
  texto: 'É dado de saúde. Sugiro não pedir o motivo da consulta.',
  quando: new Date('2026-11-30T12:20:00.000Z'),
  quem: 'Especialista em segurança · Claude Sonnet · segunda opinião',
  audio: null,
  ferramentas: [],
  pergunta: null,
  aberta: false,
}

const com = (extra: Partial<TelaDaConversa>, ideia: Partial<TelaDaConversa['ideia']> = {}) => ({
  ...TELA,
  ...extra,
  ideia: { ...TELA.ideia, ...ideia },
})

const enviado = (fn: unknown) => {
  const chamadas = (fn as ReturnType<typeof vi.fn>).mock.calls
  return chamadas.at(-1)![1] as FormData
}

beforeEach(() => {
  vi.mocked(responderAction).mockClear()
  vi.mocked(liberarWebAction).mockClear()
  atualizar.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const comAudio = (estado: 'transcrevendo' | 'transcrito', texto = '', aNoite = false) =>
  com({
    mensagens: [
      {
        ...TELA.mensagens[0]!,
        id: 'm3',
        texto,
        audio: { duracaoSeg: aNoite ? 0 : 42, estado, aNoite },
      },
    ],
  })

const corpoEnviado = (enviar: ReturnType<typeof vi.fn>) => {
  const [url, init] = enviar.mock.calls[0] as unknown as [string, RequestInit]
  const h = init.headers as Record<string, string>
  return { url, meta: JSON.parse(decodeURIComponent(h['x-material']!)), tipo: h['content-type'] }
}

describe('Conversa', () => {
  test('a raiz tem altura fixa; a lista de mensagens e o painel rolam por dentro', () => {
    const { container } = render(<Conversa tela={TELA} />)
    const raiz = container.firstElementChild!
    expect(raiz).toHaveClass('h-[calc(100dvh-3.5rem)]', 'md:h-dvh', 'overflow-hidden')
    expect(raiz).not.toHaveClass('min-h-[calc(100dvh-3.5rem)]', 'md:min-h-dvh')
    const lista = screen.getByText('Vejo dois caminhos.').closest('article')!.parentElement!
    expect(lista).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto')
    expect(lista.parentElement).toHaveClass('min-h-0')
    const caixa = screen.getByLabelText('Mensagem').closest('section > div')!
    expect(caixa).toHaveClass('shrink-0')
    expect(caixa).not.toHaveClass('sticky')
    expect(screen.getByRole('complementary', { name: 'Painel do planejamento' })).toHaveClass(
      'overflow-y-auto',
    )
  })

  test('mostra o chip do parceiro e a autonomia, que levam à configuração', () => {
    render(<Conversa tela={TELA} />)
    const parceiro = screen.getByRole('link', { name: /Claude · Opus planejando/ })
    expect(parceiro).toHaveAttribute('href', `/estudio/nova?ideia=${ID}`)
    expect(screen.getByRole('link', { name: 'Assistido' })).toHaveAttribute(
      'href',
      `/estudio/nova?ideia=${ID}`,
    )
    expect(screen.getByText('Ideia · sem projeto')).toBeInTheDocument()
  })

  test('pergunta mostra as opções e manda a escolhida', async () => {
    render(<Conversa tela={TELA} />)
    expect(screen.getByText('Preciso de você')).toBeInTheDocument()
    expect(screen.getByText('ou escreva')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'WhatsApp' }))
    await waitFor(() => expect(responderAction).toHaveBeenCalled())
    const form = enviado(responderAction)
    expect(form.get('opcao')).toBe('WhatsApp')
    expect(form.get('ideiaId')).toBe(ID)
  })

  test('cartão de ferramentas lista as fontes', () => {
    render(<Conversa tela={TELA} />)
    expect(screen.getByText(/Consultei a base de conhecimento · 1 achado/)).toBeInTheDocument()
    expect(screen.getByText('Retorno só até 30 dias · reunião 12/11')).toBeInTheDocument()
  })

  test('fonte citada mostra "reunião 12/11 · min 14" (E16)', async () => {
    const m2 = TELA.mensagens[1]!
    render(
      <Conversa
        tela={{
          ...TELA,
          mensagens: [
            {
              ...m2,
              ferramentas: [
                {
                  nome: 'conhecimento',
                  resumo: 'Regras da clínica',
                  fontes: [{ rotulo: 'Retorno só até 30 dias', ref: 'fonte:f1#840' }],
                },
              ],
              citacoes: {
                'fonte:f1#840': {
                  rotulo: 'reunião 12/11 · min 14',
                  trecho: {
                    revisaoId: 'rev-1',
                    inicioSeg: 840,
                    fimSeg: 900,
                    texto: 'Retorno só até 30 dias da consulta.',
                    audio: true,
                  },
                },
              },
            },
          ],
        }}
      />,
    )
    const fonte = screen.getByRole('button', { name: 'reunião 12/11 · min 14' })
    await userEvent.click(fonte)
    expect(screen.getByText('Retorno só até 30 dias da consulta.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ouvir reunião 12/11 · min 14' })).toBeInTheDocument()
  })

  test('contador de pendências no chip do painel', () => {
    render(<Conversa tela={TELA} />)
    expect(screen.getByRole('button', { name: /Painel · 2 pendências/ })).toBeInTheDocument()
  })

  test('chip manual marca ferramentasPedidas no envio', async () => {
    render(<Conversa tela={TELA} />)
    const chip = screen.getByRole('button', { name: 'Base de conhecimento' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    await userEvent.type(screen.getByLabelText('Mensagem'), 'O que a clínica já decidiu?')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(responderAction).toHaveBeenCalled())
    const form = enviado(responderAction)
    expect(form.getAll('ferramentasPedidas')).toEqual(['conhecimento'])
    expect(form.get('texto')).toBe('O que a clínica já decidiu?')
  })

  test('Liberar pesquisa e navegador chama a action e some quando liberada', async () => {
    const { unmount } = render(<Conversa tela={TELA} />)
    await userEvent.click(screen.getByRole('button', { name: 'Liberar pesquisa e navegador' }))
    await waitFor(() => expect(liberarWebAction).toHaveBeenCalled())
    expect(enviado(liberarWebAction).get('ideiaId')).toBe(ID)
    unmount()
    render(<Conversa tela={com({}, { webLiberada: true })} />)
    expect(screen.queryByRole('button', { name: 'Liberar pesquisa e navegador' })).toBeNull()
    expect(screen.getByText('Pesquisa liberada')).toBeInTheDocument()
  })

  test('mostra a linha de espera', () => {
    render(<Conversa tela={com({ espera: 'Na fila, começa em instantes.' })} />)
    expect(screen.getByText('Na fila, começa em instantes.')).toBeInTheDocument()
  })

  test('Consolidar desabilitado mostra o motivo', () => {
    render(<Conversa tela={TELA} />)
    const b = screen.getByRole('button', { name: 'Consolidar plano' })
    expect(b).toBeDisabled()
    expect(b).toHaveAttribute('title', 'Escolha o projeto onde a demanda vai nascer.')
  })

  test('sem Canvas nem chips de desenho e de web (Especialista e Pedir crítica chegam no P2)', () => {
    render(<Conversa tela={TELA} />)
    for (const nome of ['Canvas', 'Diagrama', 'Desenhar tela', 'Abrir site', 'Pesquisar na web']) {
      expect(screen.queryByRole('button', { name: nome })).toBeNull()
      expect(screen.queryByRole('link', { name: nome })).toBeNull()
    }
    // Desenhos chega no P1
    const painel = screen.getByRole('complementary', { name: 'Painel do planejamento' })
    expect(within(painel).queryByRole('tab', { name: /Desenhos/ })).toBeNull()
  })

  test('botão Canvas só com canvas, e leva ao Canvas da ideia', () => {
    const { unmount } = render(<Conversa tela={TELA} />)
    expect(screen.queryByRole('link', { name: 'Canvas' })).toBeNull()
    unmount()
    render(
      <Conversa
        tela={com({
          canvas: {
            telas: 1,
            aprovadas: 0,
            emRevisao: 1,
            versao: 2,
            lista: [{ id: 't1', n: 1, nome: 'Seus dados', rotulo: 'v1 em revisão', bola: 'warn' }],
          },
        })}
      />,
    )
    expect(screen.getByRole('link', { name: 'Canvas' })).toHaveAttribute(
      'href',
      `/estudio/${ID}/canvas`,
    )
    const painel = screen.getByRole('complementary', { name: 'Painel do planejamento' })
    expect(within(painel).getByRole('tab', { name: /Desenhos\s*1/ })).toBeInTheDocument()
  })

  test('mensagem do sistema aparece como aviso discreto', () => {
    render(
      <Conversa
        tela={com({
          mensagens: [
            {
              ...TELA.mensagens[0]!,
              id: 's1',
              autor: 'sistema',
              texto: 'A conta principal está sem cota; volto às 13:30.',
              quem: 'Estúdio',
            },
          ],
        })}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('A conta principal está sem cota')
  })

  test('mensagem de áudio mostra transcrevendo e a tela se atualiza até chegar', async () => {
    vi.useFakeTimers()
    render(<Conversa tela={comAudio('transcrevendo')} />)
    expect(screen.getByText(/0:42 · transcrevendo/)).toBeInTheDocument()
    vi.advanceTimersByTime(4_100)
    expect(atualizar).toHaveBeenCalled()
  })

  test('áudio longo ou sem duração avisa que transcreve à noite', () => {
    render(<Conversa tela={comAudio('transcrevendo', '', true)} />)
    expect(screen.getByText(/Áudio · transcreve à noite/)).toBeInTheDocument()
  })

  test('áudio transcrito mostra o texto', () => {
    render(<Conversa tela={comAudio('transcrito', 'Quero a agenda online.')} />)
    expect(screen.getByText(/0:42 · transcrito/)).toBeInTheDocument()
    expect(screen.getByText('Quero a agenda online.')).toBeInTheDocument()
  })

  test('gravar no compositor envia o áudio como mensagem e atualiza a conversa', async () => {
    const enviar = vi.fn(async () => new Response('{}', { status: 201 }))
    vi.stubGlobal('fetch', enviar)
    render(<Conversa tela={TELA} />)
    await userEvent.click(screen.getByRole('button', { name: 'Gravar áudio' }))
    await waitFor(() => expect(atualizar).toHaveBeenCalled())
    const { url, meta, tipo } = corpoEnviado(enviar)
    expect(url).toBe(`/api/estudio/ideias/${ID}/audio`)
    expect(tipo).toBe('audio/webm')
    expect(meta).toMatchObject({ duracaoSeg: 42, gravadoNoEstudio: true, comoMensagem: true })
  })

  test('anexo de áudio no compositor pede quem autorizou', async () => {
    const enviar = vi.fn(async () => new Response('{}', { status: 201 }))
    vi.stubGlobal('fetch', enviar)
    render(<Conversa tela={TELA} />)
    await userEvent.upload(
      screen.getByLabelText('Arquivo para anexar'),
      new File(['som'], 'reuniao.mp3', { type: 'audio/mpeg' }),
    )
    await screen.findByText('reuniao.mp3', {}, { timeout: 3000 })
    await userEvent.click(screen.getByRole('button', { name: 'Enviar arquivo' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Diga quem autorizou a gravação.')
    expect(enviar).not.toHaveBeenCalled()
    await userEvent.type(screen.getByLabelText('Quem autorizou a gravação?'), 'O cliente')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar arquivo' }))
    await waitFor(() => expect(atualizar).toHaveBeenCalled())
    expect(corpoEnviado(enviar).meta).toMatchObject({
      nome: 'reuniao.mp3',
      gravadoNoEstudio: false,
      consentimento: 'O cliente',
    })
    expect(screen.queryByText('reuniao.mp3')).toBeNull()
  })

  test('documento no compositor não pede autorização; erro do envio aparece', async () => {
    const enviar = vi.fn(
      async () =>
        new Response(JSON.stringify({ erro: 'Esta ideia já virou demanda.' }), { status: 400 }),
    )
    vi.stubGlobal('fetch', enviar)
    render(<Conversa tela={TELA} />)
    await userEvent.upload(
      screen.getByLabelText('Arquivo para anexar'),
      new File(['# Regras'], 'regras.md', { type: '' }),
    )
    expect(screen.queryByLabelText('Quem autorizou a gravação?')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Enviar arquivo' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Esta ideia já virou demanda.')
    expect(corpoEnviado(enviar).tipo).toBe('text/markdown')
  })
})

describe('desenhos da resposta na conversa (E9)', () => {
  const MATERIAL = '33333333-3333-4333-8333-333333333333'
  const comDesenhos = com({
    mensagens: [
      {
        ...TELA.mensagens[1]!,
        id: 'm9',
        pergunta: null,
        aberta: false,
        ferramentas: [
          {
            nome: 'diagramas_e_telas',
            resumo: 'Telas e diagramas desta resposta',
            fontes: [],
            desenhos: {
              telas: 2,
              diagramas: [{ materialId: MATERIAL, titulo: 'Diagrama da jornada' }],
            },
          },
        ],
      },
    ],
    canvas: { telas: 4, aprovadas: 3, emRevisao: 1, versao: 3, lista: [] },
  })

  test('mostra os cartões do Canvas e do diagrama, sem o "Consultei"', () => {
    render(<Conversa tela={comDesenhos} />)
    expect(screen.getByRole('link', { name: /Canvas · 4 telas · v3/ })).toHaveAttribute(
      'href',
      `/estudio/${ID}/canvas`,
    )
    expect(screen.getByRole('link', { name: /Diagrama da jornada/ })).toHaveAttribute(
      'target',
      '_blank',
    )
    expect(screen.queryByText(/Consultei/)).toBeNull()
  })
})

describe('especialista na conversa (E12)', () => {
  test('mostra o especialista com o modelo e "segunda opinião"', () => {
    render(<Conversa tela={com({ mensagens: [FALA_DO_ESPECIALISTA] })} />)
    const fala = screen.getByText(/É dado de saúde/).closest('article')!
    expect(within(fala).getByText('Especialista em segurança').tagName).toBe('B')
    expect(fala).toHaveTextContent('Especialista em segurança · Claude Sonnet · segunda opinião')
    expect(within(fala).queryByText('Parceiro')).toBeNull()
  })

  test('pedido aberto mostra "está na fila" e Cancelar', () => {
    render(
      <Conversa
        tela={com({
          especialistas: {
            ...TELA.especialistas,
            fila: [
              {
                id: 'p1',
                papel: 'seguranca',
                rotulo: 'Especialista em segurança',
                estado: 'aberto',
              },
            ],
          },
        })}
      />,
    )
    expect(screen.getByText(/está na fila…/).closest('form')).toHaveTextContent(
      'Especialista em segurança está na fila…',
    )
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument()
  })

  test('o chip Especialista abre a folha', async () => {
    render(<Conversa tela={TELA} />)
    await userEvent.click(screen.getByRole('button', { name: 'Especialista' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Chamar especialista')
  })
})

describe('crítico na conversa (E15b)', () => {
  test('mensagem do crítico agrupa os achados', () => {
    render(
      <Conversa
        tela={com({
          mensagens: [
            {
              ...FALA_DO_ESPECIALISTA,
              autor: 'critico',
              papel: 'critico',
              rotulo: 'Crítico · Claude Sonnet',
              quem: 'Crítico · Claude Sonnet',
              texto: 'Revisei a conversa.',
              achados: [
                { classe: 'bloqueador', titulo: 'Qualquer um vê os pacientes.', detalhe: '' },
                { classe: 'importante', titulo: 'Sem limite por celular.', detalhe: '' },
                { classe: 'importante', titulo: 'Fuso não citado.', detalhe: '' },
                { classe: 'sugestao', titulo: 'Ordenar por horário.', detalhe: '' },
              ],
            },
          ],
        })}
      />,
    )
    const fala = screen.getByText('Revisei a conversa.').closest('article')!
    expect(fala).toHaveTextContent('Crítico · Claude Sonnet · independente')
    const grupos = fala.querySelectorAll('details')
    expect([...grupos].map((g) => g.querySelector('summary')!.textContent)).toEqual([
      '1 bloqueador',
      '2 importantes',
      '1 sugestão',
    ])
    expect(grupos[0]).toHaveAttribute('open')
  })

  test('chip Pedir crítica sem plano mostra "Crítico está na fila…"', () => {
    render(
      <Conversa
        tela={com({
          especialistas: {
            ...TELA.especialistas,
            fila: [{ id: 'p9', papel: 'critico', rotulo: 'Crítico', estado: 'aberto' }],
          },
        })}
      />,
    )
    expect(screen.getByRole('button', { name: 'Pedir crítica' })).toBeInTheDocument()
    expect(screen.getByText(/está na fila…/).closest('form')).toHaveTextContent(
      'Crítico está na fila…',
    )
  })

  test('achados com o mesmo título aparecem todos, sem chave repetida', () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <Conversa
        tela={com({
          mensagens: [
            {
              ...FALA_DO_ESPECIALISTA,
              autor: 'critico',
              papel: 'critico',
              rotulo: 'Crítico · Claude Sonnet',
              achados: [
                { classe: 'importante', titulo: 'Fuso.', detalhe: 'A' },
                { classe: 'importante', titulo: 'Fuso.', detalhe: 'B' },
              ],
            },
          ],
        })}
      />,
    )
    expect(screen.getAllByText('Fuso.')).toHaveLength(2)
    expect(erro.mock.calls.flat().join(' ')).not.toMatch(/same key/)
    erro.mockRestore()
  })
})

describe('pacote na conversa', () => {
  test('a mensagem do pacote mostra "N arquivos" e abre a lista de caminhos e do que não entrou', async () => {
    const tela: TelaDaConversa = {
      ...TELA,
      mensagens: [
        {
          ...TELA.mensagens[0]!,
          id: 'mp',
          texto: 'Anexei o pacote CAIS-V2 (2 arquivos).',
          pacote: {
            titulo: 'CAIS-V2',
            total: 2,
            caminhos: ['00-INDEX.md', '11-MILESTONES/M2.md'],
            naoEntraram: [{ caminho: 'logo.png', motivo: 'tipo_nao_aceito' }],
          },
        },
      ],
    }
    render(<Conversa tela={tela} />)
    const resumo = screen.getByText(/CAIS-V2 · 2 arquivos/)
    expect(resumo).toHaveTextContent('1 não entrou')
    await userEvent.click(resumo)
    expect(screen.getByText('11-MILESTONES/M2.md')).toBeVisible()
    expect(screen.getByText(/logo\.png · tipo não aceito/)).toBeVisible()
  })
})

describe('cobertura do turno', () => {
  const comCobertura = (cobertura: { texto: string; tom: 'neutro' | 'aviso' }): TelaDaConversa => ({
    ...TELA,
    mensagens: [{ ...TELA.mensagens[1]!, texto: 'Resposta do turno.', cobertura }],
  })

  test('a linha aparece abaixo da resposta do turno', () => {
    render(
      <Conversa
        tela={comCobertura({ texto: 'Leu 4 arquivos; os outros 33 pelo índice', tom: 'neutro' })}
      />,
    )
    const linha = screen.getByText('Leu 4 arquivos; os outros 33 pelo índice')
    const resposta = screen.getByText('Resposta do turno.')
    expect(resposta.compareDocumentPosition(linha) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(linha).toHaveAttribute('data-tom', 'neutro')
  })

  test('o aviso usa o tom de aviso do kit', () => {
    render(
      <Conversa tela={comCobertura({ texto: 'Não achei: 11-MILESTONES/M9.md', tom: 'aviso' })} />,
    )
    const linha = screen.getByText('Não achei: 11-MILESTONES/M9.md')
    expect(linha).toHaveAttribute('data-tom', 'aviso')
    expect(linha.className).toContain('text-atencao')
  })

  test('sem cobertura, nenhuma linha', () => {
    render(<Conversa tela={TELA} />)
    expect(screen.queryByTestId('cobertura-do-turno')).toBeNull()
  })
})

describe('texto da mensagem', () => {
  test('markdown vira formatação: negrito e lista, sem os asteriscos', () => {
    const tela: TelaDaConversa = {
      ...TELA,
      mensagens: [
        {
          ...TELA.mensagens[1]!,
          texto: '**Li 8 de 13 áreas.**\n\n- **COM**: Comercial\n- **SUP**: Compra',
        },
      ],
    }
    render(<Conversa tela={tela} />)
    expect(screen.getByText('Li 8 de 13 áreas.').tagName).toBe('STRONG')
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(
      expect.arrayContaining(['COM: Comercial', 'SUP: Compra']),
    )
    expect(screen.queryByText(/\*\*/)).toBeNull()
  })
})

describe('rolagem da conversa', () => {
  test('abre na mensagem mais recente', () => {
    const altura = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => 900,
    })
    try {
      render(<Conversa tela={TELA} />)
      expect(screen.getByTestId('rolagem-da-conversa').scrollTop).toBe(900)
    } finally {
      if (altura) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', altura)
      else delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight
    }
  })
})

describe('sessão ao vivo', () => {
  const RESPOSTA = {
    estado: 'Pensando…',
    texto: 'Comecei pela tela.',
    passos: [{ rotulo: 'Leu a.md', estado: 'feito' as const }],
    iniciadaEm: '2026-12-07T19:02:00.000Z',
    ultimoEventoEm: '2026-12-07T19:02:30.000Z',
    semSinal: false,
  }

  test('com a sessão ligada: o chip, o balão ao vivo e nada de "Na fila"', () => {
    render(
      <Conversa
        tela={com({
          espera: 'Na fila: a Fábrica termina outra coisa.',
          aoVivo: { ligada: true, atendenteNoAr: true, resposta: RESPOSTA, versao: 3 },
        })}
      />,
    )
    expect(screen.getByText('Sessão ao vivo')).toBeInTheDocument()
    expect(screen.queryByText('Na fila: a Fábrica termina outra coisa.')).toBeNull()
    expect(screen.getByText('Comecei pela tela.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Parar' })).toBeInTheDocument()
  })

  test('com a sessão desligada, sem chip nem balão', () => {
    render(<Conversa tela={TELA} />)
    expect(screen.queryByText('Sessão ao vivo')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Parar' })).toBeNull()
  })

  test('a mensagem gravada da sessão mostra os passos recolhidos e o custo ao lado da hora', () => {
    const { container } = render(
      <Conversa
        tela={com({
          mensagens: [
            {
              ...TELA.mensagens[1]!,
              id: 'm9',
              ferramentas: [],
              pergunta: null,
              aberta: false,
              texto: 'Desenhei a tela.',
              quando: new Date('2026-12-07T19:06:00.000Z'),
              passos: [
                { rotulo: 'Leu a.md', estado: 'feito' },
                { rotulo: 'Propôs a decisão "x"', estado: 'feito' },
              ],
              custoUsd: 0.41,
            },
          ],
        })}
      />,
    )
    expect(
      screen.getByText('Desenhei a tela.').closest('article')!.querySelector('p'),
    ).toHaveTextContent(/^Parceiro · Claude Opus · 16:06 · US\$ 0,41$/)
    const detalhes = container.querySelector<HTMLDetailsElement>('article details')!
    expect(detalhes.open).toBe(false)
    expect(detalhes.querySelector('summary')).toHaveTextContent(
      'Passos (2) · leu 1 arquivo, propôs 1 decisão',
    )
  })
})
