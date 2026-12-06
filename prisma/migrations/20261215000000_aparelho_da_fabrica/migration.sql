-- Fábrica em vários aparelhos: o aparelho (oficina, Mac, VPS) agrupa workers; com token próprio (`fa_`), os
-- workers dele se registram pela vaga. Só aditiva.
CREATE TABLE "AparelhoDaFabrica" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "portatil" BOOLEAN NOT NULL DEFAULT false,
    "tokenHash" TEXT,
    "criadoPorId" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revogadoEm" TIMESTAMP(3),

    CONSTRAINT "AparelhoDaFabrica_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AparelhoDaFabrica_nome_key" ON "AparelhoDaFabrica"("nome");
CREATE UNIQUE INDEX "AparelhoDaFabrica_tokenHash_key" ON "AparelhoDaFabrica"("tokenHash");

ALTER TABLE "AparelhoDaFabrica" ADD CONSTRAINT "AparelhoDaFabrica_criadoPorId_fkey" FOREIGN KEY ("criadoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "WorkerDaFabrica" ADD COLUMN "aparelhoId" TEXT;
CREATE INDEX "WorkerDaFabrica_aparelhoId_idx" ON "WorkerDaFabrica"("aparelhoId");
ALTER TABLE "WorkerDaFabrica" ADD CONSTRAINT "WorkerDaFabrica_aparelhoId_fkey" FOREIGN KEY ("aparelhoId") REFERENCES "AparelhoDaFabrica"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Os workers de hoje (`oficina-N`, com token próprio) passam a aparecer dentro do aparelho `oficina` (fixo, sem
-- token). Banco sem esses workers não ganha nada.
INSERT INTO "AparelhoDaFabrica" ("id", "nome", "criadoPorId")
SELECT gen_random_uuid()::text, 'oficina', w."criadoPorId"
FROM "WorkerDaFabrica" w
WHERE w."nome" LIKE 'oficina-%'
ORDER BY w."criadoEm" ASC
LIMIT 1;

UPDATE "WorkerDaFabrica" w
SET "aparelhoId" = a."id"
FROM "AparelhoDaFabrica" a
WHERE a."nome" = 'oficina' AND w."nome" LIKE 'oficina-%';
