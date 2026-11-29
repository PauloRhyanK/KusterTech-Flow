-- Fábrica 2.0 (M5b): papel só de leitura para o QA no navegador e turno de teste.
ALTER TYPE "Papel" ADD VALUE IF NOT EXISTS 'LEITOR';
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_finalidade_valida";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_finalidade_valida" CHECK ("finalidade" IN ('planejar', 'criticar', 'testar'));
