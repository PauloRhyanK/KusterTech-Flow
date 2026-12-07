import { describe, expect, it, vi } from 'vitest'
import { FERRAMENTAS_DA_SESSAO, lerEntradaDaFerramenta } from './ferramentas-da-sessao'

// só as regras de entrada: nada aqui toca o banco
vi.mock('@/lib/db', () => ({ db: {} }))

describe('ferramentas da sessão ao vivo: entrada', () => {
  it('lista as ferramentas da spec', () => {
    expect([...FERRAMENTAS_DA_SESSAO].sort()).toEqual(
      [
        'abrir_pendencia',
        'chamar_especialista',
        'conhecimento',
        'demandas_parecidas',
        'gravar_diagrama',
        'gravar_tela',
        'ler_material',
        'ler_projeto',
        'perguntar',
        'propor_decisao',
        'registrar_material',
      ].sort(),
    )
  })

  it('decisão de 900 caracteres sai com 500', () => {
    const r = lerEntradaDaFerramenta('propor_decisao', { texto: 'a'.repeat(900) })
    expect('dados' in r && (r.dados as { texto: string }).texto).toHaveLength(500)
  })

  it('tela com resumo de 300 sai com 120', () => {
    const r = lerEntradaDaFerramenta('gravar_tela', {
      nome: 'Agenda',
      trilha: 'Paciente',
      html: '<main>x</main>',
      resumo: 'r'.repeat(300),
    })
    expect('dados' in r && (r.dados as { resumo: string }).resumo).toHaveLength(120)
  })

  it('pergunta com 5 opções volta erro', () => {
    const r = lerEntradaDaFerramenta('perguntar', {
      texto: 'Qual?',
      opcoes: ['a', 'b', 'c', 'd', 'e'],
      bloqueia: false,
    })
    expect(r).toHaveProperty('erro')
  })

  it('nome desconhecido volta erro', () => {
    expect(lerEntradaDaFerramenta('apagar_tudo', {})).toEqual({
      erro: 'Ferramenta desconhecida: apagar_tudo.',
    })
  })

  it('leitura usa o pedido de hoje (consulta de 1 a 300)', () => {
    expect(lerEntradaDaFerramenta('conhecimento', { consulta: 'retorno' })).toEqual({
      dados: { ferramenta: 'conhecimento', consulta: 'retorno' },
    })
    expect(lerEntradaDaFerramenta('conhecimento', { consulta: '' })).toHaveProperty('erro')
  })
})
