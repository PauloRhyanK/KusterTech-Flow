-- Fábrica 2.0 (M4a): a revisão do plano tem estado, etapas propostas (no hash), validação, crítica e aprovação herdada/pela política.
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "estado" TEXT NOT NULL DEFAULT 'aprovada';
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "etapasPropostas" JSONB;
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "problemas" JSONB;
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "critica" JSONB;
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "aprovacaoHerdadaDe" TEXT;
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "aprovadaPelaPolitica" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "modeloPlanejador" TEXT;
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "modeloCritico" TEXT;
ALTER TABLE "RevisaoDoPlano" ADD CONSTRAINT "RevisaoDoPlano_estado_valido" CHECK ("estado" IN ('rascunho', 'invalida', 'validada', 'criticada', 'aprovada', 'substituida', 'recusada'));
