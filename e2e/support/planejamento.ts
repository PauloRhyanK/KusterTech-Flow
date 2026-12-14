/**
 * Semeia direto no banco uma demanda do motor v2 parada na vez do dono em "Planejar comigo".
 * `limparDemandasNoBanco` apaga tudo (mensagens, plano e revisões saem em cascata).
 */
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'

async function criarDemandaV2NoBanco(
  projetoId: string,
  repo: string,
  titulo: string,
): Promise<string> {
  const repositorio = await db.repositorioGitHub.findFirstOrThrow({
    where: { nomeCompleto: repo },
    select: { id: true },
  })
  const { id } = await db.demanda.create({
    data: {
      projetoId,
      repositorioId: repositorio.id,
      titulo,
      nivel: 'PLANEJAR_COMIGO',
      motor: 'v2',
      temTela: false,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as never,
      etapaAtual: 'recebida',
    },
    select: { id: true },
  })
  return id
}

export async function criarPlanejamentoComPerguntaNoBanco(
  projetoId: string,
  repo: string,
  e: {
    titulo: string
    pergunta: string
    contexto: string
    opcoes: { rotulo: string; consequencia: string; recomendada: boolean }[]
  },
): Promise<{ id: string }> {
  const id = await criarDemandaV2NoBanco(projetoId, repo, e.titulo)
  await db.mensagemDoPlanejamento.create({
    data: {
      demandaId: id,
      autor: 'fabrica',
      tipo: 'pergunta',
      texto: e.pergunta,
      pergunta: { contexto: e.contexto, opcoes: e.opcoes },
    },
  })
  return { id }
}

export async function criarPlanejamentoCriticadoNoBanco(
  projetoId: string,
  repo: string,
  e: { titulo: string; objetivo: string },
): Promise<{ id: string }> {
  const id = await criarDemandaV2NoBanco(projetoId, repo, e.titulo)
  await db.planoOperacional.create({
    data: {
      demandaId: id,
      revisoes: {
        create: {
          numero: 1,
          estado: 'criticada',
          hash: `e2e-${id}`,
          conteudo: {
            objetivo: e.objetivo,
            entregas: ['Página Custos'],
            foraDoEscopo: [],
            riscos: [],
            estimativa: { etapas: 1, horas: 1, cota: 'baixa' },
          },
          etapasPropostas: [
            {
              chave: 'custos',
              tipo: 'implementacao',
              arquivos: ['src/custos/**'],
              verificacao: 'pnpm test',
            },
          ],
          problemas: [],
          critica: { veredito: 'aprovado', achados: [] },
        },
      },
    },
  })
  return { id }
}
