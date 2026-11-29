-- K1 (Knowledge): as situações do item passam às da especificação (estados.ts). Tipo, dimensão,
-- sensibilidade das fontes e relações também ganham conferência no banco.
ALTER TABLE "ItemDeConhecimento" DROP CONSTRAINT "ItemDeConhecimento_situacao_valida";
ALTER TABLE "ItemDeConhecimento" ADD CONSTRAINT "ItemDeConhecimento_situacao_valida" CHECK ("situacao" IN ('proposta', 'em_revisao', 'confirmado', 'contestado', 'substituido', 'arquivado', 'rejeitado', 'hipotese', 'desatualizado'));
ALTER TABLE "ItemDeConhecimento" ADD CONSTRAINT "ItemDeConhecimento_tipo_valido" CHECK ("tipo" IN ('regra', 'decisao', 'requisito', 'processo', 'problema', 'hipotese', 'ideia', 'conceito', 'solucao'));
ALTER TABLE "ItemDeConhecimento" ADD CONSTRAINT "ItemDeConhecimento_dimensao_valida" CHECK ("dimensao" IN ('negocio', 'produto', 'engenharia', 'compartilhada'));
ALTER TABLE "ItemDeConhecimento" ADD CONSTRAINT "ItemDeConhecimento_sensibilidade_valida" CHECK ("sensibilidade" IN ('interna', 'confidencial', 'restrita'));
ALTER TABLE "FonteDeConhecimento" ADD CONSTRAINT "FonteDeConhecimento_tipo_valido" CHECK ("tipo" IN ('texto', 'documento', 'pdf', 'audio', 'video'));
ALTER TABLE "FonteDeConhecimento" ADD CONSTRAINT "FonteDeConhecimento_estado_valido" CHECK ("estado" IN ('disponivel', 'aguardando_processamento', 'removida'));
ALTER TABLE "FonteDeConhecimento" ADD CONSTRAINT "FonteDeConhecimento_classificacao_valida" CHECK ("classificacao" IN ('interna', 'confidencial', 'restrita'));
ALTER TABLE "RelacaoDeConhecimento" ADD CONSTRAINT "RelacaoDeConhecimento_tipo_valido" CHECK ("tipo" IN ('afeta', 'depende_de', 'implementa', 'substitui', 'contradiz', 'evidencia', 'reutiliza'));
ALTER TABLE "RelacaoDeConhecimento" ADD CONSTRAINT "RelacaoDeConhecimento_estado_valido" CHECK ("estado" IN ('proposta', 'confirmada', 'rejeitada'));
ALTER TABLE "RelacaoDeConhecimento" ADD CONSTRAINT "RelacaoDeConhecimento_sem_laco" CHECK ("origemId" <> "destinoId");
