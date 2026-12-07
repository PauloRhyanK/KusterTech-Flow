# Estúdio — pacotes grandes e roteiro de etapas (design)

**Data:** 05/12/2026 · **Estado:** aguardando revisão do dono · **Base:** `main` em `77c015c5`

## Por que

O dono quer entregar ao Estúdio um pacote de especificação grande — o caso real é o CAIS V2 Aquisição e
Performance: 37 arquivos `.md`/`.csv` (~124 KB, ~31 mil tokens), 17 decisões, 10 marcos (M0–M9), 33 telas, um
prompt de canvas e 18 pendências — e que o Estúdio **se organize sozinho** em etapas que aguenta, sem perder
informação. Hoje ele não aguenta:

| Limite atual (código no `main`) | Efeito no pacote |
|---|---|
| Anexo sem zip, um arquivo por envio (`compositor.tsx:377-383`, `fontes.ts:27-46`) | 37 envios e 37 mensagens |
| Só 3 fontes por pacote, 60 mil caracteres no total (`reunioes-da-ideia.ts:232`, `reunioes.ts:658`) | Mais da metade do texto não chega; o agente só vê o título das outras |
| Janela de 30 mensagens (`turno.ts:99`) | Colar o texto também se perde |
| Plano mestre com 2–8 demandas, sem nível acima (`contrato.ts:444,469`) | 10 marcos não cabem |
| `PlanoMestre.ideiaId @unique` | Um plano por ideia; não há como planejar por partes |
| Aviso do que ficou de fora só para o agente (`deFora`) | O dono não sabe o que o agente não viu |

## O que o dono decidiu (05/12)

1. **Caminho A:** roteiro de etapas, com cada etapa detalhada só quando chega a vez.
2. **Entre etapas segue sozinho:** o dono aprova o roteiro uma vez; o Estúdio detalha e abre cada etapa sem
   voltar a ele, salvo nos casos da seção 3.5.
3. Entrada por **zip ou vários arquivos**, no computador e no celular.
4. Canvas continua no Doop do Estúdio. Desenhar dentro do canvas próprio de um cliente (como pede o
   `16-CANVAS-PROMPT.md` do CAIS) está **fora** deste trabalho.

## Fora do escopo

- Aumentar os tetos atuais de pacote (3 fontes, 60 mil caracteres, 30 mensagens, 600 s por turno).
- Ideias dentro de ideias (caminho B) e simples aumento de limites (caminho C).
- Pacote com imagens, áudio ou vídeo dentro do zip.
- Mudar o motor das demandas filhas (`abrirDemanda`, política das filhas, esteira).

---

## 1. Pacote como material

### 1.1 Entrada

- O seletor de anexo do Estúdio passa a aceitar `.zip` e **seleção múltipla** (`multiple`) de `.md`, `.txt`,
  `.csv` e `.pdf`. Vários arquivos soltos num mesmo envio formam um pacote, como o zip.
- Rota nova `POST /api/estudio/ideias/[id]/pacote` (a de áudio/arquivo único continua como está).
- **Segurança do zip** (função pura `lerZip` em `src/modules/estudio/pacote.ts`, com teste antes):
  - entram só `.md`, `.txt`, `.csv`, `.pdf`, conferindo os primeiros bytes como hoje (`audio.ts:89-93`);
  - até **200 arquivos** e **50 MB descompactados**; acima disso o envio é recusado inteiro, com o motivo;
  - caminho com `..`, absoluto, link simbólico ou nome com bytes de controle: recusado (o arquivo, não o pacote);
  - `__MACOSX/`, `.DS_Store` e arquivos ocultos: ignorados em silêncio;
  - descompactar em memória com limite por arquivo (10 MiB, o teto de texto atual) para não aceitar zip-bomba;
  - o resultado lista **o que não entrou e por quê** (`tipo_nao_aceito`, `caminho_invalido`, `grande_demais`).
- O conteúdo do pacote é dado, nunca instrução (mesma regra dos prompts de hoje).

### 1.2 Dados

- Modelo novo `PacoteDaIdeia`: `id`, `ideiaId`, `titulo` (nome do zip ou "N arquivos"), `criadoPorId`,
  `criadoEm`, `naoEntraram Json` (a lista do 1.1).
- `FonteDeConhecimento` ganha `pacoteId String?` e `caminho String?` (caminho relativo dentro do pacote, ex.:
  `11-MILESTONES/M2.md`), com `@@unique([pacoteId, caminho])`.
- Cada arquivo vira **uma fonte** da ideia, com fragmentos gerados na hora para texto (como `fontes.ts:262`) e
  pelo K2 para PDF.
- A conversa recebe **uma** `MensagemDaIdeia`: "Anexei o pacote *CAIS-V2* (37 arquivos)", com a lista abrível e
  o que não entrou.
- Remover o pacote remove (estado `removida`) todas as suas fontes.

### 1.3 Índice no pacote do turno

- Todo turno de uma ideia com pacote leva `pacotes[]`, cada um com `indice[]`: `caminho`, `titulo` (primeiro
  `# ` do arquivo, ou o nome), `tamanho` em caracteres e `estado` (`pronto` ou `processando`, para PDF).
- Teto do índice: 12 mil caracteres por turno. Acima disso, o índice vai agrupado por pasta (pasta + quantidade)
  e o corte é registrado (seção 4).
- **README inteiro:** se o pacote tem `README.md` ou `00-README.md` na raiz, ele vai completo (até 20 KB), porque
  costuma dizer a ordem de leitura.
- As fontes de um pacote **não disputam** as 3 vagas de `reunioesDaIdeia`: elas saem da lista de candidatas, e
  o índice as cobre. As vagas continuam para reuniões e documentos avulsos.

## 2. Ferramenta `ler_material`

- Nova ferramenta do parceiro e do especialista, modo padrão `auto`, ativa só quando a ideia tem pacote.
- Pedido: `{ ferramenta: 'ler_material', caminhos: [{ pacoteId, caminho, secao? }] }`, até **5 caminhos** por
  pedido; `secao` é o texto de um título `##` e devolve só aquela seção.
- Resposta: o texto de cada arquivo (ou seção), até **20 KB** cada, com `cortado: true` quando passou; caminho
  inexistente volta `{ erro: 'nao_existe' }`. Respeita o teto de 30 mil caracteres por continuação e as 3 rodadas
  de 3 pedidos que já existem (`estudio.py:176-178`).
- Executada **no Flow** (como `conhecimento`, em `ferramentas-do-flow.ts`), lendo os fragmentos da revisão mais
  recente da fonte — o worker não acessa arquivos.
- Cada trecho devolvido ganha `ref` (`fonte:<id>#<caminho>`), então pode virar fonte citada numa decisão, como os
  trechos de `conhecimento`.
- `conhecimento` continua servindo para busca por palavra, já incluindo as fontes do pacote.

## 3. Roteiro de etapas

### 3.1 Terceira resposta do `consolidar`

`respostaDaConsolidacaoSchema` ganha a variante `roteiro`:

```ts
etapaDoRoteiro = {
  chave: /^e([1-9]|1[0-2])$/,
  titulo: texto(1, 120),
  objetivo: texto(1, 500),
  materiais: string[]        // caminhos do índice; até 40
  telas: uuid[]              // telas já aprovadas que a etapa usa; até 12; cada tela em uma etapa só
  dependeDe: chave[]         // até 11; sem ciclo; pelo menos uma começa livre
  criteriosDeSaida: texto(1, 300)[1..8]
  aguarda: uuid[]            // pendências bloqueantes; até 5
  foraDoEscopo: texto(1, 300)[0..10]
}
roteiro = { tipo: 'roteiro', resumo: cortado(600), etapas: etapaDoRoteiro[2..12], arquivosFora: { caminho, motivo }[] }
```

O prompt `consolidar.md` ganha a regra: use `roteiro` quando o trabalho não cabe em 8 demandas pequenas, ou
quando o material já vem dividido em marcos/fases; nesse caso **não** escreva demandas ainda.

### 3.2 Validação (função pura, teste antes)

`validarRoteiro` em `src/modules/estudio/roteiro.ts`:
- chaves `e1…eN` sem pular; títulos distintos; dependências válidas e sem ciclo;
- **cobertura:** todo caminho do índice está em alguma etapa (`materiais`) ou em `arquivosFora`; caminho que não
  existe no índice é erro;
- telas só aprovadas e cada uma em no máximo uma etapa;
- pendência bloqueante aberta está no `aguarda` de alguma etapa.

As mesmas 3 versões inválidas seguidas avisam o dono (`plano-mestre.ts:575`).

### 3.3 Crítico e aprovação do dono

- O crítico (`criticar-plano-mestre.md`) ganha uma seção para roteiro: divisão das etapas, ordem, cobertura,
  critérios de saída verificáveis e se alguma etapa claramente passa de 8 demandas.
- Mesmas 3 rodadas sem o dono antes de devolver (`plano-mestre.ts:273`).
- **Aprovação do dono, uma vez**, na tela `/estudio/[ideiaId]/aprovar`: etapas em ordem, dependências, critérios,
  telas por etapa e a lista de **arquivos fora** em destaque.

### 3.4 Detalhar cada etapa (sozinho)

- Uma etapa fica **pronta para detalhar** quando todas as etapas de que depende estão **no ar**: todas as demandas
  da etapa com `encerrada = 'no_ar'`. A(s) etapa(s) sem dependência ficam prontas no momento da aprovação.
- O Flow cria um turno novo, **`detalhar_etapa`** (mesmo worker, mesmo prazo de 600 s), com pacote:
  - o roteiro aprovado e a etapa;
  - o índice do pacote, com os `materiais` da etapa marcados, e `ler_material` liberado;
  - **o que já foi feito:** para cada etapa anterior, as demandas filhas (título, critérios, `noArEm`, ressalva se
    houver) e mudanças de roteiro já feitas;
  - pendências abertas e decisões do dono, como hoje.
- Resposta: `plano_mestre` (2–8 demandas, mesmo schema de hoje), `uma` (etapa pequena) ou **`dividir`**:
  `{ tipo: 'dividir', motivo, etapas: etapaDoRoteiro[2..3] }`, que substitui a etapa por 2 ou 3 novas no roteiro.
  Quem dependia da etapa original passa a depender da última nova. `dividir` vale **até 2 vezes** por etapa de
  origem; na terceira, vira parada para o dono.
- O plano da etapa passa pelo crítico (3 rodadas). Aprovado pelo crítico, o Flow **aprova sozinho** com o mesmo
  caminho de `aprovarPlanoMestre` (ordem topológica, travas, política das filhas), registrando `aprovadoPor =
  null` e `aprovadoAutomaticamente = true`. As filhas herdam a escolha de contas e tetos da ideia, como hoje.
- Uma etapa só detalha por vez por ideia (a trava de turno da ideia já garante).

### 3.5 Quando volta ao dono

A etapa fica `parada` e o Decidir recebe um cartão quando:
1. o crítico não aprovou depois de 3 rodadas;
2. há pendência bloqueante aberta no `aguarda` da etapa;
3. a etapa precisa de **tela nova** ainda não aprovada (regra de desenho antes, D74): o Estúdio desenha em levas de
   até 6 telas pelo turno de conversa e espera o ok; aprovadas, o detalhamento segue sozinho;
4. `dividir` pela terceira vez;
5. alguma demanda da etapa anterior foi encerrada sem ir ao ar (cancelada/recusada) — o roteiro não avança sobre
   uma base que não existe.

Mudar o roteiro por `dividir` não para nada: o dono recebe só um aviso informativo.

### 3.6 Dados

- `Roteiro`: `id`, `ideiaId @unique`, `estado` (`consolidando`, `criticando`, `aguardando_dono`, `aprovado`,
  `concluido`, `cancelado`), `aprovadoPorId`, `aprovadoEm`, `rodadasSemODono`, revisões como `RevisaoDoPlanoMestre`.
- `EtapaDoRoteiro`: `id`, `roteiroId`, `chave`, `titulo`, `objetivo`, `materiais String[]`, `telas String[]`,
  `dependeDe String[]`, `criteriosDeSaida Json`, `aguarda String[]`, `estado` (`aguardando`, `detalhando`,
  `em_execucao`, `no_ar`, `parada`, `substituida`), `origemId` (etapa dividida), `divisoes Int`, `motivoDaParada`.
- `PlanoMestre`: `ideiaId` deixa de ser `@unique`; ganha `etapaId String? @unique` e
  `aprovadoAutomaticamente Boolean @default(false)`. Um índice parcial único em
  `ideiaId WHERE etapaId IS NULL` preserva a regra atual para ideias sem roteiro. Consultas que usam
  `ideia.planoMestre` passam a filtrar `etapaId IS NULL` ou a receber a etapa.
- Migração só aditiva; ideias e planos existentes não mudam.

### 3.7 Tela

- A página da ideia ganha uma **faixa do roteiro**: as etapas em linha, cada uma com estado (aguardando,
  detalhando, em execução, no ar, parada) e, ao abrir, as demandas filhas e o motivo da parada.
- **Desenho antes do código (D74):** a faixa e a tela de aprovação do roteiro entram no protótipo do Estúdio e
  precisam do ok do dono antes da implementação.

## 4. O que o agente viu (avisos de corte)

- `TurnoDePlanejamento` passa a guardar `cobertura Json`: arquivos lidos completos, por índice, pedidos por
  `ler_material` (lidos, cortados, inexistentes), fontes `deFora`, telas sem HTML e mensagens fora da janela.
- Na conversa, uma linha discreta por turno: "Leu 4 arquivos; os outros 33 pelo índice".
- **Alerta** (tom de aviso) só quando algo saiu **sem cobertura**: fonte fora sem índice que a cubra, índice
  agrupado por tamanho, arquivo pedido que não pôde ser lido.
- O envio do pacote mostra na hora o que não entrou e o motivo (1.1).

## 5. Testes

- **Unitários (antes do código):** `lerZip` (tipos, limites, caminhos, zip-bomba), `indiceDoPacote`, `lerSecao`,
  `validarRoteiro` (cobertura, ciclos, telas), `etapasProntas` (dependências no ar, encerradas sem ir ao ar),
  `aplicarDivisao` (religar dependências, limite de 2), schema das respostas `roteiro` e `dividir`.
- **Integração:** envio de zip cria pacote + fontes + uma mensagem; `ler_material` respeita escopo da ideia;
  aprovação do roteiro detalha a primeira etapa; etapa vira `no_ar` e a seguinte detalha; aprovação automática
  abre filhas com a política atual; cada caso da 3.5 para a etapa e cria o cartão.
- **Worker (pytest):** `detalhar_etapa` monta pedido, aceita `ler_material` nas continuações, respeita prazos.
- **E2E:** enviar um zip pequeno (fixture com 6 arquivos e 3 marcos), aprovar o roteiro e ver a faixa.
- **Prova com o pacote real:** rodar o CAIS V2 na oficina até a aprovação do roteiro e conferir cobertura (todo
  arquivo numa etapa ou em "fora") e que M0 é a primeira etapa.

## 6. Ordem sugerida de entrega

1. Pacote (1.1–1.3) e `ler_material` (2) — já resolve a perda de informação sozinho.
2. Cobertura e avisos (4).
3. Roteiro: schema, validação, crítico e aprovação (3.1–3.3, 3.6) — depois do desenho aprovado (3.7).
4. Detalhar etapa, `dividir`, aprovação automática e paradas (3.4–3.5).

## Riscos

- **Aprovação automática abre muito trabalho sem o dono:** mitigado pelo crítico, pela política das filhas
  (dados/autorização/infra continuam parando) e pelos gates do próprio pacote como `criteriosDeSaida`.
- **`dividir` em laço:** limite de 2 por etapa de origem.
- **Mudança de unicidade do `PlanoMestre`:** índice parcial e testes de regressão das consultas atuais.
- **Zip malicioso:** função pura com limites e testes, sem extrair para disco.
