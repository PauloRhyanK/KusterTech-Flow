-- Orçamento por etapa (F3 da esteira). Só aditiva.

-- AlterTable
ALTER TABLE "EtapaOperacional" ADD COLUMN "replanejadaPorOrcamento" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RevisaoDoPlano" ADD COLUMN "motivo" TEXT;
