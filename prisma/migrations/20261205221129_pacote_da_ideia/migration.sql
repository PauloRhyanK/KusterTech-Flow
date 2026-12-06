-- AlterTable
ALTER TABLE "FonteDeConhecimento" ADD COLUMN     "caminho" TEXT,
ADD COLUMN     "pacoteId" TEXT;

-- AlterTable
ALTER TABLE "MensagemDaIdeia" ADD COLUMN     "pacoteId" TEXT;

-- CreateTable
CREATE TABLE "PacoteDaIdeia" (
    "id" TEXT NOT NULL,
    "ideiaId" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "criadoPorId" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "naoEntraram" JSONB NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'ativo',

    CONSTRAINT "PacoteDaIdeia_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PacoteDaIdeia_ideiaId_idx" ON "PacoteDaIdeia"("ideiaId");

-- CreateIndex
CREATE UNIQUE INDEX "FonteDeConhecimento_pacoteId_caminho_key" ON "FonteDeConhecimento"("pacoteId", "caminho");

-- CreateIndex
CREATE INDEX "MensagemDaIdeia_pacoteId_idx" ON "MensagemDaIdeia"("pacoteId");

-- AddForeignKey
ALTER TABLE "FonteDeConhecimento" ADD CONSTRAINT "FonteDeConhecimento_pacoteId_fkey" FOREIGN KEY ("pacoteId") REFERENCES "PacoteDaIdeia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MensagemDaIdeia" ADD CONSTRAINT "MensagemDaIdeia_pacoteId_fkey" FOREIGN KEY ("pacoteId") REFERENCES "PacoteDaIdeia"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PacoteDaIdeia" ADD CONSTRAINT "PacoteDaIdeia_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

