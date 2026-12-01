-- Comparação visual da tela aprovada com a implementada (E20). Só aditiva.

-- AlterEnum
ALTER TYPE "TipoDeArquivoDaDemanda" ADD VALUE 'COMPARACAO';

-- AlterTable
ALTER TABLE "TurnoDePlanejamento" ADD COLUMN "comparacoes" JSONB;

-- CreateTable
CREATE TABLE "ComparacaoVisual" (
    "id" TEXT NOT NULL,
    "demandaId" TEXT NOT NULL,
    "turnoId" TEXT NOT NULL,
    "telaId" TEXT NOT NULL,
    "versaoId" TEXT,
    "rota" TEXT NOT NULL,
    "dispositivo" TEXT NOT NULL DEFAULT 'desktop',
    "estado" TEXT NOT NULL,
    "percentual" DOUBLE PRECISION,
    "regioes" JSONB NOT NULL DEFAULT '[]',
    "alturaAprovada" INTEGER,
    "alturaImplementada" INTEGER,
    "alturaComparada" INTEGER,
    "motivo" TEXT,
    "aprovadaId" TEXT,
    "implementadaId" TEXT,
    "diferencaId" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComparacaoVisual_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ComparacaoVisual_dispositivo_valido" CHECK ("dispositivo" IN ('desktop')),
    CONSTRAINT "ComparacaoVisual_estado_valido" CHECK ("estado" IN ('pronta', 'falhou')),
    CONSTRAINT "ComparacaoVisual_percentual_valido" CHECK ("percentual" IS NULL OR ("percentual" >= 0 AND "percentual" <= 100)),
    CONSTRAINT "ComparacaoVisual_pronta_com_percentual" CHECK ("estado" <> 'pronta' OR "percentual" IS NOT NULL),
    CONSTRAINT "ComparacaoVisual_falhou_com_motivo" CHECK ("estado" <> 'falhou' OR "motivo" IS NOT NULL)
);

-- CreateIndex
CREATE UNIQUE INDEX "ComparacaoVisual_turnoId_telaId_key" ON "ComparacaoVisual"("turnoId", "telaId");

-- CreateIndex
CREATE INDEX "ComparacaoVisual_demandaId_telaId_criadaEm_idx" ON "ComparacaoVisual"("demandaId", "telaId", "criadaEm");

-- AddForeignKey
ALTER TABLE "ComparacaoVisual" ADD CONSTRAINT "ComparacaoVisual_demandaId_fkey" FOREIGN KEY ("demandaId") REFERENCES "Demanda"("id") ON DELETE CASCADE ON UPDATE CASCADE;
