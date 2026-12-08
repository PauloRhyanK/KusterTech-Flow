# Reorganização do Flow: uma conversa, um plano, uma sessão de agente — desenho

**Data:** 07/12/2026
**Estado:** desenho aprovado pelo dono seção a seção em 07/12/2026; spec escrita aprovada por ele em 07/12/2026.
**Origem:** brainstorming de 07/12/2026 com levantamento do código (`main` 33bd6fc7) e da produção (somente leitura).
**Relação com outros documentos:** as decisões novas ficam na emenda de 07/12 de [`docs/decisoes-aprovadas.md`](../../decisoes-aprovadas.md) (D90–D99). Esta spec é o guarda-chuva. Cada fase da seção 10 tem plano próprio em `docs/superpowers/plans/`, e cada tela nova tem desenho próprio aprovado antes do código (D74).

---

## 1. Problema

O dono descreveu assim: "a fábrica está muito bagunçada, estou tendo que resolver problema o tempo todo, nada funciona como deveria". As dores são três:

- **(a)** Demanda travando.
- **(b)** Não saber em que pé as coisas estão: ele se perde entre as telas.
- **(c)** Conversar e planejar no Flow não funciona. O Estúdio "não faz nada".

O levantamento de 07/12 mostrou as causas.

**O que funciona:**
- PR aberto por sessão do Claude Code chega ao ar em cerca de 30 min (mediana desde a D87). Nos últimos 14 dias, 90 das 153 demandas nasceram assim.
- O "Planejar comigo" aprova 40 de 44 planos, com mediana de 3 versões.
- A publicação leva de 2 a 3 min.

**O que está repartido:** depois da entrada única (`abrirDemanda`, `src/modules/demandas/service.ts:226`), a mesma entrega existe em várias cópias:
- 5 noções de etapa: marco da `Demanda`, `ParteDaDemanda`, `EtapaOperacional`, `EtapaDoRoteiro` e `EtapaDoModelo`;
- 3 planos com o mesmo ciclo: `RevisaoDoPlano`, `PlanoMestre` e `Roteiro`;
- 3 conversas: Decidir, `MensagemDoPlanejamento` e `MensagemDaIdeia`;
- cerca de 10 filas;
- um "espera você" montado a partir de cerca de 7 fontes, com 13 tipos de item;
- 5 telas para uma mesma demanda;
- cerca de 110 estados.

Um sincronizador copia o estado da etapa para a demanda a cada 30 s. Quando a cópia não se aplica, a demanda para em silêncio.

**O Estúdio:**
- Recusava a resposta inteira do agente por um campo longo: 13 de 13 desenhos descartados, e o Canvas está vazio em produção. O conserto está nos PRs #462 e #464, ainda na fila.
- O agente só propõe. Plano mestre e roteiro dependem de cliques e nunca rodaram em produção.
- Cada falha vira 30 min de silêncio e, depois, "falhou três vezes".

**A operação:**
- Nas 15 h seguintes à D87, 41% das execuções (27 de 66) falharam por máquina: imagem que não baixa, prazo estourado, login vencido.
- Uma falha de rede na publicação de um cliente virou um item no Decidir pedindo ao dono "confira o servidor". Bastava tentar de novo.

**O legado:**
- `Projeto.motorPadrao` nasce `'legado'` e não há tela para trocá-lo.
- `fabrica/scripts` tem 21 mil linhas fora dos testes.
- O kit está clonado 3 vezes.
- Há 18 tabelas congeladas.

**Por que os planos anteriores não resolveram:** cada um consertou um problema local acrescentando regras ao mesmo laço. Foram cerca de 12 planos grandes entre 27/11 e 07/12.

## 2. Objetivo e resultado esperado

O Flow é a central do dono. Nele ele vê os clientes, recebe demandas, organiza o que tem para fazer e o que sabe, e põe os agentes para trabalhar. Tudo segue um fluxo único que anda sozinho e que ele acompanha sem se perder.

**Sucesso, observável:**

1. O dono aparece em três momentos só: aprovar um plano, responder uma decisão de negócio e conferir uma tela nova. Nenhum item de falha técnica chega a ele.
2. Ao abrir o Início, em poucos segundos ele sabe se precisa fazer algo e quanto falta em cada plano.
3. Um plano grande, mandado numa conversa, sai dividido em demandas com ordem e telas desenhadas. Depois de um "aprovar", ele chega ao ar sem outro clique.
4. Uma falha de máquina, rede, login ou publicação é resolvida pelo plantão. O dono só fica sabendo pelo placar.
5. O sistema fica menor: menu com 4 entradas, um tipo de etapa, uma conversa e um plano.

## 3. Decisões do dono (07/12/2026)

Estados conforme o método do dono: APROVADO, SUGERIDO, A INVESTIGAR, EM ABERTO, ADIADO, SUPERADO.

| Id | Decisão | Estado |
|---|---|---|
| R1 | O Estúdio vira uma sessão de agente de verdade, com o motor de um CLI de agente, dentro do Flow. Ela abre demandas e divide planos sozinha, vive dentro de um projeto ou de uma demanda em andamento, e o dono conversa pelo Flow, no computador e no celular. As sessões no Mac continuam como hoje. | APROVADO |
| R2 | Conversas por assunto, como as sessões do Claude Code. Cada demanda em andamento tem a sua. | APROVADO |
| R3 | Problema operacional não vai ao Decidir: um agente de plantão resolve. | APROVADO |
| R4 | Cerca do plantão (seção 6.3). | APROVADO |
| R5 | O dono aprova uma vez o plano dividido (demandas, ordem, telas). A Fábrica executa o resto e só volta por negócio ou para conferir tela pronta. | APROVADO |
| R6 | Início na opção A: espera você, planos andando, placar do dia. | APROVADO |
| R7 | Caminho 1: uma sessão de agente para tudo. O Flow é a torre de controle. | APROVADO |
| R8 | A conversa começa no ChatGPT (Codex) e troca para o Claude quando a cota acaba, avisando na conversa. | APROVADO |
| R9 | O Doop fica desligado. O Canvas continua como conjunto de telas HTML do projeto (seção 6.1). | APROVADO (com a P1) |
| R10 | Os módulos congelados desde 18/11 são apagados na fase 4, com backup. | APROVADO |
| R11 | Durante a migração, nada grande novo entra no motor antigo. | APROVADO |

Correspondência com a emenda de 07/12 em `docs/decisoes-aprovadas.md`: R1, R2 e R8 → D90; R5 → D91; R3 e R4 → D92; R6 → D93; R7 → D94; máquinas (seção 7) → D95; menu (seção 4) → D96; R9 → D97; R10 → D98; R11 → D99.

Caminhos rejeitados: "conversa nova com o motor atual" (resolve só a dor c) e "só arrumar a casa" (mantém o Estúdio como formulário, contra a R1).

Compatibilidade com as decisões de 07/12 de outras sessões:
- **D88** (plano técnico não vai ao dono) continua valendo. O plano que o dono aprova (R5) é o de produto, saído da conversa. O plano técnico de cada demanda fica dentro da sessão de construção.
- **D89** (`fila-direta` para PR já revisado pela sessão) continua valendo.

## 4. As peças

O Flow passa a ter seis peças. O agente é sempre uma **sessão**.

| Peça | O que é | Substitui |
|---|---|---|
| **Projeto** | Cliente, repositórios, conhecimento (K1/K2), publicação. | Continua. Clientes, Conhecimento e Publicação passam a ficar dentro do projeto. |
| **Conversa** | O dono e um agente, por assunto. Ligada a um projeto, a uma demanda ou a nada (ideia nova). Guarda mensagens, anexos, materiais, decisões (com os estados da seção 3) e o plano vivo. | `Ideia`, `MensagemDaIdeia`, `RegistroDaIdeia`, `MaterialDaIdeia`, `PacoteDaIdeia`, `PedidoDeEspecialista`, `MensagemDoPlanejamento`, `TurnoDePlanejamento` de conversa, e `Conversa`/`Mensagem` do Decidir |
| **Plano** | O que a conversa decidiu: demandas, ordem, dependências, critérios de aceite e telas aprovadas. É aprovado uma vez. | `PlanoMestre`, `RevisaoDoPlanoMestre`, `Roteiro`, `RevisaoDoRoteiro`, `EtapaDoRoteiro`, `DecisaoSobreAchado` |
| **Demanda** | Uma entrega até o ar. Fases simples: na fila, construindo, revisão, no ar. Tem partes por repositório (D79). | Marcos em JSON, `ModeloDeEtapas`/`EtapaDoModelo`, `EtapaOperacional`, `RevisaoDoPlano`; o sincronizador etapa → demanda |
| **Espera você** | Uma lista só, gravada e não calculada. Tem 3 tipos: aprovar plano, decisão de negócio e conferir tela. Cada item aponta para a sua conversa. | Os 13 tipos do Decidir lidos de 7 fontes; `CartaoDeFecho` |
| **Aparelho** | Uma máquina (oficina, Mac, VPS) com vagas e contas. Todas iguais. | Worker com token × aparelho; `Recurso` sem ligação; os 3 clones do kit |

A **sessão de agente** é um processo de CLI de agente (Claude Code, Codex) rodando num aparelho. Ela trabalha de três jeitos: conversa, construção e plantão (seção 6).

A **esteira** fica como está: PR → revisão → fila do main (`ItemDaFila`) → merge pela App → publicação (`PedidoDePublicacao`) → conferência da versão (D76) → no ar (D77), mais a rodada da noite (D86/D87).

**Menu:** Início · Conversas · Projetos · Máquinas, mais Configurações.

## 5. Do pedido ao ar

**Entradas:**
- O dono abre uma conversa.
- Uma sessão no Mac abre um PR com `fila` ou `fila-direta`, e ele vira demanda direto, como hoje.
- Pedido de usuário ou relato vira uma conversa em que o agente analisa e recomenda. Bug claro vira demanda sem o dono. Pedido de funcionalidade vira "decisão de negócio" no Espera você, com recomendação.
- Erro do GlitchTip e rodada da noite vermelha vão ao plantão.

**Caminho principal:**

1. **Conversa.** O agente segue o método de planejamento do dono (seção 6.1).
   - Investiga o projeto, o conhecimento e os anexos.
   - Conversa com uma decisão por vez, desenha telas e fluxos e monta o plano.
   - Antes de mostrar o plano, um segundo agente de outro motor o revisa **uma vez**, classificando os achados em bloqueador, importante e sugestão. Só o bloqueador volta para a conversa. Não há laço de versões.
2. **Aprovar.** O plano aparece como cartão na conversa e no topo do Início, e o dono aprova uma vez.
   - Conserto de código do plantão não precisa de aprovação (R4).
   - Bug claro de pedido de usuário também não, desde que não tenha tela nem decisão de negócio.
3. **Construir.** Quando as dependências estão no ar, cada demanda ganha uma sessão de construção (seção 6.2): teste, código, PR.
   - Outro agente revisa o PR.
   - Correção pedida volta para **a mesma sessão**, que continua de onde parou, em até 3 voltas.
   - Depois da 3ª volta, a sessão refaz a parte com o modelo forte. Se ainda assim não sair, vai ao plantão.
   - Só vira decisão de negócio se a causa for de produto.
4. **Entregar.** Esteira de hoje.
   - No ar, a barra do plano anda e a próxima demanda é liberada.
   - Demanda com tela nova vira "conferir tela", com as capturas do teste no navegador.

**Em qualquer ponto:**
- Falha técnica vai ao plantão.
- Mudança no meio: o dono escreve na conversa da demanda ou do plano. O agente diz onde a mudança entra, segura o que for afetado e, se o escopo mudar, pede um novo "aprovar".

## 6. As sessões

### 6.1 Conversa

**Motor:**
- ChatGPT pela conta Codex, com o modelo padrão configurado na conta, primeiro.
- Quando a cota acaba, Claude Opus, com a frase da troca escrita na conversa (R8).
- A revisão única do plano roda no outro motor, quando ele tiver cota. Sem cota, roda no mesmo motor com outro modelo.
- O dono pode escolher o motor na conversa. Nunca há troca em silêncio.

**Método:** o método de planejamento do dono ("Planejar comigo — contexto operacional", v1.0, 07/12/2026) é o roteiro da sessão.
- Uma decisão por vez, com opções e recomendação.
- Plano vivo e registro de decisões com estados.
- Crítica classificada.
- Modos de profundidade (rápido, feature, projeto completo, estratégico).
- Handoff que outro agente executa sem a conversa.

O texto tem nome do dono e de clientes, então **não vai para o repositório público**. Fica como configuração no Flow (Configurações › Método de planejamento), editável pelo dono. O repositório traz só um padrão genérico.

**Tela da conversa:**
- À esquerda, o chat, com texto, imagem, áudio transcrito e anexos de qualquer tamanho, inclusive zip.
- À direita, o plano vivo: objetivo, entregas, decisões com estado, pendências e telas.
- Desenho próprio antes do código (D74).

**Ferramentas:**
- ler o projeto (cópia só de leitura);
- conhecimento (K1/K2);
- demandas parecidas;
- ler os anexos inteiros, por índice e por pasta, sem limite de 3 rodadas;
- Archify;
- gravar telas HTML;
- pesquisa web e navegador, quando o dono liberar na conversa.

**Ações no Flow:** propor plano, pedir decisão, registrar decisão e anexar tela. "Abrir demandas" só acontece pelo plano aprovado.

**Projeto obrigatório para aprovar:** um plano só pode ser aprovado numa conversa ligada a um projeto. Numa ideia sem projeto, o agente propõe criar o projeto (nome, cliente e repositório), e o dono confirma o cadastro na própria conversa.

**Canvas (R9):**
- Cada projeto tem o seu: as telas HTML (computador e celular), o mapa de navegação, as versões e as aprovações, cada tela ligada às decisões que a justificam.
- A conversa cria e versiona as telas. O dono navega, pede ajuste localizado e aprova.
- As tabelas `Canvas`/`TelaDoCanvas`/`VersaoDaTela` podem continuar servindo de armazenamento. O editor Doop sai: o contêiner fica parado e a D85 fica suspensa.

**Máquina:** a sessão ocupa uma vaga só enquanto responde. Entre uma mensagem e outra, a vaga fica livre.

### 6.2 Construção

- **Modelos:** Sonnet constrói e Opus revisa o PR. Quando o plano marca a demanda como difícil, o Opus constrói.
- **Uma sessão por demanda.** A sessão lê o plano aprovado, as telas e os critérios de aceite. Segue o método de sempre (Superpowers: plano técnico próprio, teste primeiro, verificação) e entrega um PR por repositório da demanda.
- **Fronteiras:**
  - O agente trabalha numa cópia sem `.git`.
  - Commit, push e abertura do PR ficam com o worker (isolamento do M2).
  - Arquivos protegidos e `SEMPRE_O_DONO` seguem a D88.
- **Correção:** a mesma sessão é retomada, com o histórico guardado no Flow, e recebe os achados do revisor de uma vez.

### 6.3 Plantão

**Quem e quando:**
- Sessão Sonnet; chama o Opus se não resolver.
- Dispara por evento: publicação falhou; rodada da noite vermelha; worker ou conta sem login; erro novo do GlitchTip; demanda sem atividade além do esperado; máquina sem sinal; disco cheio.

**Como:** o agente escolhe entre **ações prontas** que o Flow executa e registra.
- O agente nunca recebe senha de servidor, token do GitHub nem do Flow.
- Cada ação tem efeito conhecido e registro de quem, quando e por quê.

**Cerca (R4):**
- **Sozinho, sem perguntar:**
  - tentar de novo (publicação, verificação, tarefa);
  - voltar a versão anterior do site;
  - reiniciar um worker;
  - tirar da fila uma conta ou máquina com login vencido;
  - limpar disco e contêineres órfãos das máquinas da Fábrica;
  - abrir conserto de código por PR, que passa pela esteira.
- **Nunca sozinho:** apagar dado de cliente; mexer em senha ou chave; gastar dinheiro (API paga, servidor novo); alterar dado de produção de cliente direto no banco.
- **Quando não consegue:** um aviso só (Início e Telegram) com o que tentou e a recomendação.

### 6.4 Comum às três

- **O histórico de cada sessão fica guardado no Flow, num formato neutro de motor:** mensagens, ferramentas chamadas e resultados, materiais. A sessão nativa do CLI (`--resume` no Claude) é só um atalho quando o mesmo motor e a mesma máquina continuam. Assim qualquer aparelho continua a conversa, a troca ChatGPT → Claude funciona, e o dono segue pelo celular.
- **Contas e gasto:**
  - Fila de contas e chaves de API de hoje (`ContaDeExecucao`, `filaDeContas`, tetos).
  - Teto de gasto por sessão.
  - Troca de conta, modelo ou motor sempre aparece na conversa.
- **Avisos no Telegram** pelo bot das VPS (D84), em dois casos: item novo no Espera você e plantão que não resolveu.

## 7. Máquinas

- Todo computador da Fábrica é um **aparelho** (`fabrica/aparelho`): o mesmo kit, uma cópia só, a mesma caixa (contêiner `fabrica-agente`), vagas e contas.
- A oficina deixa de ser um caso à parte. Os usuários Unix por conta saem quando a oficina virar aparelho.
- Os logins das IAs ficam uma vez por aparelho.
- Conta com login vencido sai da distribuição sozinha (plantão) e gera um aviso.
- A página **Máquinas** mostra aparelhos, vagas, contas, cotas e o que cada vaga está fazendo.

## 8. Início

Opção A (R6):
1. **Espera você:** só os 3 tipos da seção 4. Quando a lista está vazia, diz isso numa frase.
2. **Andando agora:** cada plano em andamento como barra ("5 de 8 no ar") e fase atual. Conversas ativas sem plano aparecem como "conversando".
3. **Placar do dia:** o que chegou ao ar, o que o plantão resolveu sozinho e, discreto, a cota da semana.

O cartão por projeto e a linha do tempo ficam dentro da página do projeto. Desenho final aprovado antes do código (D74).

## 9. Arquitetura técnica

**O Flow, a torre de controle (Next.js + Prisma + worker TS):**
- fonte de verdade de conversas, planos, demandas, Espera você, aparelhos, contas e histórico das sessões;
- distribui tarefas de sessão;
- executa as ações prontas do plantão;
- cuida da esteira.

**O kit do aparelho (Python, `fabrica/worker` + `fabrica/aparelho`):**
- pede uma tarefa de sessão;
- monta o espaço (cópia do projeto, anexos, histórico);
- roda o CLI com as ferramentas permitidas;
- devolve o resultado;
- faz commit, push e PR quando é construção.

**Reaproveitar:**
- `adaptador_claude.py`: `--resume`, `--mcp-config`, `--permission-mode`, `--allowedTools`, `--max-budget-usd`;
- `adaptador_codex.py`, isolamento do agente, `vaga.py`, fila de contas, Archify no worker;
- a esteira inteira (`ItemDaFila`, merge pela App, fila de publicação, rodada da noite);
- `abrirDemanda` como porta única.

**Ações do agente no Flow:** chegam ao Flow como pedidos na resposta da sessão, que o worker repassa, como os `pedidosDeFerramenta` de hoje. Uma ponte MCP local só pode ser usada se o token que ela carrega valer apenas para aquela conversa e ficar fora do alcance do agente. A escolha fica para o plano da fase 1.

**Respostas da sessão:** mensagem livre (markdown). Os blocos estruturados (proposta de plano, decisão, tela) são opcionais e tolerantes. Campo com problema é descartado ou cortado e registrado com o motivo; nunca descarta a resposta inteira.

**Segredos:** nada novo no repositório. Método do dono, tokens e chaves ficam em configuração ou `.env`.

## 10. Migração em fases

A Fábrica atual continua rodando. Cada fase tem plano próprio, só começa com a anterior no ar e provada, e tem volta atrás.

| Fase | Entra | Sai | Aceite |
|---|---|---|---|
| **F0 · Estancar** | Plantão **por regras** para os casos conhecidos: publicação com falha de rede ou SSH tenta de novo (até 3 vezes, com espera), conserto aberto pela rodada da noite aprovado sem o dono (cerca da D92) e sem repetir do zero o mesmo prazo estourado, conta ou worker com login vencido sai da distribuição e avisa uma vez. `motorPadrao` novo = v2. Início A com os dados de hoje. | Itens técnicos no Decidir ("confira o servidor", publicação parada, login) | Uma semana sem item técnico chegando ao dono; a falha de publicação simulada volta sozinha; o Início aprovado no navegador |
| **F1 · Conversa nova** | Peça Conversa, sessão de conversa ChatGPT → Claude, método do dono, plano vivo, Canvas por projeto, cartão "aprovar plano". O plano aprovado cria demandas no motor atual, com `dependeDe` e liberação. | Depois de provada: Estúdio atual, "Planejar comigo", chat do Decidir | Uma ideia real (pacote grande) vira plano dividido, com telas, aprovado uma vez; as demandas abrem sozinhas na ordem |
| **F2 · Construção por sessão** | Sessão de construção por demanda (TDD → PR, correção pela mesma sessão, até 3 voltas). Plantão vira sessão de agente com as ações prontas. Piloto no próprio Flow, depois projeto a projeto. | Laço planejador/crítico, `EtapaOperacional`, marcos copiados, sincronizador | Duas semanas do piloto com mediana pedido → ar menor ou igual à de hoje e zero paradas em silêncio |
| **F3 · Uma máquina só** | A oficina vira aparelho; kit único; página Máquinas. | Worker antigo da oficina, usuários Unix por conta, clones extras do kit | Atualizar e reiniciar todas as máquinas por um comando só; a oficina trabalha pela caixa |
| **F4 · Limpeza** | Menu final; backup do banco antes de apagar. | Código do Warren (`fabrica/scripts`, `coordenador`, APIs `/api/fabrica/estado` e afins), telas e tabelas duplicadas, módulos congelados (R10), Doop | Suíte verde; nenhuma rota morta no menu; tamanho do código medido antes e depois |

Por que F0 usa regras e não agente: os casos conhecidos são poucos e determinísticos. Regras custam zero tokens e entram em dias. O agente de plantão chega na F2, sobre a mesma infraestrutura de sessão.

## 11. Como medimos

Medição antes e depois de cada fase, com os mesmos números do levantamento de 07/12:
- tempo pedido → ar (mediana e p90) por origem;
- itens que chegaram ao dono, por tipo, e quantos eram de negócio;
- paradas em silêncio acima de 2 h;
- execuções com falha de máquina e quanto tempo o plantão levou para resolver;
- custo por demanda (tokens e cota por conta) e por conversa;
- revisões reprovadas por PR;
- tamanho do sistema: telas, rotas, tabelas e linhas.

O Placar do Início mostra só o do dia. A série histórica fica na página do projeto e em Máquinas.

## 12. Riscos e pendências

| Id | Ponto | Estado |
|---|---|---|
| P1 | A interpretação da R9: o método do dono (§7 e §12) pede Canvas vivo, navegável e versionado "como o Figma". O desenho mantém o Canvas por projeto feito de telas HTML, sem editor livre, e desliga o Doop. O dono aprovou a spec com essa interpretação em 07/12/2026; se sentir falta de editar à mão, o Doop volta como decisão nova. | APROVADO |
| P2 | O Codex CLI ainda não foi conferido em três pontos: continuação de sessão, ferramentas e MCP, e uso das skills e do Archify. Se faltar algo, a conversa roda no Claude e o ChatGPT fica para quando estiver provado, com aviso ao dono. | A INVESTIGAR (plano F1) |
| P3 | Formato neutro do histórico, que permite trocar de motor no meio da conversa, sem perder o fio. | A INVESTIGAR (plano F1) |
| P4 | Capacidade: sessões longas de Opus e Codex numa oficina com 4 núcleos e 7,8 GB. Mitigação: vaga só durante a resposta; preferir o Mac; medir na F1. | A INVESTIGAR |
| P5 | Cota de tokens (o dono já chegou a 60% da semanal em 01/12). Mitigação: modelo por tipo de sessão, teto por sessão, cota no placar. | SUGERIDO |
| P6 | Demandas, ideias e conversas abertas no motor e no Estúdio antigos durante a migração: terminam no motor antigo; ideias abertas viram conversas. | SUGERIDO |
| P7 | Limites de quantidade no contrato atual do Estúdio (máximo de decisões e telas) ainda descartam a resposta inteira. Fica resolvido pelo formato tolerante da seção 9; não se conserta no motor antigo (R11). | SUPERADO pela F1 |

## 13. Fora do escopo

- Trocar a esteira de entrega (PR, fila, merge, publicação, rodada da noite).
- Novos fornecedores de IA além de Anthropic e OpenAI, e API paga sem aprovação.
- App nativo de celular: a experiência no celular é a web do Flow.
- Base de conhecimento em grafo (K3+), que segue o plano próprio.
