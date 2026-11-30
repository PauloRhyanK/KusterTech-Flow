-- Fonte de ideia do Estúdio sai junto com a ideia: sem ideia, ela viraria "da empresa" (revisão #356).
ALTER TABLE "FonteDeConhecimento" DROP CONSTRAINT "FonteDeConhecimento_ideiaId_fkey";

ALTER TABLE "FonteDeConhecimento" ADD CONSTRAINT "FonteDeConhecimento_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;
