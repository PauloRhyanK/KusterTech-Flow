import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test } from 'vitest'
import type { OpcaoDaFila } from '@/modules/fabrica-operacao/contas'
import { CampoDaFila } from './campo-da-fila'

const RESERVA: OpcaoDaFila = {
  chave: 'fabrica-reserva',
  rotulo: 'Claude reserva',
  tipo: 'assinatura',
}
const CHAVE: OpcaoDaFila = { chave: 'fabrica-api', rotulo: 'Chave de API', tipo: 'api' }
const CLIENTE: OpcaoDaFila = { chave: 'fabrica-api-2', rotulo: 'Chave do cliente X', tipo: 'api' }

function Campo({
  inicial,
  tetosIniciais = {},
}: {
  inicial: string[]
  tetosIniciais?: Record<string, string>
}) {
  const [contas, setContas] = useState(inicial)
  const [tetos, setTetos] = useState(tetosIniciais)
  return (
    <form aria-label="fila">
      <CampoDaFila
        id="t"
        opcoes={[RESERVA, CHAVE, CLIENTE]}
        contas={contas}
        aoMudarContas={setContas}
        tetos={tetos}
        aoMudarTeto={(conta, teto) => setTetos((t) => ({ ...t, [conta]: teto }))}
      />
    </form>
  )
}

describe('CampoDaFila: teto por chave', () => {
  test('com duas chaves na fila, cada uma tem o seu "até US$"; a assinatura não tem', () => {
    render(<Campo inicial={['fabrica-reserva', 'fabrica-api', 'fabrica-api-2']} />)
    expect(screen.getByLabelText('Teto de Chave de API')).toBeRequired()
    expect(screen.getByLabelText('Teto de Chave do cliente X')).toBeRequired()
    expect(screen.queryByLabelText('Teto de Claude reserva')).toBeNull()
    expect(screen.getAllByRole('spinbutton')).toHaveLength(2)
  })

  test('o bloco de teto único não existe mais', () => {
    render(<Campo inicial={['fabrica-reserva', 'fabrica-api']} />)
    expect(screen.queryByLabelText(/Gastar até/)).toBeNull()
    expect(screen.queryByText(/Gastar até/)).toBeNull()
  })

  test('só assinatura na fila: nenhum campo de teto', () => {
    render(<Campo inicial={['fabrica-reserva']} />)
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
  })

  test('cada campo envia teto:<conta> com o que foi digitado', async () => {
    render(
      <Campo inicial={['fabrica-api', 'fabrica-api-2']} tetosIniciais={{ 'fabrica-api': '30' }} />,
    )
    await userEvent.type(screen.getByLabelText('Teto de Chave do cliente X'), '20')
    const form = new FormData(screen.getByRole('form', { name: 'fila' }) as HTMLFormElement)
    expect(form.get('teto:fabrica-api')).toBe('30')
    expect(form.get('teto:fabrica-api-2')).toBe('20')
    expect(form.getAll('contas')).toEqual(['fabrica-api', 'fabrica-api-2'])
  })

  test('tirar a chave tira o campo e o teto dela do envio', async () => {
    render(
      <Campo
        inicial={['fabrica-api', 'fabrica-api-2']}
        tetosIniciais={{ 'fabrica-api': '30', 'fabrica-api-2': '20' }}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Tirar Chave do cliente X' }))
    expect(screen.queryByLabelText('Teto de Chave do cliente X')).toBeNull()
    const form = new FormData(screen.getByRole('form', { name: 'fila' }) as HTMLFormElement)
    expect(form.get('teto:fabrica-api-2')).toBeNull()
    expect(form.get('teto:fabrica-api')).toBe('30')
  })
})
