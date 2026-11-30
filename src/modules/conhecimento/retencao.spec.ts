import { describe, expect, test } from 'vitest'
import { escolherParaApagar } from './retencao'

const AGORA = new Date('2026-12-01T12:00:00Z')
const dia = 86_400_000
const rev = (
  id: string,
  diasAte: number,
  transcrita: boolean,
  criadaHaDias: number,
  tamanho = 100,
) => ({
  id,
  retencaoAte: new Date(AGORA.getTime() + diasAte * dia),
  transcrita,
  criadaEm: new Date(AGORA.getTime() - criadaHaDias * dia),
  tamanho,
})
const folgado = { livres: 900, total: 1000 }

describe('retenção do original (90 dias ou disco cheio)', () => {
  test('vencido sai; não vencido fica com o disco folgado', () => {
    expect(
      escolherParaApagar([rev('a', -1, true, 91), rev('b', 10, true, 80)], AGORA, folgado),
    ).toEqual(['a'])
  })
  test('vencido sai mesmo sem transcrição', () => {
    expect(escolherParaApagar([rev('a', 0, false, 90)], AGORA, folgado)).toEqual(['a'])
  })
  test('disco cheio: sai o transcrito mais antigo até voltar acima do limite, nunca o que espera', () => {
    const r = escolherParaApagar(
      [
        rev('nova', 80, true, 10, 50),
        rev('espera', 85, false, 30, 500),
        rev('velha', 60, true, 30, 50),
        rev('media', 70, true, 20, 50),
      ],
      AGORA,
      { livres: 100, total: 1000 },
    )
    // 100 + 50 (velha) = 150 ≥ 15% de 1000
    expect(r).toEqual(['velha'])
  })
  test('disco cheio sem transcrito para apagar: nada além dos vencidos', () => {
    expect(
      escolherParaApagar([rev('espera', 85, false, 5)], AGORA, { livres: 1, total: 1000 }),
    ).toEqual([])
  })
})
