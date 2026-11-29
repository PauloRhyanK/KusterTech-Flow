# Fábrica 2.0 — M4: roteiro de aceite

Exercícios no Flow de produção (projeto KusterTech Flow, motor v2), com o dono. Cada um vira uma linha de
resultado abaixo quando for feito.

## Antes

1. Atualizar o worker da oficina para o `main` atual (`~/fabrica-2/kit`: `git pull`; `systemctl --user restart
   fabrica-worker`). A partir daí ele declara `planejamento` e o toolkit.
2. Conferir na Operação: a máquina `oficina-1` sem "Falta no toolkit".
3. Importar o catálogo público: `fabrica-operacao conhecimento-importar fabrica/conhecimento/kustertech.json`.

## Exercícios

| Critério | Como | Resultado |
|---|---|---|
| AC01 | Dono abre uma demanda "planejar comigo" no Flow; responde as perguntas na tela; recebe o plano criticado; aprova a versão | **Passou** (29/11): demanda 894a9163, perguntas respondidas na tela, plano criticado e aprovado; desenho aprovado; 3 etapas de código mergeadas (PRs #295, #306 e a da pilha) |
| AC02 | Depois de aprovar, pede um ajuste que muda o objetivo: a admissão para, a tela mostra o que mudou, a nova aprovação retoma | **Parcial** (29/11): demanda 582d4204 — o pedido depois da aprovação é aceito (PR #300) e o planejador refaz; a etapa 2 já tinha começado antes do pedido, então a parada da admissão não foi observada nesta demanda (coberta pelo teste de integração do M4a). O crítico pediu ajustes em várias versões do guia; a demanda espera o dono |
| AC03 | Demanda "vai sozinho" pequena (sem tela, risco baixo): planejada, criticada e aprovada pela política, sem pergunta; vai ao ar | **Passou** (29/11): demanda 345280a8 aprovada pela política e no ar sem intervenção (a 11dfca4c foi ao dono pela verificação encadeada — corrigido no PR #298) |
| AC05 | O plano do AC01 cita um item do catálogo em "reaproveitamento" com a versão; aparece no plano | **Passou** (29/11) |
| AC16 | Item de outro cliente no catálogo (criado só no banco): não aparece no pacote do planejador nem nos logs | **Passou** (29/11): item-isca do cliente CAIS com as mesmas palavras da demanda 11dfca4c; ausente das revisões, do worker e dos logs; o plano citou item do Flow (busca funcionando) |
| Desenho | Demanda com tela: o desenho chega na página de desenho; um ajuste volta ao agente; a aprovação libera o código | **Passou** (29/11, AC01) |

## Retorno

Voltar o worker ao commit anterior (sem a capacidade `planejamento`): os turnos param e os planos voltam a ser
registrados pelo script do M3. O planejamento legado (skills no Mac) continua disponível.

## Achados do aceite em produção (29/11), todos corrigidos

| Achado | PR |
|---|---|
| Verificação dos planos sem pnpm nem banco no contêiner (código 127) | #296 |
| Política só aceitava um comando `pnpm`; planejador não sabia o formato | #298, #302 |
| Correção sem mudança repetia a correção em vez de conferir o PR de novo | #298 |
| Tela escondia "Pedir ajuste" depois de aprovar | #300 |
| "Tentar de novo" não destravava a etapa bloqueada | #301 |
| Replanejamento renomeava a etapa em andamento (PR órfão) | #305 |
| Plano em formato errado não dizia o campo ao planejador | #307 |
| Teste no navegador nunca rodava em demanda real (`entregueEm` já gravado) | #309 |
| Teste no navegador exigia a versão no ar igual ao commit (outras demandas depois) | #312 |

Ponto aberto para o dono: depois de um ajuste que muda o objetivo, a admissão de etapas novas para, mas o PR
já aberto de uma etapa que saiu do plano continua nos gates e pode ser mergeado antes da nova aprovação.

## Teste no navegador (M5b) em produção

29/11, 21:16: a demanda AC01 passou por "Testada" no site no ar, com 2 telas em computador e celular, sem erro,
e 4 capturas gravadas na demanda; a demanda foi entregue em seguida. O item-isca do AC16 foi apagado do catálogo.
