-- DropIndex
DROP INDEX "PlanoMestre_ideiaId_key";

-- AlterTable
ALTER TABLE "PlanoMestre" ADD COLUMN     "aprovadoAutomaticamente" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "etapaId" TEXT;

-- CreateTable
CREATE TABLE "Roteiro" (
    "id" TEXT NOT NULL,
    "ideiaId" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'consolidando',
    "aprovadoPorId" TEXT,
    "aprovadoEm" TIMESTAMP(3),
    "rodadasSemODono" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Roteiro_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RevisaoDoRoteiro" (
    "id" TEXT NOT NULL,
    "roteiroId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "conteudo" JSONB NOT NULL,
    "critica" JSONB,
    "estado" TEXT NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RevisaoDoRoteiro_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EtapaDoRoteiro" (
    "id" TEXT NOT NULL,
    "roteiroId" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "objetivo" TEXT NOT NULL,
    "materiais" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "telas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dependeDe" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "criteriosDeSaida" JSONB NOT NULL,
    "aguarda" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "foraDoEscopo" JSONB NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'aguardando',
    "origemId" TEXT,
    "divisoes" INTEGER NOT NULL DEFAULT 0,
    "motivoDaParada" TEXT,

    CONSTRAINT "EtapaDoRoteiro_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Roteiro_ideiaId_key" ON "Roteiro"("ideiaId");

-- CreateIndex
CREATE UNIQUE INDEX "RevisaoDoRoteiro_roteiroId_numero_key" ON "RevisaoDoRoteiro"("roteiroId", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "EtapaDoRoteiro_roteiroId_chave_key" ON "EtapaDoRoteiro"("roteiroId", "chave");

-- CreateIndex
CREATE UNIQUE INDEX "PlanoMestre_etapaId_key" ON "PlanoMestre"("etapaId");

-- CreateIndex
CREATE INDEX "PlanoMestre_ideiaId_idx" ON "PlanoMestre"("ideiaId");

-- AddForeignKey
ALTER TABLE "PlanoMestre" ADD CONSTRAINT "PlanoMestre_etapaId_fkey" FOREIGN KEY ("etapaId") REFERENCES "EtapaDoRoteiro"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Roteiro" ADD CONSTRAINT "Roteiro_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RevisaoDoRoteiro" ADD CONSTRAINT "RevisaoDoRoteiro_roteiroId_fkey" FOREIGN KEY ("roteiroId") REFERENCES "Roteiro"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EtapaDoRoteiro" ADD CONSTRAINT "EtapaDoRoteiro_roteiroId_fkey" FOREIGN KEY ("roteiroId") REFERENCES "Roteiro"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Índice parcial (escrito à mão): preserva a regra de um plano mestre por ideia para ideias sem roteiro.
CREATE UNIQUE INDEX "PlanoMestre_ideiaId_sem_etapa" ON "PlanoMestre"("ideiaId") WHERE "etapaId" IS NULL;
