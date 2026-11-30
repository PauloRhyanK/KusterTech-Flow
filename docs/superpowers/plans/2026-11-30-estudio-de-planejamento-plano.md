# Estúdio de Planejamento e Produto: plano de implementação (para aprovação)

> **Estado:** **aprovado pelo dono em 30/11/2026**, com o protótipo (as 8 telas valem como desenho aprovado, D74).
> As respostas da seção 9 mudaram o plano onde está marcado **(decisão de 30/11)**.
> **Pedido do dono:** decisões D1–D10, jornada, P0–P3 e "o que não pode acontecer", de 30/11/2026 (fora do
> repositório, em `.claude/estudio-planejamento-decisoes-do-dono.md`). Esse pedido manda sobre este plano.
> **Protótipo navegável:** [`docs/superpowers/specs/2026-11-30-estudio-de-planejamento-prototipo/index.html`](../specs/2026-11-30-estudio-de-planejamento-prototipo/index.html)
> (8 telas, com computador e celular, dados fictícios). Versão publicada para abrir no celular: https://claude.ai/artifact/TJigWycDoo5QkrhQuxTdTJ (privada).
> **For agentic workers:** cada incremento abaixo vira um plano detalhado próprio (writing-plans) quando for a vez
> dele, e cada tela nova precisa do seu desenho aprovado. Este documento fixa a arquitetura, o reuso, a ordem e o
> aceite.

---

## Para o dono (em português simples)

**O que muda:** o Flow ganha uma área nova, o **Estúdio**. Você começa uma ideia do jeito que quiser: escrevendo,
gravando um áudio, mandando uma reunião ou um documento. Não precisa de projeto nem de demanda para isso.

- Você conversa livremente com um **parceiro de planejamento**.
- Ele consulta a base de conhecimento, os projetos e as demandas, desenha diagramas e telas, chama especialistas
  e organiza sozinho as decisões, as pendências e os materiais num painel ao lado.
- Quando houver tela, ele monta o **Canvas**, um quadro com todas as telas do produto. Nele você navega, toca num
  botão para pedir uma mudança só nele, compara versões e aprova tela por tela.
- No fim você pede para **consolidar**. Sai um plano mestre, dividido em demandas que dependem umas das outras.
- O **crítico** revisa o plano: bloqueador impede aprovar, importante vai para você decidir, sugestão não trava.
- Com a sua aprovação, a Fábrica recebe tudo e segue como hoje.

**O que não muda:** a Fábrica, as regras de aprovação, os testes, a revisão e a publicação. O "Planejar comigo"
continua funcionando enquanto o Estúdio não estiver provado.

**Custo:** nada novo. Tudo roda pela assinatura, no Claude Code da oficina. Codex e Antigravity só entram quando
você ligar as contas, pelo plano P3 (PR #339).

**Canvas:** o Doop é o melhor candidato, mas tem uma condição de licença e consome memória. Recomendo:

- o Flow guarda os desenhos e as aprovações;
- o Doop entra como editor visual trocável, depois de um teste no seu Mac;
- se o Doop não passar no teste, um canvas próprio e simples cumpre o essencial.

Veja a seção 4.

---

## 1. Arquitetura

```text
 Dono (computador ou celular)
   │  conversa, anexos, áudio, aprovações
   ▼
 Flow (Next.js 16 + Postgres) ─── módulo novo "estudio" (D71) ───────────────────────────────
   │  Ideia ─ Conversa ─ Painel (decisões, pendências, materiais) ─ Canvas (telas versionadas)
   │  Plano mestre ─ Demandas dependentes ─ Crítica ─ Aprovação
   │  É o dono da memória: nada depende da sessão de um agente
   ▼  fila de turnos (como TurnoDePlanejamento hoje)
 Worker da oficina (Python, um por vez)
   │  monta o pacote do turno, roda o CLI da conta escolhida (P3), executa as ferramentas do Flow em nome do
   │  agente e grava a resposta no Flow
   ▼
 Agente (usuário Unix isolado, sem credencial do GitHub nem do Flow)
      Claude Code (Opus/Sonnet) ou, com o P3, Codex/Antigravity; lê só o que o pacote e a cópia autorizada trazem
```

### Princípios técnicos (decididos por mim, registrados aqui)

1. **A memória mora no Flow.** Cada turno recebe:
   - o resumo do painel, com as decisões aprovadas, as pendências e os materiais;
   - as últimas mensagens;
   - as telas aprovadas.

   Ninguém perde contexto ao trocar de agente, de modelo ou de dia. Retomar a sessão do CLI (`--resume`) é só uma
   otimização, usada quando a conta e o modelo são os mesmos.
2. **A resposta do parceiro é estruturada.** Um JSON com a mensagem, as ferramentas usadas e as mudanças propostas
   ao painel (decisão proposta, pendência nova, material, pedido de tela). O Flow valida e grava. O dono aprova
   as decisões; o agente só propõe.
3. **O agente pede, o worker busca.** O agente não tem credencial do Flow. Para consultar o conhecimento, as
   demandas ou outro projeto autorizado, ele devolve um pedido de ferramenta. O worker chama o Flow com o token
   dele, filtrado pelo escopo autorizado da ideia, e continua o turno com o resultado. É o mesmo padrão do GitHub:
   quem tem credencial é o worker, nunca o agente.
4. **Ferramentas por manifesto (D4).** O `fabrica/toolkit/manifesto.json` ganha o perfil `parceiro` e, para cada
   ferramenta, o modo padrão (auto, manual ou desligada), o custo em tempo e as permissões. Uma ferramenta nova
   entra por uma linha no manifesto mais um adaptador no worker, sem mudar a tela.
5. **Três autonomias separadas (D5):**
   - `autonomiaDoPlanejamento`: colaborativo, assistido ou autônomo;
   - `aprovacaoVisual`: cada tela ou o conjunto;
   - `nivelDeExecucao`: o `NivelDeAcompanhamento` de hoje.

   Em todos os modos o parceiro pode marcar uma pergunta como "preciso de você".
6. **Modelo explícito.** A escolha `executor:modelo` usa o `lerModeloEscolhido` e o `decidir` do P3. O turno
   registra `contaPrevista` ≠ `conta` quando há troca, e a tela mostra isso no chip do parceiro. O modelo que
   planeja e o que executa são campos diferentes.
7. **A fila da oficina continua sequencial.** Um turno de conversa é curto (alvo de até 3 min) e passa na frente
   das execuções que estão esperando, sem interromper a que já roda. A tela mostra "na fila, a Fábrica termina X
   em ~N min".

### Telas novas (todas com desenho no protótipo)

| Rota | Tela | Protótipo |
|---|---|---|
| `/estudio` | Central de criação | 1 Central |
| `/estudio/nova` | Como vamos trabalhar (configuração da ideia) | 2 Como trabalhar |
| `/estudio/[ideiaId]` | Conversa + painel | 3 Conversa |
| `/estudio/[ideiaId]/canvas` | Canvas: mapa, telas, seleção, navegação | 4 Canvas |
| `/estudio/[ideiaId]/canvas/[telaId]` | Comparar versões e aprovar | 5 Versões |
| `/estudio/[ideiaId]/plano` | Plano mestre | 6 Plano mestre |
| `/estudio/[ideiaId]/critica` | Crítico | 7 Crítico |
| `/estudio/[ideiaId]/aprovar` | Aprovação | 8 Aprovação |

No celular, as mesmas rotas mudam de forma: barra superior, abas embaixo (Estúdio, Conversa, Canvas, Plano), o
painel e o pedido de mudança abrem como folhas, e o Canvas mostra uma tela por vez com deslize.

---

## 2. O que é reaproveitado

| Já existe | Onde | Como entra no Estúdio |
|---|---|---|
| Turnos planejador/crítico com reserva, falhas e avisos | `fabrica-operacao/planejamento.ts`, `turnos.ts` | Ganha as finalidades `conversar`, `especialista`, `consolidar` e `desenhar`. Mesma reserva, mesmas falhas seguidas, mesmo aviso único |
| Pacote do turno com histórico das versões (PR #340) | `PacoteDoTurno.historico` | O crítico do plano mestre recebe as rodadas anteriores |
| Política "só alta bloqueia" (PR #341, espera o dono) | `vereditoDaCritica`, `criticar.md` | Alta = **bloqueador**, média = **importante**, baixa = **sugestão** (D8) |
| Validação e hash do plano | `plano.ts` (`validarPlano`, `hashDoPlano`, `mudancaMaterial`) | Cada demanda filha é validada como hoje. O plano mestre guarda o hash das filhas |
| Aprovação pela política | `aprovavelPelaPolitica` | Vale para cada demanda filha, sem mudar a regra |
| Mudança no meio do caminho | `mudanca.ts` | Mudar uma decisão ou tela aprovada aciona o mesmo mecanismo nas demandas afetadas |
| Etapa de desenho em HTML e `versaoDoDesenho`/`desenhoAprovado` | `Demanda`, `EtapaOperacional.arquivoId` | Passa a apontar para uma versão de tela do Canvas. A etapa antiga continua para as demandas sem Estúdio |
| Teste no navegador (inclusive em ambiente temporário) | `qa.py`, `qa_navegador.mjs` | Produz as capturas da comparação visual (P3 do Estúdio) |
| Conhecimento K1/K2 com escopo por cliente | `conhecimento/escopo.ts`, `busca.ts`, `transcrever.py` | Ferramenta "base de conhecimento". Reunião ou áudio anexado à ideia vira fonte K2 ligada à ideia |
| Busca com IA de demandas | `/demandas/busca`, `buscador.py` | Ferramenta "demandas parecidas" |
| Decidir (cartão de fecho) | `src/modules/decidir/` | Pergunta "preciso de você" vira cartão no Decidir quando o dono não está no Estúdio |
| Contas, executores, modelo escolhido e cotas | Plano P3, PR #339 | Escolha do parceiro e de quem executa. Nada de cadastro novo |
| Toolkit por perfil | `fabrica/worker/toolkit.py`, `manifesto.json` | Novo perfil `parceiro` e ferramentas com modo |
| Anexos de mensagem e arquivos da demanda | `AnexoDaMensagem`, `ArquivoDaDemanda` | Mesmo armazenamento para os materiais da ideia |
| Archify, Superpowers (brainstorming, writing-plans), auditoria de segurança | toolstack, skills na conta do agente | Disponíveis ao parceiro pelo CLI. Archify devolve um HTML que vira material |

**Não duplicar:** contas e modelos ficam no P3; a regra do crítico fica no #341; o conhecimento fica no K1/K2.
O Estúdio só consome essas peças.

---

## 3. Modelo de dados (Prisma, proposta)

```prisma
model Ideia {
  id                      String   @id @default(uuid())
  titulo                  String
  origem                  String   // ideia | projeto_novo | evolucao | reuniao | documento | demanda_rapida
  clienteId               String?  // opcional (D7: ideia sem projeto)
  projetoId               String?
  estado                  String   // explorando | consolidando | em_critica | aprovada | arquivada
  parceiro                String   // 'claude:opus' (lerModeloEscolhido do P3)
  autonomiaDoPlanejamento String   // colaborativo | assistido | autonomo
  aprovacaoVisual         String   // cada_tela | conjunto
  nivelDeExecucao         NivelDeAcompanhamento
  escopo                  Json     // { conversa: true, clientes: [id], projetos: [id], padroes: bool }
  ferramentas             Json     // { conhecimento: 'auto', web: 'manual', ... } (validado contra o manifesto)
  criadaPorId             String?
  criadaEm                DateTime @default(now())
  atualizadaEm            DateTime @updatedAt
}

model MensagemDaIdeia {        // conversa livre; anexos reusam AnexoDaMensagem
  seq        BigInt  @id @default(autoincrement())
  id         String  @unique @default(uuid())
  ideiaId    String
  autor      String  // dono | parceiro | especialista | critico | sistema
  papel      String? // especialista: seguranca | dados | interface ...
  texto      String
  ferramentas Json?  // [{ nome, resumo, fontes: [...] }] mostrado como cartão recolhível
  pergunta   Json?   // "preciso de você": { texto, opcoes, bloqueia: [demanda|tela] }
  turnoId    String? @unique
  criadaEm   DateTime @default(now())
}

model RegistroDaIdeia {        // o painel organizado
  id         String  @id @default(uuid())
  ideiaId    String
  tipo       String  // decisao | pendencia | referencia
  texto      String
  estado     String  // proposta | aprovada | recusada | substituida | resolvida
  origem     Json    // { mensagemId } | { itemDeConhecimentoId, versao } | { especialista }
  substituiId String? // mudar uma decisão aprovada cria um registro novo (histórico, invariante 4)
  decididoPorId String?
  decididoEm DateTime?
}

model MaterialDaIdeia {
  id        String @id @default(uuid())
  ideiaId   String
  tipo      String  // arquivo | audio | reuniao | documento | diagrama | pesquisa
  arquivoId String? // armazenamento já existente
  fonteId   String? // FonteDeConhecimento (K2) quando for reunião, áudio ou documento
  titulo    String
}

model Canvas {                 // permanente: pertence ao projeto (ou à ideia até virar projeto)
  id         String  @id @default(uuid())
  projetoId  String?
  ideiaId    String?
  identidade Json    // tokens e componentes reutilizáveis (HTML de referência)
  editor     String  @default("flow") // flow | doop (ver seção 4)
  externoId  String? // id do canvas no Doop, se usado
}

model TelaDoCanvas {
  id        String @id @default(uuid())
  canvasId  String
  nome      String
  trilha    String // jornada: "Paciente", "Recepção"
  ordem     Int
}

model VersaoDaTela {
  id        String  @id @default(uuid())
  telaId    String
  numero    Int
  html      String  // HTML isolado; links data-ir="<telaId>" formam o protótipo e o mapa
  pedido    String? // o que o dono pediu (com o seletor do elemento)
  autor     String  // parceiro | dono | importado
  estado    String  // rascunho | em_revisao | aprovada | substituida
  aprovadaPorId String?
  aprovadaEm DateTime?
  @@unique([telaId, numero])
}

model PlanoMestre {
  id        String @id @default(uuid())
  ideiaId   String @unique
  // revisões reusam RevisaoDoPlano (estado, crítica, problemas, histórico)
}

// Demanda (existente) ganha:
//   ideiaId String?, planoMestreId String?, ordemNoPlano Int?
//   dependeDe String[]          // ids de demandas do mesmo plano mestre
//   liberarQuando String?       // 'no_ar' (D77) | 'aprovada'
//   telasAprovadas String[]     // ids de VersaoDaTela que a demanda deve seguir
//   aguardaDecisao String?      // RegistroDaIdeia (pendência) que segura a liberação
// TurnoDePlanejamento ganha: ideiaId String? (turno do Estúdio sem demanda ainda)
```

**Regras puras (com teste antes, em `src/modules/estudio/model.ts`):**
- `podeConsolidar(ideia)`: sem pergunta "preciso de você" aberta que bloqueie o núcleo.
- `telaAprovavel(versao)` e `mudouTelaAprovada(antes, depois)`: uma versão nova numa tela aprovada volta para
  "em revisão" e marca as demandas afetadas (D10 "não alterar desenhos aprovados sem nova versão").
- `liberacoes(planoMestre, demandas)`: devolve as demandas que podem começar. Uma demanda é liberada quando cada
  dependência tem `noArEm` (D77) e não há `aguardaDecisao` aberta.
- `vezDoTurnoDoEstudio(foto)`: o `proximoTurno` do Estúdio, sem limite de perguntas e com o limite de rodadas do
  crítico.
- `escopoPermitido(ideia, pedido)`: nenhum projeto, cliente ou conhecimento fora do escopo da ideia, com teste
  para cada vazamento possível.

---

## 4. Avaliação do Canvas (D10)

**Como foi avaliado (30/11):**
- Doop e Velloo foram clonados numa pasta isolada, e li a licença, o README, as dependências e o código.
- OpenPencil, OpenStitch e Penpot foram lidos pela API do GitHub (licença, docs, compose, atividade).
- Nada foi instalado nem executado. Não rodei nenhum deles, porque isso exigiria baixar imagens Docker; fica
  para o teste P1a, com o seu ok.

| | **Doop** | Velloo | OpenPencil | OpenStitch | Penpot |
|---|---|---|---|---|---|
| Licença | **AGPL-3.0** + CLA | Apache-2.0 | MIT | MIT | MPL-2.0 |
| Uso comercial com repo público | Sim, **se usado sem modificar**, como serviço separado. Modificado e servido, é preciso publicar as mudanças | Livre | Livre | Livre | Livre |
| Tecnologia | React + Node + Postgres + Chromium | React + Bun, local | Vue + Skia/WASM | React + FastAPI + LLM local | Clojure + JVM, 7 serviços |
| Memória estimada | ~1–1,5 GB | ~0,3–0,6 GB | no navegador | LLM de 19 GB | 3–4 GB (docs pedem 16 GB) |
| Formato | **HTML por tela** | JSON em git | `.fig` binário | HTML por tela | próprio, no Postgres |
| Agentes leem e escrevem | **MCP, REST e CLI** (`pull`, `push`, `diff`, `screenshot`) | MCP + CLI | MCP + CLI | não | MCP, mas precisa de aba de navegador aberta |
| Várias telas, protótipo navegável | sim (`data-doop-on`) | só setas | protótipo não suportado | "Play mode" | sim |
| Seleção de elemento para a IA | sim ("Ask AI" com seletor) | não | não | não | parcial |
| Versões e aprovação por tela | sim (`ready_for_dev` volta a "revisar" se o HTML muda) | não (aprovação só na nuvem paga) | não | não | versões sim, aprovação não |
| Comparação visual de versões | não confirmada | não | não | não | não |
| Maturidade | 2,4 mil★, 38 contribuidores, v0.16, **criado em ago/2026** | 10★, 2 contribuidores | 10 mil★, 96 contribuidores | 7★, abandonado | 63 mil★, maduro |
| Segurança | iframe isolado; telemetria desligada por padrão; cobrança e IA opcionais | só local | ping diário; `eval` de JS | **sem login** | plugin executa JS |

**Recomendação:**

1. **O Flow é o dono dos desenhos.**
   - O Flow guarda as telas, as versões e as aprovações (`VersaoDaTela`), o que dá auditoria (invariante 4) e
     independência de fornecedor.
   - O formato é HTML por tela com atributos de navegação (`data-ir`). É a mesma ideia do Doop e do OpenStitch;
     copiamos a convenção, não o código, então não há risco de AGPL.
2. **Um canvas próprio mínimo entra primeiro (P1)**, sobre o que já fazemos na etapa de desenho:
   - telas em iframes isolados, com zoom e mapa;
   - modo navegar;
   - seleção de elemento (o Flow injeta no iframe um script só de seleção e devolve o seletor CSS);
   - versões e aprovação.

   É o que o protótipo mostra. Cobre a jornada sem dependência nova.
3. **O Doop é o editor visual opcional**, ligado por `Canvas.editor = 'doop'`, depois do teste P1a:
   - roda a imagem oficial **sem modificação**, num `docker compose` próprio, sem `ANTHROPIC_API_KEY` e com
     cadastro fechado;
   - o worker (não o agente) faz `doop pull`/`push` com a chave do Doop, e o agente só edita arquivos HTML na
     cópia dele;
   - o Flow lê as versões e espelha as aprovações; aprovar continua sendo no Flow.

   Assim, se o Doop parar, mudar de licença ou levar recursos para a nuvem paga (sinais: CLA e código de cobrança
   no repositório), nada se perde.
4. **Velloo:** serve de referência de formato (JSON em git, Apache-2.0), não como produto.
   **OpenPencil:** acompanhar até ele ter protótipo. **Penpot:** pesado demais para a oficina.
   **OpenStitch:** descartado.

**P1a, teste do Doop (sem instalar na oficina):**
- No Mac do dono, numa pasta isolada, com o ok dele para baixar as imagens.
- Medir a memória em repouso e com 20 telas.
- Conferir se ele abre dentro do Flow (iframe, CSP).
- Conferir se a API dá versões e aprovação sem a interface.
- Conferir se a CLI funciona sem a chave de IA.
- Resultado em `docs/superpowers/specs/<data>-estudio-p1a-doop.md`.
- Só depois, e com a sua decisão (seção 9), ele vai para a oficina ou para outra máquina.

---

## 5. Executores e modelos, sem nada em silêncio

- **Parceiro (planeja):** `Ideia.parceiro`, escolhido na tela "Como vamos trabalhar" entre as contas **ligadas**
  do P3. Sem o P3 aplicado, só aparecem Claude Opus e Claude Sonnet da conta principal.
- **Especialista:** cada chamada registra conta e modelo na própria mensagem. Por padrão é o Sonnet; você pode
  escolher outro.
- **Crítico:** independente do parceiro. Por padrão um modelo diferente do que planejou, e nunca o mesmo turno.
- **Quem executa:** por demanda filha, no plano mestre (`Demanda.modeloEscolhido` do P3). A revisão segue a regra
  de sempre (D2 do P3).
- **Cota acabou:** um turno da conversa **espera e avisa** ("a principal volta às 19h"). Ele não troca de
  fornecedor sozinho. Na execução vale a cadeia do P3 que você aprovar (D1 do P3). Toda troca aparece no chip e no
  histórico do turno (`contaPrevista` ≠ `conta`).
- **Credenciais:** o login de cada assinatura fica só no próprio CLI. O worker recusa chave de API paga, como no
  P3. O agente nunca recebe o token do Flow, do GitHub nem do Doop.

---

## 6. Fases e incrementos

Cada incremento termina com: testes (`format:check`, `lint`, `typecheck`, `test`, integração quando houver
banco), revisão independente, a tela conferida no navegador no computador e no celular (D74), e um PR.

### F0, preparação (sem código de produto)
- **F0.1** Você aprova este plano e o protótipo (as 8 telas). Cada incremento com tela traz o desenho final da
  sua tela para o ok.
- **F0.2** Você responde às decisões da seção 9.

### P0, fundação do planejamento
| Inc. | Entrega | Depende de |
|---|---|---|
| **E1** | Módulo `estudio` no catálogo (D71), modelo de dados (Ideia, Mensagem, Registro, Material), regras puras com teste | F0 |
| **E2** | Central de criação (`/estudio`): começar por ideia, projeto novo, evolução, reunião, documento ou demanda rápida. "Continuar" lista as ideias. Demanda rápida abre o formulário de hoje | E1 |
| **E3** | "Como vamos trabalhar": parceiro, as três autonomias, escopo de contexto, ferramentas. Escopo aplicado no servidor (`escopoPermitido`) | E1; P3b para mostrar Codex e Antigravity |
| **E4** | Conversa persistente: turno `conversar` no worker (prompt `parceiro.md` com brainstorming), resposta estruturada, painel organizado (decisões propostas → aprovar), pergunta "preciso de você" em qualquer modo. Prioridade da conversa na fila | E1, E3 |
| **E5** | Ferramentas do Flow pelo worker: base de conhecimento, demandas parecidas, leitura de projeto autorizado (cópia só leitura). Manifesto com perfil `parceiro` | E4 |
| **E6** | Consolidar em **uma** demanda: a ideia vira a `Demanda` de hoje (motor v2) com as decisões e os materiais no pacote. O fluxo atual segue igual | E4 |

### P1, planejamento visual
| Inc. | Entrega | Depende de |
|---|---|---|
| **P1a** | Teste do Doop no Mac (relatório, sem produto) | F0.2 |
| **E7** | Canvas próprio: dados (Canvas, Tela, Versão), quadro com várias telas, mapa e trilhas, modo navegar (`data-ir`), versões | E1 |
| **E8** | Seleção de elemento e pedido localizado: o turno `desenhar` gera a versão nova de **uma** tela. Comparar versões e aprovar tela por tela. Mudança em tela aprovada pede nova aprovação | E7, E4 |
| **E9** | Archify e protótipos HTML na conversa: o diagrama vira material e a tela proposta vai para o Canvas | E4, E7 |
| **E10** | Desenhos aprovados no pacote da Fábrica: a etapa de desenho passa a apontar para `VersaoDaTela`, e a demanda leva `telasAprovadas` | E6, E8 |
| **E11** | (Se o P1a passar e você aprovar.) Doop como editor opcional: o worker sincroniza e o Flow espelha versões e aprovações | P1a, E8 |

### P2, planejamento avançado
| Inc. | Entrega | Depende de |
|---|---|---|
| **E12** | Especialistas e segunda opinião (segurança, dados, interface), com modelo à escolha | E4 |
| **E13** | Plano mestre: o turno `consolidar` divide em demandas com `dependeDe`, critérios e telas. Pedido pequeno continua com uma demanda | E6, E10 |
| **E14** | Liberação condicionada: a demanda seguinte começa sozinha quando a anterior está **no ar** (D77) e sem decisão pendente | E13 |
| **E15** | Crítico no plano mestre e sob pedido na conversa: bloqueador, importante, sugestão; histórico das rodadas; no máximo 3 rodadas, depois você decide | E13; PR #341 |
| **E16** | Anexar reunião, áudio e documento no meio da conversa: vira fonte K2 ligada à ideia, com trechos citáveis | E4; K2 no ar |
| **E17** | Mais ferramentas: pesquisa na web, navegador (Playwright) no site no ar, auditoria de segurança (manuais por padrão) | E5 |

### P3, refinamento
| Inc. | Entrega | Depende de |
|---|---|---|
| **E18** | Celular especializado: gravar áudio, folhas, aprovar pelo celular, retomar de onde parou em outro aparelho (a base já sai responsiva no P0) | P0–P1 |
| **E19** | Avisos (por onde for decidido na seção 9): crítico terminou, pergunta para você, demanda liberada | E15 |
| **E20** | Comparação visual automatizada: captura da implementação no teste no navegador × tela aprovada, lado a lado e com diferença marcada | E10, teste no navegador |
| **E21** | Métricas: tempo e tokens por ideia, por ferramenta e por modelo (no painel de Desempenho) | E4 |
| **E22** | Codex e Antigravity como parceiro, especialista ou crítico | P3d do PR #339 |

**Ordem sugerida:** F0 → E1–E6 (P0) → P1a em paralelo com E7 → E8–E10 → E12–E15 → E16–E17 → P3.
A execução na oficina continua sequencial; a ordem acima é de desenvolvimento.

---

## 7. Riscos

| Risco | O que o plano faz |
|---|---|
| A conversa fica lenta porque a oficina está ocupada | Turno de conversa curto e na frente da fila. A tela mostra a espera. Execução longa não é interrompida |
| A oficina sobrecarrega (4 núcleos, 7,8 GB) | Um agente por vez. O canvas próprio não roda nada na oficina (é o navegador que mostra). O Doop só entra depois de medido. A transcrição curta tem limite de tamanho |
| Perder contexto entre sessões ou agentes | A memória é do Flow. Cada turno leva o painel e as decisões aprovadas. Teste: trocar de modelo no meio mantém as decisões |
| Trocar modelo ou conta em silêncio | Regras do P3 (`contaPrevista`), o chip do parceiro e "espera e avisa" na conversa |
| Acesso a projeto ou conhecimento não autorizado | `escopoPermitido` no servidor, o worker filtra antes de entregar e cada vazamento tem teste de integração |
| Dado de cliente no repositório | Ideias, telas e materiais ficam no banco, nunca no repositório. Os testes usam dados fictícios |
| Texto de reunião ou documento dando ordem ao agente | Material é dado, não instrução (como no K2). A saída tem esquema validado. O agente só propõe e o dono aprova |
| O crítico em volta sem fim | Histórico (#340) e só bloqueador refaz (#341). Depois de 3 rodadas, você decide |
| Protótipo confundido com código pronto | A aprovação diz "é protótipo". A demanda só fecha no ar e conferida (D77). A comparação visual vem no E20 |
| Doop: licença, juventude, nuvem paga | Sem fork, sem modificação, como serviço separado. O Flow continua dono dos dados. O canvas próprio funciona sem ele |
| O "Planejar comigo" e o Estúdio convivem e confundem | A demanda rápida continua no fluxo atual. Substituir o "Planejar comigo" só com o seu ok depois do aceite do P1 |
| Escopo grande demais | Cada fase entrega algo usável sozinho. Nenhuma fase depende de uma fase posterior |

---

## 8. Critérios de aceite por fase

**P0:**
- Começo uma ideia sem projeto, por texto e por áudio, e ela aparece em "Continuar".
- Escolho o parceiro, a autonomia e o escopo. Mudo a autonomia no meio e a próxima resposta respeita a mudança.
- O parceiro consulta o conhecimento e as demandas e mostra as fontes. Não lê nada fora do escopo (teste de
  integração).
- Decisões, pendências e materiais aparecem no painel sem eu pedir. As decisões só valem depois do meu ok.
- No modo autônomo ele para quando há uma dúvida de produto.
- Fecho o navegador, abro no celular no dia seguinte e está tudo lá.
- Consolidar gera a demanda de hoje, e ela segue o fluxo da Fábrica sem mudança.
- Nenhuma troca de modelo sem registro. Nenhum custo novo.

**P1:**
- O Canvas mostra várias telas e o mapa da jornada. O modo navegar funciona.
- Toco num elemento, peço a mudança, e só aquela tela ganha versão nova.
- Comparo versões lado a lado e aprovo tela por tela.
- Mudar uma tela aprovada pede aprovação de novo e avisa quais demandas usam a tela.
- A demanda chega à Fábrica com as telas aprovadas. O Canvas continua lá depois da entrega.
- Relatório do P1a com a medição do Doop.

**P2:**
- Um pedido grande sai como plano mestre com dependências e critérios. Um pequeno sai como uma demanda só.
- A demanda 2 começa sozinha quando a 1 fica no ar.
- Uma pendência aberta segura só a demanda que depende dela.
- O crítico separa bloqueadores, importantes e sugestões. Em no máximo 3 rodadas eu decido.
- Anexo uma reunião no meio da conversa e o parceiro cita o trecho.
- Uma ferramenta nova entra pelo manifesto sem mudar a tela.

**P3:**
- Gravo áudio, aprovo tela e aprovo plano pelo celular.
- Recebo aviso quando o crítico termina ou quando há pergunta para mim.
- A comparação visual mostra as diferenças entre o aprovado e o implementado.
- As métricas mostram o custo por ideia.
- Codex ou Antigravity funcionam como parceiro, se as contas estiverem ligadas.

---

## 9. Decisões do dono (30/11/2026)

| # | Pergunta | Decisão |
|---|---|---|
| 1 | Canvas próprio ou Doop? | **Doop já integrado.** O Flow continua dono das versões e aprovações; o Doop é o editor visual. O visualizador próprio fica só para comparar versões, aprovar e o celular |
| 2 | Onde roda o Doop | Teste no Mac; **na oficina se a medição couber com folga** (autorizado baixar as imagens e instalar) |
| 3 | Demandas filhas pedem nova aprovação? | **Não. Depois do plano aprovado, a Fábrica faz tudo sozinha.** Volta para o dono só quando a ideia veio de um cliente (ideia com cliente externo, relato ou ticket), ou quando o crítico mantém um bloqueador depois de 3 rodadas |
| 4 | Conversa na frente da fila | **Sim** |
| 5 | Áudio na hora, até 3 min | **Sim** |
| 6 | Avisos no celular | **Telegram, mesmo bot dos alertas das VPS** (exceção à D70, registrada como D84) |
| 7 | "Planejar comigo" | **O Estúdio entra já no lugar dele.** As demandas que já estão em planejamento terminam na tela antiga |
| 8 | Pesquisa na web e navegador | **Um botão simples na conversa para liberar** (desligados até o dono apertar) |

Outras aprovações do mesmo dia: PR #341 (crítico só bloqueia achado alto) e PR #339 (plano P3, contas e
modelos). Merge de cada incremento sozinho, depois de testes, revisão independente e CI verdes; o dono confere
no fim de cada fase (P0, P1, P2, P3).

### Mudanças no plano por causa das decisões

- **E7 passa a ser "Doop integrado"** (antes E11): P1a vira a instalação medida (Mac → oficina). O `Canvas.editor`
  nasce `doop`, e o worker sincroniza com `doop pull/push` com a chave dele, nunca o agente. O quadro do Canvas
  abre o Doop embutido. Se o embutir falhar (CSP), abre ao lado. Mapa, seleção e "pedir mudança" usam o
  seletor que o Doop devolve.
- **E2 e E6:** o nível "Planejar comigo" do formulário de demanda leva ao Estúdio (ideia ligada ao projeto). A tela
  `/fabrica/planejar/[id]` fica só para as demandas que já estavam em planejamento.
- **E3 e E17:** pesquisa na web e navegador viram um botão "Liberar pesquisa e navegador" por ideia.
- **E14:** liberação automática das demandas filhas com aprovação pela política do plano mestre aprovado
  (`aprovavelPeloPlanoMestre`): o plano da filha dentro do escopo aprovado e sem bloqueador. Ideia de cliente →
  cada filha vai para o dono.
- **E19:** avisos pelo Telegram (D84).
