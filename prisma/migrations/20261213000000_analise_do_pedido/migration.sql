-- F4 da esteira: o turno `analisar_pedido` (a Fábrica analisa o pedido de um usuário antes do planejamento) e a
-- análise gravada na demanda (`{ classe, analise, recomendacao, textoAjustado?, respostaAoUsuario?, em }` ou
-- `{ falhou: true, em }`).
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_finalidade_valida";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_finalidade_valida" CHECK ("finalidade" IN ('planejar', 'criticar', 'testar', 'conversar', 'desenhar', 'especialista', 'consolidar', 'criticar_plano', 'atender', 'analisar_pedido'));
ALTER TABLE "Demanda" ADD COLUMN "analiseDoPedido" JSONB;
