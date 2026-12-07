-- De onde veio o pacote da ideia: um zip (o reenvio de mesmo nome substitui) ou arquivos soltos (somam).
ALTER TABLE "PacoteDaIdeia" ADD COLUMN "origem" TEXT NOT NULL DEFAULT 'zip';
-- os pacotes que já existem com o título genérico dos arquivos soltos vieram de arquivos soltos
UPDATE "PacoteDaIdeia" SET "origem" = 'arquivos' WHERE "titulo" ~ '^[0-9]+ arquivos?$';
