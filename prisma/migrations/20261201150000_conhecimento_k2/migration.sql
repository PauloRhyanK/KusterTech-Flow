-- AlterTable
ALTER TABLE "RevisaoDaFonte" ADD COLUMN     "originalApagadoEm" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "TarefaDeConhecimento" (
    "id" TEXT NOT NULL,
    "revisaoId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'aberta',
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "pegaEm" TIMESTAMP(3),
    "concluidaEm" TIMESTAMP(3),
    "motivo" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TarefaDeConhecimento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TarefaDeConhecimento_estado_tipo_criadaEm_idx" ON "TarefaDeConhecimento"("estado", "tipo", "criadaEm");

-- CreateIndex
CREATE UNIQUE INDEX "TarefaDeConhecimento_revisaoId_tipo_key" ON "TarefaDeConhecimento"("revisaoId", "tipo");

-- AddForeignKey
ALTER TABLE "TarefaDeConhecimento" ADD CONSTRAINT "TarefaDeConhecimento_revisaoId_fkey" FOREIGN KEY ("revisaoId") REFERENCES "RevisaoDaFonte"("id") ON DELETE CASCADE ON UPDATE CASCADE;

