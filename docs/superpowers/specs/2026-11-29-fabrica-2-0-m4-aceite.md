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
| AC01 | Dono abre uma demanda "planejar comigo" no Flow; responde as perguntas na tela; recebe o plano criticado; aprova a versão | |
| AC02 | Depois de aprovar, pede um ajuste que muda o objetivo: a admissão para, a tela mostra o que mudou, a nova aprovação retoma | |
| AC03 | Demanda "vai sozinho" pequena (sem tela, risco baixo): planejada, criticada e aprovada pela política, sem pergunta; vai ao ar | |
| AC05 | O plano do AC01 cita um item do catálogo em "reaproveitamento" com a versão; aparece no plano | |
| AC16 | Item de outro cliente no catálogo (criado só no banco): não aparece no pacote do planejador nem nos logs | |
| Desenho | Demanda com tela: o desenho chega na página de desenho; um ajuste volta ao agente; a aprovação libera o código | |

## Retorno

Voltar o worker ao commit anterior (sem a capacidade `planejamento`): os turnos param e os planos voltam a ser
registrados pelo script do M3. O planejamento legado (skills no Mac) continua disponível.
