-- K1: o pacote do planejador guarda os itens de conhecimento que levou; a versão do plano grava exatamente esses.
ALTER TABLE "TurnoDePlanejamento" ADD COLUMN "conhecimento" JSONB;
