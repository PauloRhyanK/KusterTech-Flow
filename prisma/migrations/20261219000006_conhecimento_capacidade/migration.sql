ALTER TABLE "ItemDeConhecimento"
  DROP CONSTRAINT "ItemDeConhecimento_tipo_valido",
  ADD CONSTRAINT "ItemDeConhecimento_tipo_valido"
  CHECK ("tipo" IN ('regra', 'decisao', 'requisito', 'processo', 'problema', 'hipotese', 'ideia', 'conceito', 'solucao', 'capacidade'));
