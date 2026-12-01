/**
 * O plano mestre da tela 6 do protótipo (Agenda online da Clínica Exemplo): 4 demandas, 13 critérios e 4 telas.
 * Dados fictícios; os ids vêm de quem usa (testes unitários e de integração).
 */
import type { PlanoMestreProposto } from '../contrato'

export function planoDoPrototipo(ids: {
  repositorioId: string
  /** As 4 telas aprovadas: as 3 primeiras na demanda 2, a quarta na demanda 3. */
  telas: [string, string, string, string]
  /** A pendência aberta que bloqueia ("WhatsApp ou e-mail?"), esperada pela demanda 4. */
  pendenciaId: string
}): PlanoMestreProposto {
  const toca = { dados: 'nenhum', autorizacao: false, dependencias: false, infra: false } as const
  return {
    tipo: 'plano_mestre',
    resumo:
      'Grande demais para uma demanda só. Dividi em quatro. Cada uma só começa quando a anterior estiver no ar.',
    demandas: [
      {
        chave: 'd1',
        titulo: 'Agenda e horários livres',
        objetivo: 'A agenda guarda os horários e mostra os livres.',
        criterios: [
          'Horário marcado some da lista na hora.',
          'Retorno só até 30 dias.',
          'Testes da regra de horário passam.',
        ],
        dependeDe: [],
        telas: [],
        repositorioId: ids.repositorioId,
        aguarda: [],
        toca: { ...toca, dados: 'migracao' },
        foraDoEscopo: ['Pagamento da consulta.'],
      },
      {
        chave: 'd2',
        titulo: 'Marcação pelo paciente',
        objetivo: 'O paciente marca pelo celular.',
        criterios: [
          'Funciona no celular sem login.',
          'Igual ao desenho aprovado (tela 2 v3).',
          'Não pede o motivo da consulta.',
          'Teste no navegador com dados falsos.',
        ],
        dependeDe: ['d1'],
        telas: [ids.telas[0], ids.telas[1], ids.telas[2]],
        repositorioId: ids.repositorioId,
        aguarda: [],
        toca: { ...toca, dados: 'escrita' },
        foraDoEscopo: [],
      },
      {
        chave: 'd3',
        titulo: 'Painel do dia da recepção',
        objetivo: 'A recepção vê e confirma os horários do dia.',
        criterios: [
          'Só a recepção vê o painel.',
          'Confirmar avisa o paciente.',
          'Igual ao desenho aprovado (tela 4 v2).',
        ],
        dependeDe: ['d1'],
        telas: [ids.telas[3]],
        repositorioId: ids.repositorioId,
        aguarda: [],
        toca: { ...toca, dados: 'so_leitura', autorizacao: true },
        foraDoEscopo: [],
      },
      {
        chave: 'd4',
        titulo: 'Confirmação para o paciente',
        objetivo: 'O paciente recebe a confirmação do horário.',
        criterios: [
          'A confirmação sai no canal escolhido.',
          'O paciente pode cancelar pela mensagem.',
          'Teste com o envio falso.',
        ],
        dependeDe: ['d2', 'd3'],
        telas: [],
        repositorioId: ids.repositorioId,
        aguarda: [ids.pendenciaId],
        toca: { ...toca, dados: 'escrita', dependencias: true },
        foraDoEscopo: [],
      },
    ],
  }
}

/**
 * A crítica da tela 7 do protótipo: 1 bloqueador, 2 importantes e 3 sugestões, no contrato do crítico
 * (`respostaDoCriticoSchema`). O veredito do agente fica de lado: vale a política (só `alta` bloqueia).
 */
export function criticaDoPrototipo() {
  return {
    veredito: 'ajustar' as const,
    resumo: 'Um bloqueador na demanda 3; dois riscos para você decidir.',
    achados: [
      {
        gravidade: 'alta' as const,
        texto:
          'Novo: Qualquer usuário do Flow vê os pacientes. A demanda 3 não diz quem pode abrir o painel. É dado de saúde.',
      },
      {
        gravidade: 'media' as const,
        texto: 'Sem limite de pedidos por celular. Alguém pode encher a agenda de pedidos falsos.',
      },
      {
        gravidade: 'media' as const,
        texto:
          'Horário de verão e fuso não citados. Clínica e servidor podem estar em fusos diferentes.',
      },
      { gravidade: 'baixa' as const, texto: 'Mostrar o endereço da clínica na tela 3.' },
      { gravidade: 'baixa' as const, texto: 'Ordenar o painel por horário.' },
      { gravidade: 'baixa' as const, texto: 'Cor diferente para retorno.' },
    ],
  }
}
