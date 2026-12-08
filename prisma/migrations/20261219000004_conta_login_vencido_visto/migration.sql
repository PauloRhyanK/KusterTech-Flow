-- I1 (F0): última vez que algum worker disse que o login da conta venceu; null: nenhum aviso aberto.
ALTER TABLE "ContaDeExecucao" ADD COLUMN "loginVencidoVistoEm" TIMESTAMP(3);
