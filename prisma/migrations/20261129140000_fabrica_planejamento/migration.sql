-- Fábrica 2.0 (M4b): conversa de planejamento e turnos do planejador e do crítico.
-- CreateTable
CREATE TABLE "MensagemDoPlanejamento" (
    "seq" BIGSERIAL NOT NULL,
    "id" TEXT NOT NULL,
    "demandaId" TEXT NOT NULL,
    "autor" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "pergunta" JSONB,
    "opcao" TEXT,
    "turnoId" TEXT,
    "usuarioId" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MensagemDoPlanejamento_pkey" PRIMARY KEY ("seq")
);

-- CreateTable
CREATE TABLE "TurnoDePlanejamento" (
    "id" TEXT NOT NULL,
    "demandaId" TEXT NOT NULL,
    "finalidade" TEXT NOT NULL,
    "revisaoId" TEXT,
    "motivo" TEXT,
    "podePerguntar" BOOLEAN NOT NULL DEFAULT false,
    "ateSeq" BIGINT,
    "workerId" TEXT,
    "modelo" TEXT,
    "reservaExpiraEm" TIMESTAMP(3),
    "resultado" JSONB,
    "falhou" BOOLEAN NOT NULL DEFAULT false,
    "tentarDepoisDe" TIMESTAMP(3),
    "iniciadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "encerradoEm" TIMESTAMP(3),

    CONSTRAINT "TurnoDePlanejamento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MensagemDoPlanejamento_id_key" ON "MensagemDoPlanejamento"("id");

-- CreateIndex
CREATE UNIQUE INDEX "MensagemDoPlanejamento_turnoId_key" ON "MensagemDoPlanejamento"("turnoId");

-- CreateIndex
CREATE INDEX "MensagemDoPlanejamento_demandaId_seq_idx" ON "MensagemDoPlanejamento"("demandaId", "seq");

-- CreateIndex
CREATE INDEX "TurnoDePlanejamento_encerradoEm_reservaExpiraEm_idx" ON "TurnoDePlanejamento"("encerradoEm", "reservaExpiraEm");

-- CreateIndex
CREATE INDEX "TurnoDePlanejamento_demandaId_iniciadoEm_idx" ON "TurnoDePlanejamento"("demandaId", "iniciadoEm");

-- AddForeignKey
ALTER TABLE "MensagemDoPlanejamento" ADD CONSTRAINT "MensagemDoPlanejamento_demandaId_fkey" FOREIGN KEY ("demandaId") REFERENCES "Demanda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_demandaId_fkey" FOREIGN KEY ("demandaId") REFERENCES "Demanda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "WorkerDaFabrica"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "MensagemDoPlanejamento" ADD CONSTRAINT "MensagemDoPlanejamento_autor_valido" CHECK ("autor" IN ('dono', 'fabrica'));
ALTER TABLE "MensagemDoPlanejamento" ADD CONSTRAINT "MensagemDoPlanejamento_tipo_valido" CHECK ("tipo" IN ('resposta', 'pergunta', 'plano', 'aviso'));
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_finalidade_valida" CHECK ("finalidade" IN ('planejar', 'criticar'));
