-- AlterTable
ALTER TABLE "VersaoDaTela" ADD COLUMN "pedidoId" TEXT;

-- CreateTable
CREATE TABLE "PedidoNaTela" (
    "id" TEXT NOT NULL,
    "telaId" TEXT NOT NULL,
    "versaoBaseId" TEXT NOT NULL,
    "elemento" JSONB NOT NULL,
    "texto" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'aberto',
    "turnoId" TEXT,
    "versaoGeradaId" TEXT,
    "criadoPorId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PedidoNaTela_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PedidoNaTela_turnoId_key" ON "PedidoNaTela"("turnoId");

-- CreateIndex
CREATE UNIQUE INDEX "PedidoNaTela_versaoGeradaId_key" ON "PedidoNaTela"("versaoGeradaId");

-- CreateIndex
CREATE INDEX "PedidoNaTela_estado_criadoEm_idx" ON "PedidoNaTela"("estado", "criadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "VersaoDaTela_pedidoId_key" ON "VersaoDaTela"("pedidoId");

-- AddForeignKey
ALTER TABLE "PedidoNaTela" ADD CONSTRAINT "PedidoNaTela_telaId_fkey" FOREIGN KEY ("telaId") REFERENCES "TelaDoCanvas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Um pedido aberto ou em curso por tela ("Já há um pedido nesta tela; espere o parceiro.").
CREATE UNIQUE INDEX "PedidoNaTela_um_pendente_por_tela" ON "PedidoNaTela"("telaId") WHERE "estado" IN ('aberto', 'em_curso');

-- O turno `desenhar` também é de uma ideia (nunca de uma demanda).
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_finalidade_valida";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_finalidade_valida" CHECK ("finalidade" IN ('planejar', 'criticar', 'testar', 'conversar', 'desenhar'));
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_dono_unico";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_dono_unico" CHECK (
  ("demandaId" IS NOT NULL AND "ideiaId" IS NULL AND "finalidade" NOT IN ('conversar', 'desenhar'))
  OR ("ideiaId" IS NOT NULL AND "demandaId" IS NULL AND "finalidade" IN ('conversar', 'desenhar'))
);
