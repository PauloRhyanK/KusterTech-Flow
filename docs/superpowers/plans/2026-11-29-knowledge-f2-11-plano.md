# KusterTech Knowledge (F2-11) — plano complementar

> Para aprovação do dono antes de construir. Base: `KusterTech-Knowledge-Especificacao-Complementar.md` (29/11),
> inventário do código (29/11) e pesquisa de tecnologias em
> `docs/superpowers/specs/2026-11-29-knowledge-tecnologias-pesquisa.md`.

**Objetivo:** uma base de conhecimento legível e consultável por pessoas e agentes, com fontes originais
(inclusive reuniões em áudio), decisões rastreáveis, busca e relações no tempo, sem reabrir M0–M5, sem mudar o
motor e sem travar a aposentadoria do Warren (M6).

## 1. Estado real (K0, feito nesta revisão)

M0–M5 estão no ar (M5 mergeado em 29/11; aceite do M4/M5 em andamento). O que já existe e será aproveitado:

| Necessidade | Já existe | Decisão |
|---|---|---|
| Catálogo com escopo e versão | `ItemDeConhecimento` (empresa/biblioteca/projeto, cliente, situação, versão); `src/modules/conhecimento` | Adaptar: tipo, dimensão, estados da spec, vigência, histórico de versões (hoje a importação sobrescreve) |
| Isolamento por cliente | `visivelPara`/`ondeVisivel` (filtro no banco + conferência item a item) | Reusar em toda consulta nova (fragmentos, busca, relações) |
| Conhecimento no planejamento | pacote do planejador busca no catálogo; plano registra `reutilizacao` com item e versão; o crítico confere | Adaptar: busca melhor, fontes citadas, versão usada gravada na aprovação |
| Aprendizado na entrega | `proporAprendizadoDaEntrega` | Reusar |
| Arquivos privados | `FLOW_ARQUIVOS_DIR` + volume `flow_arquivos`, download com conferência de acesso | Adaptar: pasta `conhecimento`, hash, envio em partes para áudio grande |
| Módulo com chave de ativação | catálogo de módulos (D71) | Reusar: módulo `conhecimento` desligado até cada incremento passar |
| Pendências para o dono | Decidir (uma pergunta por vez) e Início | Adaptar: tipo de item "conhecimento" |
| Tarefas para o worker | protocolo com capacidades, reserva e sinal de vida | Adaptar: capacidade `conhecimento` (transcrever, extrair) |
| Busca | só por palavras no JS e a busca com IA das demandas | Construir: busca do Postgres em português |
| Transcrição, fontes, fragmentos, relações | nada | Construir |

## 2. Tecnologias (validadas)

| Camada | Escolha | Por quê |
|---|---|---|
| Catálogo, decisões, permissões, relações | Postgres atual | já é a autoridade; relações com validade e consulta recursiva cobrem a escala da KusterTech |
| Busca por palavras | busca textual do Postgres (`portuguese` + `unaccent`) | sem serviço novo, sem custo |
| Busca por sentido | pgvector ≥ 0.8.2 + `embeddinggemma-300m` (Ollama, 622 MB, melhor nota em pt-BR) | local, sem API paga; alternativa MIT: `multilingual-e5-base` |
| Transcrição | faster-whisper `large-v3-turbo` int8, local | ~50–90 min de CPU por hora de áudio, ~2,5 GB; roda à noite em prioridade baixa |
| Extração (resumo, regras, decisões alegadas) | sessão do Claude Code da assinatura (`claude -p` com esquema JSON), pelo worker | permitido pelos termos; nada de reaproveitar o login em outro SDK |
| Acesso dos agentes | API do Flow + servidor MCP fino sobre a mesma política | o escopo vem da tarefa, nunca de um filtro do prompt |
| Grafo temporal (Graphiti + Neo4j) | **adiado** | Neo4j pede 8 GB (a oficina tem 7,8 GB no total); Graphiti com modelo local é inviável nesta máquina e não pode usar a assinatura |

Oficina hoje: 4 núcleos, 7,8 GB (6 GB livres), 39 GB de disco livres, carga baixa.

## 3. Incrementos

Cada um atrás da chave do módulo, com revisão independente, verificação local e desenho aprovado antes de tela
nova (D74). Ordem: depois do aceite do M4/M5; alterna com o M6 sem dependência entre eles.

### K1 — Fundação (catálogo, fontes, busca textual, visão do projeto)
- Tabelas: fonte e revisão da fonte (hash, data do documento ≠ data da importação, classificação, retenção,
  local privado), fragmento (página/seção ou início/fim no áudio), versões dos itens, relação (tipo, origem,
  validade, proposta/confirmada), registro de consulta (quem buscou o quê, sem conteúdo).
- Itens: tipo (regra, decisão, requisito…), dimensão (negócio, produto, engenharia, compartilhada), estados da
  spec (proposto, em revisão, confirmado, contestado, substituído, arquivado, rejeitado), vigência. Decisão
  confirmada exige aprovação e fonte.
- Permissões novas: `conhecimento.ler`, `conhecimento.curar`, `conhecimento.importar`, por cliente.
- Busca textual em português; o pacote do planejador passa a usá-la e a aprovação do plano grava as versões
  de conhecimento usadas.
- Telas (desenho antes): visão do projeto (resumo, regras vigentes, decisões, lacunas), fontes, busca, curadoria.
- **Aceite:** AC24 (isolamento: outro cliente não vê resultado, título, contagem nem relação), AC27 (remover
  fonte revoga em tudo e preserva a trilha), restauração do backup com os arquivos.

### K2 — Reuniões
- Enviar áudio/vídeo/PDF/texto pelo Flow (envio em partes, limite próprio), com cliente/projeto, data e
  assunto; confirmação de que a gravação pode ser usada.
- Worker: transcrever (faster-whisper, janela noturna, prioridade baixa) e extrair (Claude da assinatura) com
  trechos comprobatórios. Texto da fonte é dado, nunca instrução.
- Curadoria: fatos de baixo risco dentro da delegação; decisões de negócio e conflitos vão ao Decidir, uma
  pergunta por vez. Nenhuma demanda criada sozinha.
- No "Planejar comigo": anexar reunião durante a conversa; o plano mostra as fontes usadas.
- **Aceite:** AC21 (reunião importada com minuto a minuto, reprocessar não duplica), AC22 (duas reuniões em
  conflito: nenhuma revoga a outra sozinha; a decisão vigente é a aprovada).

### K3 — Busca por sentido e pacote de contexto
- Trocar a imagem do Postgres por uma com pgvector (mesma versão 16; janela de manutenção com backup e
  reindexação), Ollama com o modelo de embeddings no worker, busca híbrida (palavras + sentido).
- Pacote de contexto por papel (planejador, crítico, designer, engenheiro, revisor, QA), curto, com citações,
  conflitos e lacunas; MCP de leitura para as sessões dos agentes.
- **Aceite:** AC26 (comparação textual × híbrida em 20–30 perguntas reais que o dono fornece: acerto, tokens,
  tempo), AC25 (índice fora ou reconstruído: as fontes e decisões continuam, a busca cai para texto e diz).

### K4 — Relações no tempo (grafo dentro do Postgres)
- Expandir a busca pelas relações confirmadas (depende de, substitui, contradiz…) com profundidade limitada.
- Medir o ganho em perguntas de relação. Graphiti/Neo4j só se o ganho não vier e houver máquina dedicada
  (decisão sua, com números).

### K5 — Todos os papéis e aprendizado
- Cada papel recebe o pacote do seu escopo; propostas de atualização depois da entrega (já existe a base);
  mudança de conhecimento depois da aprovação sinaliza os planos afetados, sem alterá-los sozinha (AC23).

## 4. Riscos e cuidados

- **Dados de cliente na Anthropic:** a extração com o Claude envia o texto da reunião para a Anthropic (como
  já acontece com o código). Só com sua autorização, por cliente. Sem ela, a fonte fica só transcrita e
  pesquisável, sem extração automática.
- **Repositório público:** nada de cliente entra no Git; o catálogo público continua só com conteúdo da empresa.
- **D70** (o Flow só fala com GitHub e Fábrica): tudo fica local; nenhuma exceção nova é necessária.
- **Recursos da oficina:** transcrição só na janela noturna e uma por vez; se faltar, vai para outra máquina.
- **LGPD:** consentimento da gravação registrado na fonte; retenção padrão a definir com você.

## 5. Decisões que preciso de você

1. Aprovar o plano e a ordem (K1 depois do aceite do M4/M5, alternando com o M6).
2. Autorizar (ou não) que o texto de reuniões de clientes seja lido pelo Claude da assinatura para extrair
   regras e decisões. Pode ser por cliente.
3. Grafo dedicado (Graphiti/Neo4j) fica adiado até haver números e máquina — de acordo?
4. Retenção dos áudios originais: 90 dias, ou antes se faltar espaço (decidido em 30/11); a transcrição e as decisões ficam.
5. Para a avaliação (K3): uma lista de 20–30 perguntas reais que você faria à base.

## Aprovação

- 29/11/2026: dono aprovou o plano e a ordem (decisão 1). Decisões 2–5 pendentes; até a resposta valem os
  padrões seguros: sem extração com o Claude em conteúdo de cliente, grafo dedicado adiado, retenção de 12 meses.
- 30/11/2026: dono decidiu a 2 (o Claude da assinatura pode ler reuniões de todos os clientes para extrair
  regras e decisões) e a 4 (áudio original por 90 dias, ou menos se faltar espaço). K2 sem tela nova:
  `docs/superpowers/plans/2026-11-30-knowledge-k2-reunioes.md`.
