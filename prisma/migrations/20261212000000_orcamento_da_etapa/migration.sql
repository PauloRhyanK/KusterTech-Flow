-- Orçamento por etapa (F3 da esteira). Só aditiva.

-- AlterTable
ALTER TABLE "EtapaOperacional" ADD COLUMN "replanejadaPorOrcamento" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "motivo" TEXT;
-- as etapas que já existem contam o orçamento a partir do deploy
ALTER TABLE "EtapaOperacional" ADD COLUMN "orcamentoDesde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
