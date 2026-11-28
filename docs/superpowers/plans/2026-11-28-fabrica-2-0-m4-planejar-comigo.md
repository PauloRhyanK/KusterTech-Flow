# Fábrica 2.0 — M4: Planejar comigo, conhecimento e toolkit

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o dono planeja uma demanda conversando no Flow (uma pergunta por vez, opções e recomendação), vê o plano se formar, recebe a crítica independente e aprova **uma versão exata**; só então a Fábrica 2.0 enfileira etapas. Mudança material depois da aprovação para tudo até nova aprovação. Demandas "vai sozinho" de baixo risco seguem sem entrevista. O planejador consulta um catálogo de conhecimento com escopo por cliente, e o worker confere o toolkit do perfil antes de trabalhar.

**Spec:** documento de arquitetura §6.1–6.2, §7, AC01/AC02/AC03/AC05/AC16; plano mestre `2026-11-27-fabrica-2-0-plano-de-implementacao.md` §5 M4; desenho aprovado `docs/superpowers/specs/2026-11-28-planejar-comigo-desenho.html` (28/11).

**Architecture:** nada de caminho paralelo:
- **Conversa:** reaproveita `Conversa`/`Mensagem`/`AnexoDaMensagem` do Decidir (`tipo = 'planejamento'`, ligada à demanda; `respostasRapidas` já carrega as opções). O kit legado não vê conversas de demandas `v2` (M3).
- **Plano:** `RevisaoDoPlano` ganha estado (`rascunho` → `validada` → `criticada` → `aprovada`/`substituida`) e o hash passa a cobrir **conteúdo + etapas** (hoje cobre só o conteúdo).
- **Quem pensa:** o planejador e o crítico rodam na oficina, no worker que já existe, como **turnos** (`TurnoDePlanejamento`) com a mesma reserva/geração das execuções. O agente roda isolado (`fabrica_agente`), com cópia do repositório só para leitura, sem push e sem credencial. A resposta é JSON validado no Flow; texto livre não vira estado.
- **Regras:** puras em `src/modules/fabrica-operacao/plano.ts` (validação determinística, mudança material, próximo turno), com teste antes.

## Global Constraints

- Assinatura apenas (Claude Max da conta `fabrica`); nenhuma API paga. Planejador Opus, crítico Sonnet (modelos diferentes = mais independência); o modelo de cada turno fica registrado e aparece na tela. Nunca trocar em silêncio.
- Sem aprovação da revisão exata, nenhuma etapa é admitida (AC02). Silêncio não aprova. Aprovação exige o hash que a tela mostrou (aprovar uma versão velha falha).
- Limites: no máximo 12 perguntas por conversa (depois disso o planejador é obrigado a propor plano com suposições explícitas), 3 rodadas planejador↔crítico por revisão; estourou → a conversa mostra os achados ao dono e para.
- Conhecimento de um cliente nunca vai para turno de demanda de outro cliente (AC16): o filtro é feito numa única função de consulta, testada, e o pacote do turno é montado só com o resultado dela.
- Repositório público: catálogo com dados de cliente só no banco de produção, carregado por script na oficina; nenhum item privado em arquivo do repo.
- Tela nova = desenho aprovado (feito em 28/11) e conferência no navegador antes da entrega (D74).

## Review Focus

1. Revisão nova (material) criada enquanto etapas da anterior estão em execução: admissão para, execuções em curso terminam e o resultado não avança etapa de revisão substituída.
2. Dono aprova a versão N enquanto o planejador grava N+1: a aprovação de N só vale se N ainda é a última; senão "o plano mudou, veja a versão N+1".
3. Turno com resultado atrasado (reserva vencida e outro turno já rodou): descartado pela geração, como nas execuções.
4. Resposta do agente fora do formato, com HTML/links, ou pedindo para acessar outro cliente: recusada/escapada; nada sai do escopo.
5. "Vai sozinho" que a triagem do próprio planejador marca como risco médio/alto ou com tela: não aprova sozinho, vai ao dono.

---

### M4a — Plano estruturado, validação e aprovação da versão exata

**Files:** `src/modules/fabrica-operacao/plano.ts` (+ `plano.spec.ts`), `service.ts`, schema + migration `fabrica_plano_revisoes`, `scripts/fabrica-operacao.ts`, testes de integração.

- [ ] `conteudoDoPlanoSchema` (zod): `objetivo`, `entregas[]`, `foraDoEscopo[]`, `riscos[]`, `criterios[]` (verificáveis), `suposicoes[]`, `estimativa {etapas, horas, cota: baixa|media|alta}`, `triagem` (o do M3), `reutilizacao[] {itemId, versao, decisao: reutilizar|adaptar|construir, motivo}`, `decisoes[] {pergunta, resposta}`.
- [ ] `validarPlano(conteudo, etapas, contexto)` puro: estrutura, ciclos, repositório da demanda, caminhos protegidos, toda implementação com `instrucoes` e `verificacao`, `temTela` ⇒ existe etapa `desenho` antes das de código, `reutilizacao.itemId` visível para o cliente da demanda. Devolve lista de problemas em português.
- [ ] `hashDoPlano` = SHA-256 do JSON canônico `{conteudo, etapas}`.
- [ ] `mudancaMaterial(aprovada, nova)`: material = qualquer diferença em objetivo, entregas, foraDoEscopo, riscos, criterios, repositórios, conjunto/tipo de etapas, ampliação de `arquivos`. Não material = texto de `instrucoes`, prioridade, dependências, `suposicoes` só acrescidas (a `verificacao` é material: afrouxar um gate exige o dono; qualquer campo novo no conteúdo também). Revisão não material herda a aprovação (`aprovacaoHerdadaDe`); material nasce sem aprovação e marca a anterior `substituida`.
- [ ] Migration aditiva: `RevisaoDoPlano.estado`, `criticaJson`, `aprovacaoHerdadaDe`, `aprovadaPelaPolitica Boolean @default(false)`, `modeloPlanejador`, `modeloCritico`.
- [ ] Service: `proporRevisao` (rascunho), `aprovarRevisao(sujeito, revisaoId, hash)` (só a última, só `criticada` ou `validada` sem crítico exigido, hash igual, `demandas.decidir`), `registrarPlanoAprovado` passa a ser propor + aprovar (o script do M3 continua funcionando).
- [ ] Admissão (`pegarTarefa`): só etapas da última revisão, e só se ela está aprovada; revisão substituída cancela suas etapas `pendente` e deixa terminar as que estão em execução (resultado não avança). Testes de integração dos 2 primeiros pontos do Review Focus.

### M4b — Turnos do planejador e do crítico no worker

> **Decisão técnica (29/11):** a conversa usa tabela própria (`MensagemDoPlanejamento`) em vez de `Conversa`/`Mensagem` do Decidir. As conversas do Decidir têm semântica de itens, cartões e um worker que fecha/escala conversas; misturar o planejamento ali arriscava efeitos colaterais. Anexos (imagem/áudio) entram no M4c reaproveitando o armazenamento do Decidir.

**Files:** schema + migration `fabrica_turnos`; `src/modules/fabrica-operacao/turnos.ts` (puro: `proximoTurno(conversa, revisao)`), `service.ts` (`pegarTarefa` devolve turnos antes de admissão de etapas), `recepcao.ts` (schemas das respostas); `fabrica/worker/{worker,planejamento}.py`, `fabrica/worker/prompts/{planejar,criticar}.md`, testes Python.

- [ ] `TurnoDePlanejamento {id, conversaId, demandaId, finalidade: planejar|criticar, revisaoId?, workerId, geracao, reservaExpiraEm, modelo, resultado, iniciadoEm, encerradoEm}`. Reserva/heartbeat/geração reaproveitam `reserva.ts`.
- [ ] `proximoTurno`: mensagem do dono sem resposta → `planejar`; revisão `rascunho` reprovada na validação → `planejar` com os problemas; `validada` → `criticar` (sessão nova, sem a conversa interna do planejador; recebe pedido, respostas do dono e plano); crítico pediu ajuste → `planejar` com os achados; limites da seção Global.
- [ ] Pacote do turno: pedido, mensagens, respostas já dadas, rascunho atual, até 10 itens de conhecimento da busca (escopo do cliente), commit do repositório. O worker prepara a cópia só-leitura do repositório da demanda no commit indicado e roda o agente isolado.
- [ ] Resposta do planejador (zod): `{tipo:'pergunta', texto, contexto, opcoes:[{rotulo, consequencia, recomendada}] (2–3, exatamente uma recomendada)}` ou `{tipo:'plano', conteudo, etapas}`. Do crítico: `{veredito:'aprovado'|'ajustar', achados:[{gravidade, texto}]}`. Pergunta vira `Mensagem` do agente com `respostasRapidas`; plano vira revisão `rascunho` e passa por `validarPlano` na hora.
- [ ] Só decisões de produto, escopo, custo e risco viram pergunta; o prompt manda investigar ou arbitrar o técnico e registrar em `suposicoes`.
- [ ] Prioridade: turno de planejamento antes de execução nova (o dono está esperando). Sem sessão retomada no M4 (o HOME do agente é descartável): cada turno recebe o resumo, que é curto.

### M4c — Tela "Planejar comigo" (desenho aprovado em 28/11)

**Files:** `src/app/(app)/fabrica/planejar/[demandaId]/{page.tsx,conversa.tsx,plano.tsx,actions.ts}`, `queries.ts`, CSS `pc-*` em `globals.css`, testes de componente.

- [ ] Quadros 1–4 do desenho: trilha (Entender → Decidir → Plano → Crítica → Aprovar), selos das respostas, "O que preciso de você", opções com a recomendada primeiro, resposta livre/anexo, plano ao lado se preenchendo, crítica, botão "Aprovar esta versão e começar", aviso de plano mudado com o que saiu/entrou, abas no celular, "A Fábrica está pensando".
- [ ] Server Actions: `responder` (opção ou texto), `pedirAjuste`, `aprovarVersao(revisaoId, hash)`; sessão nula → `redirect('/entrar')`; tudo pelo service.
- [ ] Entradas: demanda `planejar_comigo` de projeto `v2` abre a conversa ao ser criada; a página da demanda e o Decidir levam até ela quando há pergunta esperando.
- [ ] Conferência no navegador (desktop e celular) contra o desenho, com captura.

### M4d — Catálogo de conhecimento com escopo por cliente

**Files:** schema + migration `fabrica_conhecimento`; `src/modules/conhecimento/{model,service,queries}.ts`; `scripts/conhecimento.ts` (importar/listar); testes.

- [ ] `ItemDeConhecimento {camada: empresa|biblioteca|projeto, clienteId?, projetoId?, titulo, resumo, origemUrl, versao, situacao: confirmado|proposta|hipotese|desatualizado, validoAte?, responsavelId, atualizadoEm}`; busca textual (`tsvector` português) sobre título e resumo.
- [ ] `buscarParaDemanda(demandaId, termos)`: só itens sem cliente ou do cliente da demanda; `desatualizado` e vencidos ficam de fora; é a única porta usada pelos turnos. Teste com item plantado de outro cliente (AC16).
- [ ] Carga inicial pelo script: itens públicos da empresa e do Flow (docs deste repo, com commit). Itens de clientes entram só no banco da oficina.
- [ ] Na entrega (`entregue`), o motor cria item `proposta` "o que mudou" ligado à demanda; vira `confirmado` só por curadoria (sem tela no M4: script).

### M4e — Toolkit por perfil, conferido pelo worker

**Files:** `fabrica/toolkit/manifesto.json`, `fabrica/worker/toolkit.py` (+ testes), `worker.py`, `flow.py` (sinal), painel de Operação (uma linha por perfil).

- [ ] Manifesto: `ferramentas[{nome, versao, origem, perfis, permissoes, requisitos, verificar}]` e `perfis{planejador, critico, engenheiro, revisor, verificador}`. Archify e Floorplan entram como `opcional: true` até serem instalados e testados.
- [ ] O worker confere o perfil (comando `verificar`, com tempo limite) ao iniciar e a cada hora; perfil incompleto → não pega tarefa daquele papel e avisa no sinal; a Operação mostra "toolkit incompleto: <ferramenta>".
- [ ] Mudança no manifesto passa por PR e pelos testes do worker (rollback = reverter o PR).

### M4f — Etapa "desenho da tela" com aprovação do dono

> **Decisão técnica (29/11):** em vez de PR com o HTML e de um cartão novo no Decidir, o desenho reaproveita o caminho que o Flow já tem: o agente escreve `_FABRICA_DESENHO.html`, o worker o entrega como arquivo DESENHO da demanda (sem commit), a sincronização manda `desenho_pronto`, e o dono aprova ou pede ajuste na página de desenho da demanda que já existe (com o mesmo limite de 3 recusas). A decisão volta para a etapa: aprovado libera o código; ajuste volta ao agente com o texto do dono.

**Files:** `gates-da-etapa.ts`, `service.ts`, `fabrica/worker/prompts/desenhar.md`, Decidir (cartão "Aprovar desenho"), testes.

- [ ] Etapa `tipo: 'desenho'`: o agente gera um HTML de desenho em `docs/superpowers/specs/` (único caminho permitido) e abre PR; gates de verificação/revisão normais.
- [ ] Gate extra `dono`: o Flow abre item no Decidir com o desenho e "Aprovar / Pedir ajuste". Aprovado → merge; ajuste → correção com o pedido do dono (conta como correção). Etapas de código que dependem dela só são admitidas depois.
- [ ] Libera o "trava em `desenho`" do M3 para demandas com plano que já tem etapa de desenho (o teste no navegador continua travando até o QA entrar).

### Aceite (exercícios no Flow, com o dono)

| Critério | Como será demonstrado |
|---|---|
| AC01 | Paulo planeja uma demanda real do Flow pela tela; perguntas uma por vez, plano consolidado, crítica, aprovação |
| AC02 | Testes de integração + exercício: mudar o objetivo depois de aprovar → admissão para, aviso aparece, nova aprovação retoma |
| AC03 | Demanda "vai sozinho" de baixo risco: planejada, validada, criticada e aprovada pela política, sem nenhuma pergunta; vai ao ar |
| AC05 | Plano da demanda do AC01 com `reutilizacao` apontando item do catálogo com versão, e a decisão visível |
| AC16 | Item de outro cliente plantado; pacote do turno, logs e repositório conferidos sem ele; tentativa do agente de pedir acesso recusada |

**Retorno:** desligar turnos (`FLOW_MODULOS_EXTRAS` mantém Operação; flag `planejamento` desliga só a conversa); planos voltam a ser registrados pelo script do M3; planejamento legado (skills no Mac) continua disponível.

## Riscos

| Risco | Mitigação |
|---|---|
| Cota gasta em conversa | limites de perguntas e rodadas; Opus só no planejador; consumo do turno registrado e mostrado |
| Demora entre perguntas (1–3 min) | turno com prioridade; "A Fábrica está pensando" na tela; o dono pode sair e voltar (o Decidir avisa) |
| Injeção de instrução vinda do repositório ou de anexo | agente sem escrita e sem credencial; saída só JSON validado; plano passa por validação determinística, crítico e dono |
| Aprovação automática errada no "vai sozinho" | só risco baixo, sem tela, sem caminho protegido, um repositório, crítico aprovou; senão vai ao dono; tudo registrado como "aprovado pela política" |

## Ordem

M4a → M4b → M4c (a tela precisa dos turnos) → M4d e M4e em paralelo → M4f. Cada PR com revisão independente e CI verde; merge depois do CI (autonomia do plano 0a). Exercícios de aceite ao fim, com o dono.

## Revisão independente do M4a (29/11) — o que foi feito com cada achado

| Achado | Decisão |
|---|---|
| Admissão concorrente com a aprovação podia ressuscitar uma etapa cancelada e rodá-la duas vezes | corrigido: a aprovação toma a trava da admissão, e a admissão só toma etapa ainda `pendente` |
| Ajuste não material numa etapa em curso ou feita a fazia rodar de novo (comparava a definição inteira) | corrigido: aproveita pela chave quando a própria etapa não mudou de forma material; a linha recebe o texto novo |
| Campos extras nas etapas (estado, PR) eram gravados fora do hash | corrigido: `etapasDoPlanoSchema` lê só a definição; formato inválido vira plano inválido |
| Caminhos com `..`, `./`, `/` ou maiúsculas escapavam da checagem de protegidos | corrigido: recusados; comparação sem diferenciar maiúsculas |
| Estado da demanda conferido fora da transação | corrigido: conferido sob a trava do plano |
| Aprovação herdada perdia "aprovada pela política" | corrigido: herda também essa marca |
| Campo desconhecido no conteúdo e troca do comando de verificação passavam como não materiais | corrigido: ambos são materiais |

## Revisão independente do M4b (29/11) — o que foi feito com cada achado

| Achado | Decisão |
|---|---|
| Planejador podia perguntar em loop (no "vai sozinho", depois das 12 perguntas, ou com o crítico pedindo ajuste) | corrigido: pergunta fora da permissão é saída inválida; pergunta sem resposta sempre passa a vez ao dono |
| Resposta do dono durante um turno se perdia | corrigido: o turno guarda até que mensagem leu (`ateSeq`); mensagem do dono depois disso chama o planejador |
| Plano aprovado pela política não tinha quem assinasse a publicação | corrigido: quem abriu a demanda assina; sem ninguém, a demanda trava com o motivo |
| Política confiava só no risco declarado pelos agentes | corrigido: arquivos sensíveis (dados, migrações, autorização, dependências, CI, infraestrutura, scripts, configs) e verificação fora da lista levam ao dono; e, como um glob largo (`src/**`) passa na declaração, o gate confere os arquivos reais do PR e manda ao dono se algum for sensível |
| Recuo contava todas as falhas da demanda; aviso das 3 falhas esperava o recuo | corrigido: conta só as falhas seguidas desde o dono; o aviso sai na hora |
| Tamanho da resposta medido diferente do envio | corrigido: medido como o worker envia |
| Cada pedido de tarefa olha todas as demandas v2 | **aceito na escala do piloto** |
| Demandas v2 sem plano começam a planejar sozinhas | **intencional**: é o comportamento do M4 para toda demanda nova do Flow |

## Revisão independente do M4c (29/11) — o que foi feito com cada achado

| Achado | Decisão |
|---|---|
| Botão de aprovar continuava depois de "Pedir ajuste" (e o servidor aceitava a versão velha) | corrigido: a tela tira o botão; o servidor recusa aprovar uma versão anterior a um pedido do dono; a política também não aprova nesse caso |
| Atualização a cada 5 s sem fim (Fábrica parada, demanda encerrada, aba escondida) | corrigido: não atualiza em demanda encerrada nem com a aba escondida; para depois de 10 min sem mudança e oferece "Atualizar" |
| No celular, o botão de aprovar ficava na aba escondida | corrigido: na hora de aprovar, a tela abre no plano |
| Chaves de lista pelo texto do agente | corrigido: por posição |
| `role="alert"` em faixas fixas; abas sem semântica completa | corrigido: `status`/região com nome; botões com `aria-pressed` |
| Aviso "o plano mudou" aparecia sem versão para aprovar | corrigido: só aparece com a versão nova pronta para aprovar |
| Quem só lê via botões | corrigido: só quem pode decidir vê responder e aprovar |
| Opção podia responder pergunta já respondida (outra aba) | corrigido: opção só vale para a pergunta aberta |
| (re-revisão) Tela e servidor com regras diferentes para "versão velha"; comparação pela hora da versão | corrigido: uma regra só (`pedidoNaoLidoPelaVersao`): mensagem do dono depois do que o turno que fez a versão leu (`ateSeq`); a mensagem do crítico diz que vai incluir o pedido |
| (re-revisão) Celular só abria no plano no primeiro carregamento; turno longo contava como espera | corrigido: abre no plano quando chega a hora de aprovar; turno rodando não conta para o limite de 10 min |

## Revisão independente do M4d (29/11) — o que foi feito com cada achado

| Achado | Decisão |
|---|---|
| A conferência do reaproveitamento aceitava item desatualizado ou vencido | corrigido: mesma regra de situação e validade da busca; mensagem própria |
| Proposta da entrega (texto da IA) chegava ao planejador sem curadoria | corrigido: o planejador lê só `confirmado` e `hipotese` |
| Falha ao gravar a proposta da entrega parava o ciclo e se perdia | corrigido: falha registrada no log, sem parar a demanda |
| Índice único não barrava item da empresa repetido (NULL) | corrigido: `NULLS NOT DISTINCT` |
| Importação pelo nome exato, com arquivados | corrigido: pelo nome normalizado, sem arquivados |
| Camada sem combinar com o escopo | corrigido: empresa sem cliente nem projeto; projeto exige projeto |
| Limite de 200 antes de pontuar | corrigido: confirmados primeiro, 500 candidatos |
| Reaproveitamento malformado do script do dono ignorado | corrigido: vira problema do plano |

## Revisão independente do M4e (29/11) — o que foi feito com cada achado

| Achado | Decisão |
|---|---|
| Etapa de implementação nunca era bloqueada (o `papel` do plano é texto livre: `backend`, `frontend`) | corrigido: o perfil vem do tipo de tarefa; papel fora do manifesto é o engenheiro |
| Conferência rodava só com PATH e LANG (falso "falta docker/claude") | corrigido: ambiente do próprio worker; o comando vem do manifesto versionado |
| Manifesto de forma inesperada derrubava o worker | corrigido: qualquer erro vira `manifesto:ilegivel` (fecha tudo, sem cair) |
| `in` casava propriedades herdadas; corte do cabeçalho no meio de um item; texto do bloqueio total | corrigido: `Object.hasOwn`; corte entre itens; "nenhum perfil liberado (…)" |
| Uma escrita a mais por pedido; gate vencido sem worker capaz fica esperando | **aceito**: custo desprezível; esperar é o comportamento certo sem worker capaz |

## Revisão independente do M4f (29/11) — o que foi feito com cada achado

| Achado | Decisão |
|---|---|
| Etapa de desenho presa quando a demanda passa do desenho por outro caminho (artefato, replanejamento, recusas do artefato) | corrigido: demanda depois do desenho com desenho aprovado libera a etapa (pendente ou entregue); no planejamento (3 recusas) o ajuste não volta ao agente |
| Segunda etapa de desenho nunca sincronizada | corrigido: o plano tem no máximo uma etapa de desenho |
| `desenho_pronto` recusado repetia sem fim e escondia as travas | corrigido: problemas e travas vêm antes; recusa devolve o desenho ao agente (3 falhas travam a etapa) |
| Tamanho medido diferente do envio; arquivo lido antes de medir; `motivo` sem limite | corrigido: medido como o envio, tamanho pelo `stat`, motivo cortado |
| Arquivo órfão se o resultado perder a corrida | **aceito**: não tem versão, não é aprovado; conta na cota da demanda |

