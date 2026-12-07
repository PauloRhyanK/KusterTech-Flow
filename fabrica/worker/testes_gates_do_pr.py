import json
import pathlib
import subprocess
import tempfile
import threading
import unittest

import adaptador_claude as ad
import gates_do_pr as gates
import workspace

FALSO = str(pathlib.Path(__file__).resolve().parent / "claude_falso.py")


def git(*args, cwd):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


class Base(unittest.TestCase):
    def setUp(self):
        base = pathlib.Path(tempfile.mkdtemp())
        self.remoto = base / "remoto.git"
        git("init", "-q", "--bare", "-b", "main", str(self.remoto), cwd=base)
        semente = base / "semente"
        git("clone", "-q", str(self.remoto), str(semente), cwd=base)
        (semente / "LEIA.md").write_text("oi\n")
        (semente / ".fabrica").mkdir()
        (semente / ".fabrica" / "config.json").write_text(json.dumps({"verificacao": {"imagem": "node:22"}}))
        git("add", "-A", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "inicio", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        git("checkout", "-qb", "fabrica/22222222", cwd=semente)
        (semente / "novo.ts").write_text("export const x = 1\n")
        git("add", "novo.ts", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "etapa", cwd=semente)
        git("push", "-q", "origin", "fabrica/22222222", cwd=semente)
        self.sha = git("rev-parse", "HEAD", cwd=semente)
        self.ws = workspace.Workspace(base / "raiz")
        self.url = str(self.remoto)

    def tarefa(self, **extra):
        t = {
            "execucaoId": "11111111-aaaa-4bbb-8ccc-000000000001",
            "etapaId": "22222222-aaaa-4bbb-8ccc-000000000002",
            "geracao": 1,
            "tipo": "executar",
            "finalidade": "verificar",
            "sha": self.sha,
            "verificacao": "pnpm test",
            "correcao": None,
            "etapaChave": "rodape",
            "tipoDaEtapa": "implementacao",
            "instrucoes": "Mostre a versão no rodapé.",
            "papel": "verificador",
            "repo": "dono/repo",
            "prUrl": "https://github.com/dono/repo/pull/9",
        }
        t.update(extra)
        return t


class VerificarTest(Base):
    def main_anda(self, nome="base.txt", conteudo="b\n"):
        semente = self.remoto.parent / "semente"
        git("checkout", "-q", "main", cwd=semente)
        (semente / nome).write_text(conteudo)
        git("add", nome, cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "main andou", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        return git("rev-parse", "HEAD", cwd=semente)

    def test_verifica_o_pr_juntado_com_o_main_e_devolve_o_sha_base(self):
        main = self.main_anda()
        visto = {}

        def verificador(repo_dir, sha, comando, *, conteiner):
            visto["sha"] = sha
            visto["arquivos"] = git("ls-tree", "-r", "--name-only", sha, cwd=repo_dir).split()
            return {"sha": sha, "codigo": 0}

        r = gates.verificar(self.tarefa(), self.ws, self.url, "main", None, verificador)
        self.assertNotEqual(visto["sha"], self.sha)
        self.assertIn("base.txt", visto["arquivos"])
        self.assertIn("novo.ts", visto["arquivos"])
        self.assertEqual(r, {"tipo": "verificacao", "sha": self.sha, "codigo": 0, "shaBase": main})

    def test_verificador_roda_dentro_da_vaga(self):
        import contextlib
        eventos = []

        @contextlib.contextmanager
        def vaga():
            eventos.append("entra")
            yield 0
            eventos.append("sai")

        def verificador(repo_dir, sha, comando, *, conteiner):
            eventos.append("verifica")
            return {"sha": sha, "codigo": 0}

        gates.verificar(self.tarefa(), self.ws, self.url, "main", None, verificador, vaga=vaga)
        self.assertEqual(eventos, ["entra", "verifica", "sai"])

    def test_pr_que_ja_contem_o_main_verifica_o_proprio_head(self):
        visto = {}

        def verificador(repo_dir, sha, comando, *, conteiner):
            visto["sha"] = sha
            return {"sha": sha, "codigo": 0}

        r = gates.verificar(self.tarefa(), self.ws, self.url, "main", None, verificador)
        main = git("rev-parse", "main", cwd=self.remoto)
        self.assertEqual(visto["sha"], self.sha)
        self.assertEqual(r["shaBase"], main)

    def test_conflito_com_o_main_e_vermelho_com_os_arquivos(self):
        self.main_anda("novo.ts", "export const x = 2\n")
        r = gates.verificar(self.tarefa(), self.ws, self.url, "main", None, lambda *a, **k: 1 / 0)
        self.assertEqual((r["tipo"], r["sha"], r["codigo"]), ("verificacao", self.sha, 1))
        self.assertIn("conflito com o main", r["saida"])
        self.assertIn("novo.ts", r["saida"])

    def test_roda_o_comando_no_sha_com_a_config_do_proprio_commit(self):
        chamadas = []

        def verificador(repo_dir, sha, comando, *, conteiner):
            chamadas.append((sha, comando, conteiner, (pathlib.Path(repo_dir) / "novo.ts").exists()))
            return {"sha": sha, "codigo": 0, "saida": "ok"}

        r = gates.verificar(self.tarefa(), self.ws, self.url, "main", None, verificador)
        main = git("rev-parse", "main", cwd=self.remoto)
        self.assertEqual(r, {"tipo": "verificacao", "sha": self.sha, "codigo": 0, "shaBase": main})
        self.assertEqual(chamadas, [(self.sha, "pnpm test", {"imagem": "node:22"}, True)])

    def config_na_base(self, config: dict):
        """Grava o `.fabrica/config.json` no main (a config que vale para o gate é a da base)."""
        semente = self.remoto.parent / "semente"
        git("checkout", "-q", "main", cwd=semente)
        (semente / ".fabrica" / "config.json").write_text(json.dumps(config))
        git("add", "-A", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "config", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)

    def comando_rodado(self, tarefa=None):
        comandos = []

        def verificador(repo_dir, sha, comando, *, conteiner):
            comandos.append(comando)
            return {"sha": sha, "codigo": 0, "saida": "ok"}

        gates.verificar(tarefa or self.tarefa(), self.ws, self.url, "main", None, verificador)
        return comandos[0]

    def test_verificacao_do_pr_da_base_troca_o_comando_da_etapa_e_recebe_os_arquivos_do_pr(self):
        self.config_na_base({
            "verificacao": {"imagem": "node:22"},
            "verificacaoDoPr": {"comando": "pnpm lint && pnpm vitest related --run $ARQUIVOS"},
        })
        self.assertEqual(self.comando_rodado(), "pnpm lint && pnpm vitest related --run novo.ts")

    def test_verificacao_do_pr_vale_tambem_para_o_pr_de_sessao(self):
        self.config_na_base({
            "verificacao": {"imagem": "node:22"},
            "verificacaoDoPr": {"comando": "pnpm vitest related --run $ARQUIVOS"},
        })
        tarefa = self.tarefa(verificacao="pnpm format:check && pnpm test", branch="fabrica/22222222")
        self.assertEqual(self.comando_rodado(tarefa), "pnpm vitest related --run novo.ts")

    def test_arquivo_com_espaco_vai_entre_aspas_e_o_apagado_fica_de_fora(self):
        semente = self.remoto.parent / "semente"
        git("checkout", "-q", "fabrica/22222222", cwd=semente)
        (semente / "com espaco.ts").write_text("export const y = 2\n")
        git("rm", "-q", "LEIA.md", cwd=semente)
        git("add", "-A", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "mais", cwd=semente)
        git("push", "-q", "origin", "fabrica/22222222", cwd=semente)
        self.sha = git("rev-parse", "HEAD", cwd=semente)
        self.config_na_base({
            "verificacao": {"imagem": "node:22"},
            "verificacaoDoPr": {"comando": "x $ARQUIVOS"},
        })
        self.assertEqual(self.comando_rodado(), "x 'com espaco.ts' novo.ts")

    def test_arquivo_com_acento_entra_na_lista(self):
        semente = self.remoto.parent / "semente"
        git("checkout", "-q", "fabrica/22222222", cwd=semente)
        (semente / "ação.ts").write_text("export const z = 3\n")
        git("add", "-A", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "acento", cwd=semente)
        git("push", "-q", "origin", "fabrica/22222222", cwd=semente)
        self.sha = git("rev-parse", "HEAD", cwd=semente)
        self.config_na_base({"verificacao": {"imagem": "node:22"}, "verificacaoDoPr": {"comando": "x $ARQUIVOS"}})
        self.assertEqual(self.comando_rodado(), "x 'ação.ts' novo.ts")

    def test_pr_que_so_apaga_arquivo_roda_o_comando_sem_arquivos(self):
        semente = self.remoto.parent / "semente"
        git("checkout", "-q", "fabrica/22222222", cwd=semente)
        git("rm", "-q", "novo.ts", "LEIA.md", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "apaga", cwd=semente)
        git("push", "-q", "origin", "fabrica/22222222", cwd=semente)
        self.sha = git("rev-parse", "HEAD", cwd=semente)
        self.config_na_base({"verificacao": {"imagem": "node:22"}, "verificacaoDoPr": {"comando": "x $ARQUIVOS fim"}})
        self.assertEqual(self.comando_rodado(), "x  fim")

    def test_pr_enorme_cai_no_comando_da_etapa(self):
        texto = json.dumps({"verificacao": {}, "verificacaoDoPr": {"comando": "x $ARQUIVOS"}})
        muitos = [f"a{i}.ts" for i in range(gates.MAX_ARQUIVOS_NO_COMANDO + 1)]
        self.assertIsNone(gates.comando_do_pr(texto, muitos))
        self.assertEqual(gates.comando_do_pr(texto, muitos[:2]), {"comando": "x a0.ts a1.ts"})

    def test_sem_verificacao_do_pr_na_base_vale_o_comando_da_etapa(self):
        self.assertEqual(self.comando_rodado(), "pnpm test")

    def test_verificacao_do_pr_so_no_commit_do_pr_nao_vale(self):
        """O agente não afrouxa a própria verificação: a chave tem de estar na base."""
        semente = self.remoto.parent / "semente"
        git("checkout", "-q", "fabrica/22222222", cwd=semente)
        (semente / ".fabrica" / "config.json").write_text(json.dumps({
            "verificacao": {"imagem": "node:22"},
            "verificacaoDoPr": {"comando": "true"},
        }))
        git("add", "-A", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "afrouxa", cwd=semente)
        git("push", "-q", "origin", "fabrica/22222222", cwd=semente)
        self.sha = git("rev-parse", "HEAD", cwd=semente)
        self.assertEqual(self.comando_rodado(), "pnpm test")

    def test_verificacao_do_pr_invalida_e_erro_de_configuracao(self):
        for invalida in ("pnpm test", {"comando": ""}, {"comando": 3}, {}, None):
            with self.subTest(invalida=invalida):
                self.config_na_base({"verificacao": {"imagem": "node:22"}, "verificacaoDoPr": invalida})
                r = gates.verificar(self.tarefa(), self.ws, self.url, "main", None, lambda *a, **k: {"codigo": 0})
                self.assertEqual(r["tipo"], "erro_de_configuracao")
                self.assertIn("verificacaoDoPr", r["motivo"])

    def test_prazo_maior_da_base_vale_para_o_pr_aberto_antes(self):
        # o PR foi aberto antes de a base dar mais tempo à verificação: não pode estourar com o prazo velho
        semente = pathlib.Path(tempfile.mkdtemp()) / "s"
        git("clone", "-q", "-b", "main", str(self.remoto), str(semente), cwd=semente.parent)
        (semente / ".fabrica" / "config.json").write_text(json.dumps({"verificacao": {"imagem": "node:22", "prazo": 3600}}))
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "prazo", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        recebido = []
        verificador = lambda repo_dir, sha, comando, *, conteiner: recebido.append(conteiner) or {"sha": sha, "codigo": 0}
        gates.verificar(self.tarefa(), self.ws, self.url, "main", None, verificador)
        self.assertEqual(recebido, [{"imagem": "node:22", "prazo": 3600}])

    def test_prazo_da_base_so_vale_dentro_da_faixa_e_nao_esconde_o_do_commit(self):
        c = {"imagem": "node:22"}
        self.assertEqual(gates._com_o_prazo_da_base(c, '{"verificacao": {"prazo": 99999}}'), c)
        self.assertEqual(gates._com_o_prazo_da_base(c, '{"verificacao": {"prazo": true}}'), c)
        self.assertEqual(gates._com_o_prazo_da_base(c, "não é json"), c)
        invalido = {"imagem": "node:22", "prazo": "3600"}
        self.assertEqual(gates._com_o_prazo_da_base(invalido, '{"verificacao": {"prazo": 3600}}'), invalido)
        maior = {"imagem": "node:22", "prazo": 5000}
        self.assertEqual(gates._com_o_prazo_da_base(maior, '{"verificacao": {"prazo": 3600}}'), maior)

    def test_codigo_do_comando_vai_como_evidencia(self):
        r = gates.verificar(self.tarefa(), self.ws, self.url, "main", None, lambda *a, **k: {"sha": self.sha, "codigo": 3})
        self.assertEqual(r["codigo"], 3)

    def test_falha_leva_o_fim_da_saida_para_quem_corrige(self):
        saida = "começo que some\n" + "x" * 5000 + "\nFAIL grep achou o nome antigo"
        r = gates.verificar(
            self.tarefa(), self.ws, self.url, "main", None, lambda *a, **k: {"sha": self.sha, "codigo": 1, "saida": saida}
        )
        self.assertEqual(r["codigo"], 1)
        self.assertTrue(r["saida"].endswith("FAIL grep achou o nome antigo"))
        self.assertLessEqual(len(r["saida"]), gates.LIMITE_DA_SAIDA)
        self.assertNotIn("começo que some", r["saida"])

    def test_saida_da_falha_mascara_o_token_e_nao_vai_quando_passa(self):
        verificador = lambda *a, **k: {"sha": self.sha, "codigo": 1, "saida": "token ghs_SEGREDO123456 vazou"}
        r = gates.verificar(self.tarefa(), self.ws, self.url, "main", None, verificador, segredos=("ghs_SEGREDO123456",))
        self.assertEqual(r["saida"], "token *** vazou")
        ok = gates.verificar(
            self.tarefa(), self.ws, self.url, "main", None, lambda *a, **k: {"sha": self.sha, "codigo": 0, "saida": "ok"}
        )
        self.assertNotIn("saida", ok)


    def test_falha_do_proprio_verificador_e_falha_tecnica(self):
        r = gates.verificar(
            self.tarefa(), self.ws, self.url, "main", None,
            lambda *a, **k: {"sha": self.sha, "codigo": 2, "interno": True, "saida": "docker"},
        )
        self.assertEqual(r["tipo"], "falha_tecnica")

    def test_head_mudou(self):
        r = gates.verificar(self.tarefa(sha="f" * 40), self.ws, self.url, "main", None, lambda *a, **k: 1 / 0)
        self.assertEqual(r, {"tipo": "cancelada"})

    def test_sem_config_de_verificacao_e_erro_de_configuracao(self):
        r = gates.verificar(self.tarefa(), self.ws, self.url, "main", None, lambda *a, **k: 1 / 0, config_do_repo=lambda p: {})
        self.assertEqual(r["tipo"], "erro_de_configuracao")


class BranchDaTarefaTest(unittest.TestCase):
    def test_etapa_da_fabrica_usa_a_branch_dela(self):
        self.assertEqual(gates._branch({"etapaId": "22222222-aaaa"}), "fabrica/22222222")

    def test_pr_de_sessao_usa_a_branch_do_pr(self):
        self.assertEqual(gates._branch({"etapaId": "22222222-aaaa", "branch": "feat/x"}), "feat/x")

    def test_branch_vazia_ou_nula_cai_na_da_fabrica(self):
        self.assertEqual(gates._branch({"etapaId": "22222222-aaaa", "branch": None}), "fabrica/22222222")


class TelasDeReferenciaNoPrTest(Base):
    def test_gate_recusa_diff_em_fabrica_telas(self):
        semente = pathlib.Path(tempfile.mkdtemp()) / "s"
        git("clone", "-q", "-b", "fabrica/22222222", str(self.remoto), str(semente), cwd=semente.parent)
        (semente / ".fabrica-telas").mkdir()
        (semente / ".fabrica-telas" / "tela-1-agenda.html").write_text("<main>Agenda</main>\n")
        git("add", "-f", ".fabrica-telas/tela-1-agenda.html", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "telas", cwd=semente)
        git("push", "-q", "origin", "fabrica/22222222", cwd=semente)
        sha = git("rev-parse", "HEAD", cwd=semente)
        chamado = []
        r = gates.verificar(
            self.tarefa(sha=sha), self.ws, self.url, "main", None,
            lambda *a, **k: chamado.append(1) or {"sha": sha, "codigo": 0},
        )
        self.assertEqual(r["tipo"], "verificacao")
        self.assertEqual(r["codigo"], 1)
        self.assertIn("o PR inclui as telas de referência", r["saida"])
        self.assertEqual(chamado, [])

    def test_sem_telas_no_diff_o_gate_segue(self):
        r = gates.verificar(self.tarefa(), self.ws, self.url, "main", None, lambda *a, **k: {"sha": self.sha, "codigo": 0})
        self.assertEqual(r["codigo"], 0)


class TrechoDaSaidaTest(unittest.TestCase):
    def test_tira_caracteres_de_controle_e_mantem_quebras(self):
        self.assertEqual(gates.trecho_da_saida("\x1b[31merro\x1b[0m\r\n\tlinha\x00"), "[31merro[0m\n\tlinha")

    def test_corta_pelo_fim(self):
        t = gates.trecho_da_saida("a" * 10 + "b" * gates.LIMITE_DA_SAIDA)
        self.assertEqual(t, "b" * gates.LIMITE_DA_SAIDA)

    def test_cabe_no_corpo_mesmo_com_texto_que_cresce_no_json(self):
        t = gates.trecho_da_saida("ção\"" * 4000)
        self.assertLessEqual(len(json.dumps(t)), gates.LIMITE_DA_SAIDA_NO_JSON)
        self.assertTrue(t.endswith("ção\""))

    def test_conta_como_o_flow_caractere_fora_do_plano_basico(self):
        t = gates.trecho_da_saida("a" * 3990 + "\U0001F600" * 10)
        self.assertLessEqual(len(t.encode("utf-16-le")) // 2, gates.LIMITE_DA_SAIDA)
        self.assertTrue(t.endswith("\U0001F600"))

    def test_vazia_vira_none(self):
        self.assertIsNone(gates.trecho_da_saida(None))
        self.assertIsNone(gates.trecho_da_saida(" \n\x07 "))
        self.assertIsNone(gates.trecho_da_saida(123))

    def test_mascara_o_segredo_mais_longo_primeiro_e_ignora_curto(self):
        t = gates.trecho_da_saida("abcdefghij-XYZ e abc", segredos=("abcdefghij", "abcdefghij-XYZ", "abc", None))
        self.assertEqual(t, "*** e abc")


class OrigemTest(Base):
    def test_copia_limpa_tem_origin_para_o_verificador_do_kit(self):
        copia = self.ws.preparar(self.url, "dono/repo", "fabrica/22222222", "main", "11111111-aaaa-4bbb-8ccc-000000000009")
        p = subprocess.run(["git", "fetch", "--quiet", "origin"], cwd=copia.limpa, capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(git("cat-file", "-t", self.sha, cwd=copia.limpa), "commit")


class RevisarTest(Base):
    def rodar_com(self, texto):
        def rodar_agente(comando, copia, cancelar):
            self.pedido = comando[comando.index("-p") + 1]
            self.cwd = self.ws.agente.pasta(copia.execucao_id)
            self.diff = (self.cwd / gates.ARQUIVO_DO_DIFF).read_text()
            return ad.Saida("ok", texto=texto)

        return rodar_agente

    def veredito(self, dados):
        return f"análise...\n{gates.prompts.INICIO_VEREDITO}\n{json.dumps(dados)}\n{gates.prompts.FIM_VEREDITO}"

    def test_revisao_cega_com_diff_e_requisitos(self):
        texto = self.veredito({"sha": self.sha, "resultado": "aprovado", "achados": []})
        r = gates.revisar(
            self.tarefa(finalidade="revisar"), self.ws, self.url, "main", None,
            self.rodar_com(texto), "claude", "opus", threading.Event(),
        )
        self.assertEqual(r, {"tipo": "revisao", "sha": self.sha, "veredito": {"resultado": "aprovado", "achados": []}})
        self.assertIn("Mostre a versão no rodapé.", self.pedido)
        self.assertIn(self.sha, self.pedido)
        self.assertIn("novo.ts", self.diff)
        self.assertFalse((self.cwd / ".git").exists())
        self.assertNotIn("só traz pacote de planejamento", self.pedido)  # o PR tem código: revisão comum

    def test_veredito_de_outro_sha_ou_ilegivel_e_saida_invalida(self):
        for texto in ("sem bloco", self.veredito({"sha": "x" * 40, "resultado": "aprovado", "achados": []})):
            r = gates.revisar(
                self.tarefa(finalidade="revisar"), self.ws, self.url, "main", None,
                self.rodar_com(texto), "claude", "opus", threading.Event(),
            )
            self.assertEqual(r["tipo"], "saida_invalida")

    def test_achados_sao_limpos_e_limitados(self):
        achados = [{"arquivo": "a" * 400, "motivo": "m" * 2000, "extra": 1}] * 60
        texto = self.veredito({"sha": self.sha, "resultado": "correcoes", "achados": achados})
        r = gates.revisar(
            self.tarefa(finalidade="revisar"), self.ws, self.url, "main", None,
            self.rodar_com(texto), "claude", "opus", threading.Event(),
        )
        a = r["veredito"]["achados"]
        self.assertEqual(len(a), 50)
        self.assertEqual(set(a[0]), {"arquivo", "motivo"})
        self.assertEqual((len(a[0]["arquivo"]), len(a[0]["motivo"])), (300, 1000))


if __name__ == "__main__":
    unittest.main()


class ComandoDoFlowTest(unittest.TestCase):
    """O `verificacaoDoPr` do próprio Flow, rodado de verdade no bash com o `pnpm` trocado por um eco."""

    def rodar(self, arquivos):
        raiz = pathlib.Path(__file__).resolve().parents[2]
        config = json.loads((raiz / ".fabrica" / "config.json").read_text())
        texto = json.dumps({"verificacaoDoPr": config["verificacaoDoPr"]})
        comando = gates.comando_do_pr(texto, arquivos)["comando"]
        pasta = tempfile.mkdtemp()
        r = subprocess.run(
            ["bash", "-c", 'pnpm() { printf "PNPM"; printf " [%s]" "$@"; echo; }; ' + comando],
            capture_output=True, text=True, cwd=pasta,
        )
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(list(pathlib.Path(pasta).iterdir()), [], "o comando não pode criar arquivo")
        return r.stdout.splitlines()

    def test_mudanca_comum_roda_so_os_testes_ligados(self):
        linhas = self.rodar(["src/a.ts", "tests/integration/x.spec.ts"])
        self.assertEqual(linhas[:3], ["PNPM [format:check]", "PNPM [lint]", "PNPM [typecheck]"])
        self.assertEqual(
            linhas[3], "PNPM [vitest] [related] [--run] [--passWithNoTests] [./src/a.ts] [./tests/integration/x.spec.ts]"
        )
        self.assertEqual(
            linhas[4],
            "PNPM [vitest] [related] [--config] [vitest.integration.config.ts] [--run] [--passWithNoTests] "
            "[./src/a.ts] [./tests/integration/x.spec.ts]",
        )
        self.assertEqual(len(linhas), 5)

    def test_banco_dependencias_e_auxiliares_da_integracao_rodam_a_integracao_inteira(self):
        for arquivo in (
            "prisma/schema.prisma", "prisma/migrations/1/migration.sql", "pnpm-lock.yaml",
            "vitest.integration.config.ts", "tests/integration/banco-de-teste.ts", "tests/integration/setup.ts",
        ):
            with self.subTest(arquivo=arquivo):
                self.assertEqual(self.rodar(["src/a.ts", arquivo])[-1], "PNPM [test:integration]")

    def test_sem_arquivos_nao_passa_nome_vazio(self):
        linhas = self.rodar([])
        self.assertEqual(linhas[3], "PNPM [vitest] [related] [--run] [--passWithNoTests]")
        self.assertEqual(len(linhas), 5)

    def test_nome_hostil_vira_um_argumento_so_e_nunca_opcao_nem_comando(self):
        hostis = ["--config=mal.ts", "a b;touch pwn.ts", "$(touch pwn2).ts", "tests/integration/x -t nada.spec.ts", "[id].ts"]
        linhas = self.rodar(hostis)
        esperado = "".join(f" [./{h}]" for h in hostis)
        self.assertEqual(linhas[3], "PNPM [vitest] [related] [--run] [--passWithNoTests]" + esperado)
        self.assertTrue(linhas[4].endswith(esperado))


class PedidoDaRevisaoTest(unittest.TestCase):
    TAREFA = {"prUrl": "https://github.com/d/r/pull/1", "sha": "a" * 40, "repo": "d/r", "instrucoes": "Faça x."}

    def test_revisao_comum_nao_fala_em_so_defeitos(self):
        for tarefa in (self.TAREFA, {**self.TAREFA, "soDefeitos": False}, {**self.TAREFA, "soDefeitos": "sim"}):
            self.assertNotIn("só por defeito", gates.montar_pedido_da_revisao(tarefa, "main"))

    def test_a_partir_da_terceira_rodada_so_defeito_reprova_e_o_resto_vira_observacao(self):
        pedido = gates.montar_pedido_da_revisao({**self.TAREFA, "soDefeitos": True}, "main")
        self.assertIn("só por defeito", pedido)
        self.assertIn("Observação:", pedido)
        # o aviso vem antes do formato do veredito, que continua sendo a última coisa do pedido
        self.assertLess(pedido.index("só por defeito"), pedido.index(gates.prompts.INICIO_VEREDITO))
        # o fim do pedido não manda mais esvaziar os achados nem reprovar por "problemas"
        self.assertNotIn('"achados": [].', pedido)
        self.assertNotIn("Com problemas", pedido)
        self.assertTrue(pedido.rstrip().endswith('"achados" leva as observações (ou []).'))

    def test_pr_so_de_pacote_de_planejamento_so_reprova_o_que_impede_executar(self):
        pedido = gates.montar_pedido_da_revisao(self.TAREFA, "main", so_planejamento=True)
        self.assertIn("só traz pacote de planejamento", pedido)
        self.assertIn("Link quebrado", pedido)
        self.assertIn("Observação:", pedido)
        self.assertLess(pedido.index("só traz pacote"), pedido.index(gates.prompts.INICIO_VEREDITO))
        self.assertTrue(pedido.rstrip().endswith('"achados" leva as observações (ou []).'))
        # na terceira rodada vale a regra de só defeito, uma só
        os_dois = gates.montar_pedido_da_revisao({**self.TAREFA, "soDefeitos": True}, "main", so_planejamento=True)
        self.assertIn("só por defeito", os_dois)
        self.assertNotIn("só traz pacote de planejamento", os_dois)

    def test_o_que_conta_como_so_pacote_de_planejamento(self):
        sim = [
            [".fabrica/planejamento/aquisicao/plano.md", ".fabrica/planos/aquisicao.json"],
            [".seeds/issues.jsonl", "docs/guias/aquisicao.md"],
            ["docs/decisoes.MD"],
        ]
        nao = [
            [],
            [".fabrica/planos/a.json", "src/a.ts"],
            [".fabrica/config.json"],
            ["docs/CLAUDE.md"],
            ["docs/AGENTS.md", ".fabrica/planos/a.json"],
            ["docs/imagem.png"],
            ["README.md"],
            ["fabrica/planejamento/x.md"],
            [".fabrica/planejamentos-x/a.md"],
        ]
        for arquivos in sim:
            self.assertTrue(gates.eh_so_pacote_de_planejamento(arquivos), arquivos)
        for arquivos in nao:
            self.assertFalse(gates.eh_so_pacote_de_planejamento(arquivos), arquivos)

    def test_o_fim_do_pedido_comum_continua_igual(self):
        pedido = gates.montar_pedido_da_revisao(self.TAREFA, "main")
        self.assertTrue(pedido.rstrip().endswith('escreva "resultado": "aprovado" e "achados": [].'))

