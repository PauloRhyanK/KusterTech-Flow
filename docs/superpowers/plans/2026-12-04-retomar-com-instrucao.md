# Retomar com instrução e modelo mais forte — plano da fase 3

> Execução nativa (Claude), com revisão independente no fim.

**Objetivo:** no cartão da trava de código, o dono pode tentar de novo com uma instrução (que vai ao agente na próxima tentativa) ou com o modelo mais forte do mesmo executor.

**Spec:** [`docs/superpowers/specs/2026-12-03-decidir-travas-claras-design.md`](../specs/2026-12-03-decidir-travas-claras-design.md) (D5 completo, D6, D7).

## Decisões deste plano

- **Instrução (D6).** Reusa o cartão de fecho `retomar` com `resposta` (já existe). `destravarEtapasRetomadas` lê `dados.resposta` da última `retomada`; com texto, grava em cada etapa que destrava `pedidoDeCorrecao = "Instrução do dono ao retomar: <texto>\n\nPor que a etapa travou: <motivo>"` (até 2000). `levaPedido` passa a valer quando o pedido começa por esse prefixo. Sem texto, nada muda.
- **Modelo mais forte (D7).** `EtapaOperacional.modeloForcado String?` no formato `executor:modelo`; na escolha da execução vale antes do `modeloEscolhido` da demanda (mesma regra D2/D3: só implementação, leitura e desenho; sem conta com o modelo, espera). A escada é a tabela `MODELOS`: o "mais forte" do mesmo executor. `modeloMaisForte(atual)` devolve o próximo ou `null` se já é o mais forte.
- **Ação nova no Decidir.** Cartão de fecho `retomar_mais_forte` (com `resposta` opcional): grava `modeloForcado` nas etapas bloqueadas da demanda (service com `exigirPermissao`, confere conta ligada com o modelo) e retoma. Resposta rápida `retomar_com_instrucao` abre o formulário do cartão `retomar` com o foco na instrução.
- **O cartão (D5).** O `detalhe` ganha `modelo` (o da última execução `executar`). Trava de código numa etapa: "Tentar com o modelo mais forte (Opus)" recomendada quando há um mais forte; senão "Tentar de novo com uma instrução" recomendada. Sempre "Encerrar a demanda". O teste no navegador fica como está.
- `respostasDoItem` da trava com cartão devolve as ações do cartão (o rótulo registrado na conversa passa a ser o do botão).

## Tarefas

1. `contas.ts`: `modeloMaisForte(atual: string | null, tipoDaEtapa)`; testes por executor, já forte, formato inválido, padrão `claude:sonnet` sem modelo.
2. Contrato: `detalhe.modelo` opcional (≤ 80). `trava.ts` da Fábrica preenche pela última `executar`. `sincronizacao` seleciona `executor` e `modelo`.
3. D6: `destravarEtapasRetomadas` com a instrução; `levaPedido` com o prefixo. Testes unitários e integração (retomada com texto → `pedidoDeCorrecao` e a tarefa leva a correção).
4. D7: migration `modeloForcado`; rota da execução usa `modeloForcado ?? modeloEscolhido`; `forcarModeloMaisForte(sujeito, demandaId)`. Integração: a tarefa sai com o modelo forçado; sem conta, erro claro.
5. Decidir: `cartaoDaTrava` com as ações novas; `Acao` `retomar_mais_forte` (cartão, efeito, validação, rótulos, formulário); `retomar_com_instrucao` como resposta rápida que pede a instrução; `respostasDoItem` com as ações do cartão. Testes de unidade e de componente.
6. Navegador (desktop e celular), revisão independente, PR.
