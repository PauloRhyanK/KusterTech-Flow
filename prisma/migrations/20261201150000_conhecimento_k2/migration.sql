-- AlterTable
ALTER TABLE "RevisaoDaFonte" ADD COLUMN     "originalApagadoEm" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "TarefaDeConhecimento" (
    "id" TEXT NOT NULL,
    "revisaoId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'aberta',
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "teto" INTEGER NOT NULL DEFAULT 3,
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


-- Fontes enviadas antes do K2: a revisão atual entra na fila (gravação → transcrever; texto → extrair) e a
-- gravação ganha o prazo de retenção de 90 dias a partir do envio.
-- (no mínimo 30 dias a partir de agora, para dar tempo de transcrever)
UPDATE "FonteDeConhecimento" SET "retencaoAte" = GREATEST("criadaEm" + INTERVAL '90 days', now() + INTERVAL '30 days')
WHERE "tipo" IN ('audio', 'video') AND "estado" <> 'removida' AND "retencaoAte" IS NULL;

INSERT INTO "TarefaDeConhecimento" ("id", "revisaoId", "tipo")
SELECT gen_random_uuid()::text, r."id",
       CASE WHEN f."tipo" IN ('audio', 'video') THEN 'transcrever' ELSE 'extrair' END
FROM "RevisaoDaFonte" r
JOIN "FonteDeConhecimento" f ON f."id" = r."fonteId"
WHERE f."estado" <> 'removida'
  AND r."numero" = (SELECT max(r2."numero") FROM "RevisaoDaFonte" r2 WHERE r2."fonteId" = r."fonteId")
  AND (
    (f."tipo" IN ('audio', 'video') AND r."caminho" IS NOT NULL)
    OR (f."tipo" IN ('texto', 'documento') AND EXISTS (SELECT 1 FROM "Fragmento" g WHERE g."revisaoId" = r."id"))
  );
