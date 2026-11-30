# Fábrica 2.0 — M6: tirar o Warren e passar o escritório para o motor novo

> Para aprovação do dono antes de construir. Base: arquitetura F2 (§12.1, critérios de aposentadoria) e o
> estado real de 30/11/2026.

**Objetivo:** todo projeto ativo usa o motor novo; o Warren (e a fila/despachante do kit antigo) é desligado
sem perder histórico; o escritório desenhado mostra o trabalho do motor novo.

## Estado real (30/11)

| Item | Situação |
|---|---|
| Projetos no motor novo | 1 (KusterTech Flow) |
| Projetos ainda no legado | 7 (Agroflow, CAIS v2, Flow.ia, Fábrica 2.0 — testes, Igreja Paraíso, Motor adaptativo, WhatsApp Door) |
| Demandas abertas no legado | 5: 3 já no ar esperando fechar, 2 em andamento (WhatsApp Door, CAIS v2) |
| Warren | ativo na oficina (`warren.service`), mandando o retrato ao Flow a cada poucos minutos |
| Escritório (`/fabrica`) | lê só o retrato do Warren |

## Como vai ser

### M6a — Conferência por projeto (pré-requisitos do motor novo)
Script `fabrica-operacao motor-conferir <projeto>` que diz, por repositório: GitHub App instalada, `.fabrica/config.json`
com `verificacao` e `preparo` (o que o motor novo usa para conferir o código), publicação configurada (fila ou
versão automática), worker sabe clonar. Resultado: uma lista do que falta em cada projeto, para corrigir antes
da virada. Sem isso o motor novo travaria na primeira etapa (foi o que vimos no aceite com o `preparo`).

### M6b — Escritório no motor novo (mesmo visual)
O escritório continua igual (prédio, andares, personagens), mas monta o retrato a partir das tabelas do motor
novo: cada demanda v2 em andamento é um andar; as etapas e turnos (planejador, crítico, engenheiro, revisor,
verificação, teste no navegador) viram os personagens; o worker da oficina e a fila aparecem como hoje. O
retrato do Warren deixa de ser a fonte; os andares antigos ficam como histórico enquanto houver demanda legada.
Tela existente com dado novo: confiro no navegador e mando as capturas; se algo visual mudar, mostro antes.

### M6c — Virada dos projetos
Depois da conferência, `motorPadrao = v2` nos projetos (a lista vem para você aprovar). Demanda nova já nasce
no motor novo; as 5 abertas no legado terminam no legado (não migram no meio). Retorno: voltar `motorPadrao`.

### M6d — Drenar e desligar o Warren
Quando não houver demanda legada aberta: parar e desabilitar (sem desinstalar) `warren.service`, a fila e o
despachante antigos na oficina; dump do banco do Warren no backup; o Flow para de aceitar o retrato antigo
(responde "aposentado") e o escritório mostra só o motor novo. Retorno documentado: reabilitar os serviços.

### M6e — Histórico
O histórico do Warren que já está no Flow (retratos, intervalos, custos) fica para consulta, só leitura. O
Seeds do repositório do Flow vira histórico: as issues abertas viram demandas no Flow (com a origem), e o
`sd` deixa de ser usado para trabalho novo.

### M6f — Limpeza (depois de 14 dias sem o Warren)
Remover do código os caminhos que só existiam por causa do Warren (recepção do retrato, despachante e fila do
kit antigo, integrações de PR do Warren), cada remoção num PR com revisão. Antes disso, nada é apagado.

## Riscos

- Projeto de cliente com verificação sem `preparo` trava na primeira etapa: a M6a pega isso antes.
- Projetos sem publicação automática dependem da fila de publicação (já existe e funciona).
- Desligar o Warren com demanda legada aberta perderia trabalho: a M6d só roda com zero abertas.

## Decisões que preciso de você

1. Virar **todos** os projetos de uma vez, depois que a conferência passar (recomendo), ou um por vez?
2. Seeds no repositório do Flow: parar de usar e trazer as issues abertas como demandas (recomendo)?
3. Escritório: manter o visual atual com os dados do motor novo (recomendo) ou quer mudar algo nele?

## Aprovação

- 30/11/2026: dono aprovou o plano com as três recomendações (virar todos os projetos de uma vez depois da
  conferência; Seeds vira histórico com as issues abertas como demandas; escritório com o visual atual).

## Execução (30/11/2026)

- **M6a/M6c:** os 8 projetos com `motorPadrao = v2`; `.fabrica/config.json` com `verificacao` e `preparo` nos
  repositórios de cliente (ChurchManager#126, igreja-paraiso#9, motor-adaptativo-apolices#89).
- **Drenagem:** nenhuma demanda legada aberta. WhatsApp Door continua no motor novo (169fb624); duplicadas
  encerradas; Relatos conferida no ar pelo dono; Modo editor segue na demanda v2 569582d7.
- **O que só o kit antigo fazia:** a busca com IA e o conserto de publicação passaram ao worker novo (#330,
  #332; a busca roda como o agente isolado, nunca junto com uma tarefa). O atendente do Decidir não foi
  portado: ele só respondia conversas que o próprio Warren criava.
- **M6b:** escritório e Início leem o motor novo pela mesma função (`retratoAtual`, #331).
- **M6d:** `fabrica-fila` e `warren.service` parados e desabilitados (não desinstalados); banco do Warren em
  `~/backups/2026-11-30/warren-final.tar.gz` na oficina; token "Oficina" da fonte antiga revogado (o Flow
  recusa o retrato antigo); 21 PRs de registro do Warren fechados.
- **Retorno:** reabilitar os serviços (`systemctl --user enable --now fabrica-fila`,
  `sudo systemctl enable --now warren`) e criar um token novo em Configurações → Fábrica de agentes.
- **M6e:** Seeds vira histórico. FLOW-bd28 e FLOW-7fff fechadas (já entregues). Incrementos 4, 5a, 5b, 6 e 7
  ficaram abertos no Seeds: a reforma de 18/11 congelou ambientes, homologação e publicação com autorização,
  e o Início substituiu a Visão Geral; virar demanda faria a Fábrica trabalhar em escopo cortado. Decisão do
  dono pendente.
- **M6f:** limpeza do código do Warren a partir de 14/12/2026.
