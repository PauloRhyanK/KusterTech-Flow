-- AlterTable
ALTER TABLE "PedidoDePublicacao" ADD COLUMN     "novaTentativaEm" TIMESTAMP(3),
ADD COLUMN     "tentativa" INTEGER NOT NULL DEFAULT 0;
