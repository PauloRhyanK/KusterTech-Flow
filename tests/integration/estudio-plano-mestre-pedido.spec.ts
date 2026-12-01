import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { cancelarConsolidacao, pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { consolidarIdeia } from '@/modules/estudio/service'
import {
  AGORA,
  canvasCom,
  ideiaEmConversa,
  prepararAmbiente,
  registro,
  repositorio,
  type Ambiente,
} from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-plano-mestre-pedido@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

const pedir = (ideiaId: string, e: Partial<Parameters<typeof pedirConsolidacao>[2]> = {}) =>
  pedirConsolidacao(
    a.admin,
    ideiaId,
    { projetoId: null, repositorioId: null, temTela: false, ...e },
    AGORA,
  )

describe('pedir a consolidação em plano mestre', () => {
  test('pedir consolidação cria o plano consolidando', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const { planoMestreId } = await pedir(ideiaId, { repositorioId: a.repositorioId })
    const p = await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })
    expect(p).toMatchObject({
      ideiaId,
      estado: 'consolidando',
      projetoId: a.portal,
      repositorioId: a.repositorioId,
      titulo: 'Agenda online da Clínica Exemplo',
      temTela: false,
      rodadasSemODono: 0,
      pedidoPorId: a.admin.usuarioId,
    })
    // a ideia continua em conversa: nenhuma demanda nasce no pedido
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe('explorando')
    expect(await db.demanda.count()).toBe(0)
  })

  test('segundo pedido com o plano em curso não cria outro', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const um = await pedir(ideiaId)
    const dois = await pedir(ideiaId, { titulo: 'Outro título' })
    expect(dois.planoMestreId).toBe(um.planoMestreId)
    expect(await db.planoMestre.count()).toBe(1)
    expect((await db.planoMestre.findFirstOrThrow()).titulo).toBe(
      'Agenda online da Clínica Exemplo',
    )
  })

  test('pendência que bloqueia não impede o pedido', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await registro(ideiaId, 'WhatsApp ou e-mail?', 'pendencia', 'aberta', true)
    await expect(pedir(ideiaId)).resolves.toHaveProperty('planoMestreId')
  })

  test('projeto com motor legado recusa', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await db.projeto.update({ where: { id: a.portal }, data: { motorPadrao: 'legado' } })
    await expect(pedir(ideiaId)).rejects.toThrow(/motor antigo/)
  })

  test('ideia sem projeto exige projeto', async () => {
    const ideiaId = await ideiaEmConversa(a, { projetoId: null })
    await expect(pedir(ideiaId)).rejects.toThrow('Escolha o projeto onde a demanda vai nascer.')
    await expect(pedir(ideiaId, { projetoId: a.portal })).resolves.toHaveProperty('planoMestreId')
    const p = await db.planoMestre.findFirstOrThrow()
    expect(p.projetoId).toBe(a.portal)
  })

  test('repositório de outro projeto recusa', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const outro = (
      await db.projeto.create({
        data: { nome: 'API Exemplo', nomeNormalizado: 'api exemplo', motorPadrao: 'v2' },
      })
    ).id
    const repoDeFora = await repositorio(outro, 2)
    await expect(pedir(ideiaId, { repositorioId: repoDeFora })).rejects.toThrow(
      'Repositório não encontrado.',
    )
  })

  test('tela escolhida sem versão aprovada recusa', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const [aprovada, proposta] = await canvasCom(ideiaId, [['aprovada'], ['proposta']])
    await expect(pedir(ideiaId, { telas: [aprovada!.telaId, proposta!.telaId] })).rejects.toThrow(
      'A tela 2 ainda não foi aprovada.',
    )
    const { planoMestreId } = await pedir(ideiaId, { telas: [aprovada!.telaId] })
    const p = await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })
    expect(p.telas).toEqual([aprovada!.telaId])
    expect(p.temTela).toBe(true)
  })

  test('leitor de outro cliente não pede (sem permissão nem acesso à ideia)', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const outroCliente = (
      await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
    ).id
    const gestor = await db.usuario.create({
      data: { email: 'gestor-loja@local.test', nome: 'Gestor', senhaHash: 'x' },
    })
    await expect(
      pedirConsolidacao(
        { usuarioId: gestor.id, papeis: [{ papel: 'LEITOR', clienteId: outroCliente }] },
        ideiaId,
        { projetoId: null, repositorioId: null, temTela: false },
        AGORA,
      ),
    ).rejects.toThrow()
    expect(await db.planoMestre.count()).toBe(0)
  })

  test('plano aprovado recusa um pedido novo', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const { planoMestreId } = await pedir(ideiaId)
    await db.planoMestre.update({ where: { id: planoMestreId }, data: { estado: 'aprovado' } })
    await expect(pedir(ideiaId)).rejects.toThrow('Este plano já foi aprovado.')
  })

  test('cancelar volta a conversa e guarda as revisões; pedir de novo reabre o mesmo plano', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const { planoMestreId } = await pedir(ideiaId)
    await db.revisaoDoPlanoMestre.create({
      data: {
        planoMestreId,
        numero: 1,
        conteudo: { tipo: 'plano_mestre' },
        hash: 'h',
        estado: 'invalida',
        baseDoPainel: { decisoes: [], telas: [], pendencias: [] },
        motivo: 'inicio',
      },
    })
    await db.planoMestre.update({
      where: { id: planoMestreId },
      data: { estado: 'espera_o_dono', rodadasSemODono: 2, pedidoDoDono: 'x' },
    })
    await cancelarConsolidacao(a.admin, ideiaId, AGORA)
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'cancelado',
    )
    expect(await db.revisaoDoPlanoMestre.count()).toBe(1)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe('explorando')

    const reaberto = await pedir(ideiaId)
    expect(reaberto.planoMestreId).toBe(planoMestreId)
    expect(await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).toMatchObject({
      estado: 'consolidando',
      rodadasSemODono: 0,
      pedidoDoDono: null,
    })
  })

  test('cancelar encerra o turno consolidar aberto como obsoleto', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await pedir(ideiaId)
    const turno = await db.turnoDePlanejamento.create({
      data: {
        ideiaId,
        finalidade: 'consolidar',
        motivo: 'inicio',
        podePerguntar: false,
        workerId: a.workerId,
        reservaExpiraEm: new Date(AGORA.getTime() + 60_000),
        iniciadoEm: AGORA,
      },
    })
    await cancelarConsolidacao(a.admin, ideiaId, AGORA)
    const t = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: turno.id } })
    expect(t.encerradoEm).not.toBeNull()
    expect(t.resultado).toMatchObject({ tipo: 'obsoleto' })
  })

  test('consolidarIdeia continua criando a demanda como antes', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const { demandaId } = await consolidarIdeia(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: null, temTela: false },
      AGORA,
    )
    const d = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(d).toMatchObject({ ideiaId, motor: 'v2', projetoId: a.portal })
    expect(d.descricao).toContain('Paciente marca pelo celular.')
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe(
      'consolidada',
    )
  })

  test('consolidarIdeia com o plano mestre em andamento cancela o plano (revisão #377)', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const { planoMestreId } = await pedir(ideiaId)
    await db.planoMestre.update({ where: { id: planoMestreId }, data: { estado: 'em_critica' } })
    await consolidarIdeia(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: null, temTela: false },
      AGORA,
    )
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'cancelado',
    )
  })

  test('a uma demanda do plano não é cancelada pela própria consolidação', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const { planoMestreId } = await pedir(ideiaId)
    await db.planoMestre.update({ where: { id: planoMestreId }, data: { estado: 'uma_demanda' } })
    await consolidarIdeia(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: null, temTela: false },
      AGORA,
    )
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'uma_demanda',
    )
  })
})
