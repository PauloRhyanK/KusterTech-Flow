-- Lote da noite: o pedido cujo commit passou no teste completo da rodada da noite é o teto do lote.
ALTER TABLE "PedidoDePublicacao" ADD COLUMN "testadoNaRodada" BOOLEAN NOT NULL DEFAULT false;
