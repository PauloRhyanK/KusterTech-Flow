-- O `.fabrica/config.json` do repositório tem `qa` (teste no navegador em ambiente temporário).
ALTER TABLE "RepositorioGitHub" ADD COLUMN "qaNaConfig" BOOLEAN NOT NULL DEFAULT false;
