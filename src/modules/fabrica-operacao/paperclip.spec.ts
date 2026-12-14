import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { clientePaperclip, configurarPaperclip, decidirMotor } from './paperclip'

const empresa = '83ad3c55-8aff-4140-9f43-7b0fcd5e22ca'
const demanda = '75b039aa-ed44-4d46-ac17-7897b82b4a70'
const tarefa = '975dbfee-1067-4036-b351-5380434672b7'
const env = {
  NODE_ENV: 'test' as const,
  PAPERCLIP_URL: 'https://paperclip.example/',
  PAPERCLIP_EMPRESA: empresa,
  PAPERCLIP_CANAL: 'flow/entregas',
  PAPERCLIP_TOKEN: 'teste',
  PAPERCLIP_PACOTE_CHAVE: Buffer.alloc(32, 1).toString('base64'),
  PAPERCLIP_REPOSITORIOS: 'Time/Produto',
}
const config = () => configurarPaperclip(env)!
const entrada = {
  empresa,
  canal: 'flow/entregas',
  repositorio: 'Time/Produto',
  escopo: 'Corrigir a lista.',
}
const issue = {
  id: tarefa,
  companyId: empresa,
  channel: entrada.canal,
  identifier: 'PC-1',
  kvLabels: { 'flow.demanda': demanda },
  status: 'todo',
  claimAttemptCount: 0,
  claimEpoch: 0,
  claimLeaseExpiresAt: null,
}

describe('admissão Paperclip', () => {
  it('exige opção explícita e repositório permitido', () => {
    expect(decidirMotor('v2', false, config(), 'Time/Produto')).toBe('v2')
    expect(decidirMotor('legado', true, config(), 'Time/Produto')).toBe('paperclip')
    expect(() => decidirMotor('v2', true, config(), 'Time/Outro')).toThrow('habilitado')
    expect(() => decidirMotor('v2', true, null, 'Time/Produto')).toThrow('habilitado')
  })

  it('recusa HTTP fora do loopback e credenciais embutidas na URL', () => {
    expect(configurarPaperclip({ ...env, PAPERCLIP_URL: 'http://paperclip.example' })).toBeNull()
    expect(
      configurarPaperclip({ ...env, PAPERCLIP_URL: 'https://a:b@paperclip.example' }),
    ).toBeNull()
  })

  it('aceita HTTP só no nome interno do serviço na rede do Docker', () => {
    expect(configurarPaperclip({ ...env, PAPERCLIP_URL: 'http://paperclip:3100' })?.url).toBe(
      'http://paperclip:3100',
    )
    expect(
      configurarPaperclip({ ...env, PAPERCLIP_URL: 'http://paperclip.example:3100' }),
    ).toBeNull()
    expect(configurarPaperclip({ ...env, PAPERCLIP_URL: 'http://outro:3100' })).toBeNull()
  })

  it('repete a submissão com a mesma chave e o mesmo conteúdo após perder a resposta', async () => {
    const buscar = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('conexão fechada'))
      .mockResolvedValueOnce(Response.json({ tasks: [{ issue }] }))
    const pc = clientePaperclip(config(), buscar)
    await expect(pc.enviar(demanda, entrada)).rejects.toThrow()
    await expect(pc.enviar(demanda, entrada)).resolves.toBe(tarefa)
    const [url, options] = buscar.mock.calls[0]!
    expect(buscar.mock.calls[1]![1]?.body).toBe(options?.body)
    expect(url).toBe(`https://paperclip.example/api/companies/${empresa}/issues/batch`)
    expect(JSON.parse(String(options?.body))).toMatchObject({
      channel: entrada.canal,
      idempotencyKey: `kustertech:flow:${demanda}`,
      tasks: [{ key: demanda, labels: { 'flow.demanda': demanda } }],
    })
  })

  it('recusa encaminhar para repositório retirado do recorte', async () => {
    const buscar = vi.fn<typeof fetch>()
    const semRepos = configurarPaperclip({ ...env, PAPERCLIP_REPOSITORIOS: '' })!
    await expect(clientePaperclip(semRepos, buscar).enviar(demanda, entrada)).rejects.toThrow(
      'habilitado',
    )
    expect(buscar).not.toHaveBeenCalled()
  })

  it('projeta a sessão, a intervenção e métricas reportadas sem inferir entrega', async () => {
    const resumo = JSON.stringify({
      protocolo: 'flow.paperclip.v1',
      tarefaId: tarefa,
      tentativa: 1,
      epoch: 3,
      resumo: 'Teste passou',
      metricas: { segundos: 10, entrada: 150, cache: 100 },
      evidencias: ['git diff --check: código 0'],
    })
    const buscar = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        issue: { ...issue, status: 'done', claimAttemptCount: 1, claimEpoch: 3 },
        interactions: [{ status: 'pending', prompt: 'Conferir o diff' }],
        comments: [
          {
            body: JSON.stringify({
              mensagem: resumo,
              assinatura: createHmac('sha256', config().chavePacote)
                .update('resultado:' + resumo)
                .digest('hex'),
            }),
          },
          {
            body: JSON.stringify({
              mensagem: resumo.replace('Teste passou', 'Forjado'),
              assinatura: '0'.repeat(64),
            }),
          },
        ],
      }),
    )
    expect(await clientePaperclip(config(), buscar).ler(demanda, entrada, tarefa)).toMatchObject({
      status: 'done',
      tentativas: 1,
      intervencoes: ['Conferir o diff'],
      resultado: { resumo: 'Teste passou', metricas: { entrada: 150, cache: 100 } },
    })
    expect(buscar.mock.calls[0]?.[0]).toContain('/issues/' + tarefa + '?view=thread')
  })

  it('recusa leitura de tarefa vinculada a outra demanda', async () => {
    const buscar = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        issue: { ...issue, kvLabels: { 'flow.demanda': 'outra' } },
      }),
    )
    await expect(clientePaperclip(config(), buscar).ler(demanda, entrada, tarefa)).rejects.toThrow()
  })
})
