-- D8 da spec das travas claras: o turno `atender` (o atendente do Decidir no motor v2), um por mensagem do dono.
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_finalidade_valida";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_finalidade_valida" CHECK ("finalidade" IN ('planejar', 'criticar', 'testar', 'conversar', 'desenhar', 'especialista', 'consolidar', 'criticar_plano', 'atender'));
CREATE INDEX "TurnoDePlanejamento_finalidade_motivo_idx" ON "TurnoDePlanejamento"("finalidade", "motivo");
