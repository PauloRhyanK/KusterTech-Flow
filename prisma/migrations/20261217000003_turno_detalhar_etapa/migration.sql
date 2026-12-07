-- Pacotes grandes (spec 3.4): o turno `detalhar_etapa` detalha cada etapa do roteiro aprovado; é um turno da ideia.
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_finalidade_valida";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_finalidade_valida" CHECK ("finalidade" IN ('planejar', 'criticar', 'testar', 'conversar', 'desenhar', 'especialista', 'consolidar', 'criticar_plano', 'atender', 'analisar_pedido', 'detalhar_etapa'));
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_dono_unico";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_dono_unico" CHECK (
  ("demandaId" IS NOT NULL AND "ideiaId" IS NULL AND "finalidade" NOT IN ('conversar', 'desenhar', 'especialista', 'consolidar', 'criticar_plano', 'detalhar_etapa'))
  OR ("ideiaId" IS NOT NULL AND "demandaId" IS NULL AND "finalidade" IN ('conversar', 'desenhar', 'especialista', 'consolidar', 'criticar_plano', 'detalhar_etapa'))
);
