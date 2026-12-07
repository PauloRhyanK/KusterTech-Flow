-- AlterTable
ALTER TABLE "Roteiro" ADD COLUMN     "ultimoAvisoEm" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "RevisaoDoRoteiro" ADD COLUMN     "modeloCritico" TEXT,
ADD COLUMN     "modeloPlanejador" TEXT,
ADD COLUMN     "motivo" TEXT NOT NULL DEFAULT 'inicio',
ADD COLUMN     "problemas" JSONB,
ADD COLUMN     "rodada" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "turnoId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "RevisaoDoRoteiro_turnoId_key" ON "RevisaoDoRoteiro"("turnoId");
