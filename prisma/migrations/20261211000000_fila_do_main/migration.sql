-- Fila do main (F2a da esteira): um PR por vez em cada repositório. Só aditiva.

-- CreateTable
CREATE TABLE "ItemDaFila" (
    "id" TEXT NOT NULL,
    "repositorioId" TEXT NOT NULL,
    "prNumero" INTEGER NOT NULL,
    "prUrl" TEXT NOT NULL,
    "origem" TEXT NOT NULL DEFAULT 'etapa',
    "etapaId" TEXT,
    "estado" TEXT NOT NULL DEFAULT 'aguardando',
    "headSha" TEXT NOT NULL,
    "motivo" TEXT,
    "entrouEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ItemDaFila_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ItemDaFila_estado_valido" CHECK ("estado" IN ('aguardando', 'na_vez', 'mergeado', 'devolvido', 'cancelado')),
    CONSTRAINT "ItemDaFila_origem_valida" CHECK ("origem" IN ('etapa', 'sessao'))
);

-- CreateIndex
CREATE INDEX "ItemDaFila_repositorioId_estado_idx" ON "ItemDaFila"("repositorioId", "estado");

-- No máximo um item na vez por repositório e um aberto por etapa (escritos à mão)
CREATE UNIQUE INDEX "ItemDaFila_um_na_vez" ON "ItemDaFila"("repositorioId") WHERE "estado" = 'na_vez';
CREATE UNIQUE INDEX "ItemDaFila_um_aberto_por_etapa" ON "ItemDaFila"("etapaId") WHERE "estado" IN ('aguardando', 'na_vez');

-- AddForeignKey
ALTER TABLE "ItemDaFila" ADD CONSTRAINT "ItemDaFila_repositorioId_fkey" FOREIGN KEY ("repositorioId") REFERENCES "RepositorioGitHub"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ItemDaFila" ADD CONSTRAINT "ItemDaFila_etapaId_fkey" FOREIGN KEY ("etapaId") REFERENCES "EtapaOperacional"("id") ON DELETE CASCADE ON UPDATE CASCADE;
