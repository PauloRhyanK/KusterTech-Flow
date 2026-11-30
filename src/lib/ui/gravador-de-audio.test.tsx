import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { GravadorDeAudio } from './gravador-de-audio'

class GravadorFalso {
  static ultimo: GravadorFalso | null = null
  state: 'inactive' | 'recording' = 'inactive'
  mimeType = 'audio/webm;codecs=opus'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  constructor(public stream: MediaStream) {
    GravadorFalso.ultimo = this
  }
  start() {
    this.state = 'recording'
  }
  stop() {
    if (this.state === 'inactive') return
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['som'], { type: this.mimeType }) })
    this.onstop?.()
  }
}

const parar = vi.fn()
const stream = { getTracks: () => [{ stop: parar }] } as unknown as MediaStream

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false })
  vi.stubGlobal('MediaRecorder', GravadorFalso)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => stream) },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  parar.mockClear()
})

async function comecar() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Gravar áudio' }))
  })
}

describe('GravadorDeAudio', () => {
  test('grava, mostra o tempo e entrega o áudio ao parar', async () => {
    const aoTerminar = vi.fn()
    render(<GravadorDeAudio aoTerminar={aoTerminar} />)
    await comecar()
    act(() => vi.advanceTimersByTime(42_000))
    expect(screen.getByRole('timer')).toHaveTextContent('0:42 / 3:00')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Parar gravação' }))
    })
    expect(aoTerminar).toHaveBeenCalledWith({
      blob: expect.any(Blob),
      duracaoSeg: 42,
      mime: 'audio/webm;codecs=opus',
    })
    expect(parar).toHaveBeenCalled()
  })

  test('para em 180 s com o aviso', async () => {
    const aoTerminar = vi.fn()
    render(<GravadorDeAudio aoTerminar={aoTerminar} />)
    await comecar()
    await act(async () => {
      vi.advanceTimersByTime(180_500)
    })
    expect(aoTerminar).toHaveBeenCalledTimes(1)
    expect(aoTerminar.mock.calls[0]![0].duracaoSeg).toBe(180)
    expect(screen.getByRole('status')).toHaveTextContent('Áudio de até 3 minutos.')
  })

  test('sem MediaRecorder não mostra o microfone', () => {
    vi.stubGlobal('MediaRecorder', undefined)
    render(<GravadorDeAudio aoTerminar={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Gravar áudio' })).toBeNull()
  })

  test('microfone negado mostra como liberar', async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(
      Object.assign(new Error('negado'), { name: 'NotAllowedError' }),
    )
    render(<GravadorDeAudio aoTerminar={vi.fn()} />)
    await comecar()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Sem acesso ao microfone. Libere o microfone para este site no navegador.',
    )
    expect(screen.getByRole('button', { name: 'Gravar áudio' })).toBeInTheDocument()
  })

  test('com aoMensagem, quem usa mostra o erro', async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(
      Object.assign(new Error('negado'), { name: 'NotAllowedError' }),
    )
    const aoMensagem = vi.fn()
    render(<GravadorDeAudio aoTerminar={vi.fn()} aoMensagem={aoMensagem} />)
    await comecar()
    expect(aoMensagem).toHaveBeenCalledWith({
      tipo: 'erro',
      texto: 'Sem acesso ao microfone. Libere o microfone para este site no navegador.',
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('desmontar gravando solta o microfone e não entrega o áudio', async () => {
    const aoTerminar = vi.fn()
    const { unmount } = render(<GravadorDeAudio aoTerminar={aoTerminar} />)
    await comecar()
    act(() => vi.advanceTimersByTime(5_000))
    unmount()
    expect(parar).toHaveBeenCalled()
    expect(aoTerminar).not.toHaveBeenCalled()
  })

  test('MediaRecorder que falha ao criar solta o microfone e avisa', async () => {
    vi.stubGlobal(
      'MediaRecorder',
      class {
        constructor() {
          throw new Error('sem codec')
        }
      },
    )
    render(<GravadorDeAudio aoTerminar={vi.fn()} />)
    await comecar()
    expect(parar).toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Não foi possível gravar agora. Tente de novo.',
    )
    expect(screen.getByRole('button', { name: 'Gravar áudio' })).toBeInTheDocument()
  })
})
