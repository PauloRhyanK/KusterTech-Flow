import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { limparBanco } from './banco-de-teste'

beforeEach(async () => {
  await limparBanco()
})

afterAll(async () => {
  await db.$disconnect()
})

const novaIdeia = () =>
  db.ideia.create({
    data: {
      titulo: 'Portal Exemplo',
      origem: 'ideia',
      escopo: { conversa: true, clientes: [], projetos: [], padroes: false },
      ferramentas: {},
    },
  })

async function cenario() {
  const ideia = await novaIdeia()
  const canvas = await db.canvas.create({ data: { ideiaId: ideia.id, titulo: 'Portal Exemplo' } })
  const tela = await db.telaDoCanvas.create({
    data: { canvasId: canvas.id, nome: 'Escolher horário', ordem: 1 },
  })
  return { ideia, canvas, tela }
}

describe('modelo de dados do Canvas (E7a)', () => {
  test('cria canvas, tela e versão com os padrões', async () => {
    const { canvas, tela } = await cenario()
    const versao = await db.versaoDaTela.create({
      data: { telaId: tela.id, numero: 1, html: '<main></main>', autor: 'parceiro' },
    })
    expect(canvas).toMatchObject({
      editor: 'flow',
      externoId: null,
      falhasDeSincronia: 0,
      sincronizadoEm: null,
      projetoId: null,
    })
    expect(tela).toMatchObject({ trilha: '', largura: 1440, altura: 900, externoId: null })
    expect(versao).toMatchObject({
      estado: 'proposta',
      resumo: '',
      mudancas: [],
      versaoExterna: null,
      baseId: null,
    })
  })

  test('segunda versão aprovada da mesma tela viola o índice', async () => {
    const { tela } = await cenario()
    await db.versaoDaTela.create({
      data: { telaId: tela.id, numero: 1, html: 'a', autor: 'parceiro', estado: 'aprovada' },
    })
    await expect(
      db.versaoDaTela.create({
        data: { telaId: tela.id, numero: 2, html: 'b', autor: 'parceiro', estado: 'aprovada' },
      }),
    ).rejects.toThrow()
    await db.versaoDaTela.create({
      data: { telaId: tela.id, numero: 3, html: 'c', autor: 'parceiro', estado: 'proposta' },
    })
  })

  test('mesma versaoExterna na mesma tela viola o único', async () => {
    const { tela } = await cenario()
    await db.versaoDaTela.create({
      data: { telaId: tela.id, numero: 1, html: 'a', autor: 'dono_no_doop', versaoExterna: '17' },
    })
    await expect(
      db.versaoDaTela.create({
        data: { telaId: tela.id, numero: 2, html: 'b', autor: 'dono_no_doop', versaoExterna: '17' },
      }),
    ).rejects.toThrow()
  })

  test('apagar a ideia apaga canvas, telas e versões', async () => {
    const { ideia, tela } = await cenario()
    await db.versaoDaTela.create({
      data: { telaId: tela.id, numero: 1, html: 'a', autor: 'parceiro' },
    })
    await db.ideia.delete({ where: { id: ideia.id } })
    expect(await db.canvas.count()).toBe(0)
    expect(await db.telaDoCanvas.count()).toBe(0)
    expect(await db.versaoDaTela.count()).toBe(0)
  })

  test('um canvas por ideia', async () => {
    const { ideia } = await cenario()
    await expect(
      db.canvas.create({ data: { ideiaId: ideia.id, titulo: 'Outro' } }),
    ).rejects.toThrow()
  })
})
