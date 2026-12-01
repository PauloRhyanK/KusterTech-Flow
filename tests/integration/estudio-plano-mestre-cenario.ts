/**
 * Cenário dos testes do plano mestre (E13a): Clínica Exemplo, Portal Exemplo (motor v2) com um repositório, um
 * worker do Estúdio e uma ideia em conversa com painel e Canvas. Dados fictícios.
 */
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { configurarIdeia, criarIdeia } from '@/modules/estudio/service'
import { criarWorker } from '@/modules/fabrica-operacao/service'
import { limparBanco } from './banco-de-teste'

export const AGORA = new Date('2026-12-01T15:00:00.000Z')
export const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)

export interface Ambiente {
  admin: Sujeito
  clinica: string
  portal: string
  repositorioId: string
  workerId: string
  token: string
}

export async function repositorio(projetoId: string, n: number): Promise<string> {
  return (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(8800 + n),
        instalacaoId: BigInt(1),
        nomeCompleto: `exemplo/portal-${n}`,
        urlHtml: `https://github.com/exemplo/portal-${n}`,
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
}

export async function prepararAmbiente(email: string): Promise<Ambiente> {
  await limparBanco()
  const usuario = await db.usuario.create({ data: { email, nome: 'Paulo', senhaHash: 'x' } })
  const admin: Sujeito = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  const portal = (
    await db.projeto.create({
      data: {
        nome: 'Portal Exemplo',
        nomeNormalizado: 'portal exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  const repositorioId = await repositorio(portal, 1)
  const w = await criarWorker(admin, 'oficina-plano-mestre')
  return { admin, clinica, portal, repositorioId, workerId: w.id, token: w.token }
}

/** Ideia em conversa no Portal Exemplo, com duas decisões aprovadas e um material. */
export async function ideiaEmConversa(
  a: Ambiente,
  o: { projetoId?: string | null } = {},
): Promise<string> {
  const { ideiaId } = await criarIdeia(
    a.admin,
    {
      origem: 'ideia',
      texto: 'Agenda online da Clínica Exemplo',
      clienteId: a.clinica,
      projetoId: o.projetoId === undefined ? a.portal : o.projetoId,
    },
    min(-60),
  )
  await configurarIdeia(
    a.admin,
    ideiaId,
    {
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: 'aprovar_desenho',
      escopo: { clientes: [a.clinica], projetos: [], padroes: false },
      ferramentas: {},
    },
    min(-60),
  )
  await registro(ideiaId, 'Paciente marca pelo celular.', 'decisao', 'aprovada')
  await registro(ideiaId, 'Retorno só até 30 dias.', 'decisao', 'aprovada')
  await db.materialDaIdeia.create({
    data: { ideiaId, tipo: 'referencia', titulo: 'Caderno da recepção', origem: { ref: 'x' } },
  })
  return ideiaId
}

export async function registro(
  ideiaId: string,
  texto: string,
  tipo: 'decisao' | 'pendencia',
  estado: string,
  bloqueia = false,
): Promise<string> {
  return (
    await db.registroDaIdeia.create({
      data: { ideiaId, tipo, texto, estado, bloqueia, origem: { ref: 'teste' } },
    })
  ).id
}

type Estado = 'proposta' | 'aprovada' | 'substituida' | 'antiga' | 'recusada'

/** Canvas da ideia com uma tela por item; cada item é a lista de estados das versões v1..vN. */
export async function canvasCom(
  ideiaId: string,
  telas: Estado[][],
): Promise<{ telaId: string; versoes: string[] }[]> {
  const canvas = await db.canvas.create({ data: { ideiaId, titulo: 'Agenda online' } })
  const criadas: { telaId: string; versoes: string[] }[] = []
  for (const [i, estados] of telas.entries()) {
    const tela = await db.telaDoCanvas.create({
      data: {
        canvasId: canvas.id,
        nome: `Tela ${i + 1} da agenda`,
        trilha: 'Paciente',
        ordem: i + 1,
      },
    })
    const versoes: string[] = []
    for (const [j, estado] of estados.entries()) {
      versoes.push(
        (
          await db.versaoDaTela.create({
            data: {
              telaId: tela.id,
              numero: j + 1,
              html: `<main>Tela ${i + 1} v${j + 1}</main>`,
              autor: 'parceiro',
              estado,
            },
          })
        ).id,
      )
    }
    criadas.push({ telaId: tela.id, versoes })
  }
  return criadas
}
