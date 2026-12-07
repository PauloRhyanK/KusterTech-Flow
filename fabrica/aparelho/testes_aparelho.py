import json
import pathlib
import plistlib
import tempfile
import unittest

import aparelho


class RequisitosTest(unittest.TestCase):
    def setUp(self):
        self.pasta = pathlib.Path(tempfile.mkdtemp())

    def test_diz_em_portugues_o_que_falta(self):
        falta = aparelho.conferir_requisitos(self.pasta, versao=(3, 12, 0), docker_ok=False)
        self.assertEqual(falta[:2], ["Python 3.13.4 ou mais novo", "o Docker ligado"])
        self.assertIn(f"o token do aparelho em {self.pasta / 'token'}", falta)
        self.assertIn(f"o token do GitHub em {self.pasta / 'github-token'}", falta)

    def test_token_aberto_para_outros_e_recusado_e_com_0600_passa(self):
        for nome in ("token", "github-token"):
            (self.pasta / nome).write_text("x")
            (self.pasta / nome).chmod(0o644)
        falta = aparelho.conferir_requisitos(self.pasta, versao=(3, 13, 4), docker_ok=True)
        self.assertEqual(len(falta), 2)
        self.assertTrue(all("chmod 600" in f for f in falta))
        for nome in ("token", "github-token"):
            (self.pasta / nome).chmod(0o600)
        self.assertEqual(aparelho.conferir_requisitos(self.pasta, versao=(3, 13, 4), docker_ok=True), [])


class ContasTest(unittest.TestCase):
    def test_so_entra_conta_com_login_e_de_executor_que_a_imagem_traz(self):
        contas = pathlib.Path(tempfile.mkdtemp())
        for conta, arquivo in (
            ("fabrica", ".claude/.credentials.json"),
            ("fabrica-codex", ".codex/auth.json"),
            ("fabrica-agy", ".gemini/antigravity-cli/antigravity-oauth-token"),
            ("Nome Ruim", ".claude/.credentials.json"),
        ):
            (contas / conta / arquivo).parent.mkdir(parents=True)
            (contas / conta / arquivo).write_text("{}")
        (contas / "fabrica-reserva").mkdir()  # sem login
        r = aparelho.contas_do_aparelho(contas, {"claude": "/opt/claude/claude-9", "codex": "/opt/codex/c/bin/codex", "agy": ""})
        self.assertEqual(list(r), ["fabrica", "fabrica-codex"])
        self.assertEqual(r["fabrica"], {"executor": "claude", "binario": "/opt/claude/claude-9", "modelos": ["opus", "sonnet", "haiku"]})

    def test_pasta_das_contas_que_nao_existe_da_nenhuma(self):
        self.assertEqual(aparelho.contas_do_aparelho(pathlib.Path("/nao/existe"), {"claude": "x"}), {})


class ArquivosTest(unittest.TestCase):
    PASTA = pathlib.Path("/casa/dono/.fabrica")
    CONTAS = {"fabrica": {"executor": "claude", "binario": "/opt/claude/claude-9", "modelos": ["opus"]}}

    def test_env_do_worker_do_mac(self):
        env = dict(
            linha.split("=", 1) for linha in aparelho.env_do_worker(2, "https://flow.exemplo", self.PASTA, self.CONTAS, True).splitlines()
        )
        self.assertEqual(env["FABRICA_ISOLAMENTO"], "'caixa'")
        self.assertEqual(env["FABRICA_VAGA"], "'2'")
        self.assertEqual(env["FABRICA_RAIZ"], "'/casa/dono/.fabrica/w2'")
        self.assertEqual(env["FABRICA_VERIFICACOES_POR_MAQUINA"], "'2'")
        self.assertEqual(env["FABRICA_QA_TEMPORARIO"], "'0'")
        self.assertEqual(json.loads(env["FABRICA_CONTAS"].strip("'")), self.CONTAS)
        # os tokens ficam nos arquivos: o env só aponta para eles
        self.assertEqual(env["FABRICA_WORKER_TOKEN_ARQUIVO"], "'/casa/dono/.fabrica/token'")
        self.assertEqual(env["FABRICA_GITHUB_TOKEN_ARQUIVO"], "'/casa/dono/.fabrica/github-token'")

    def test_fora_do_mac_uma_verificacao_por_vez(self):
        env = aparelho.env_do_worker(1, "http://flow", self.PASTA, self.CONTAS, False)
        self.assertIn("FABRICA_VERIFICACOES_POR_MAQUINA='1'\n", env)

    def test_valor_com_aspas_e_recusado(self):
        with self.assertRaises(aparelho.Falta):
            aparelho.env_do_worker(1, "http://flow'; rm -rf ~", self.PASTA, self.CONTAS, True)

    def test_plist_roda_o_worker_com_o_mac_acordado_e_volta_sozinho(self):
        p = plistlib.loads(aparelho.plist(2, self.PASTA, "/usr/bin/python3", "/usr/local/bin:/usr/bin:/bin"))
        self.assertEqual(p["Label"], "tech.kuster.fabrica.worker-2")
        comando = p["ProgramArguments"][2]
        self.assertIn('. "/casa/dono/.fabrica/worker-2.env"', comando)
        self.assertIn("/usr/bin/caffeinate -is -w $$ &", comando)
        self.assertTrue(comando.endswith('worker/worker.py"'))
        self.assertIn('exec "/usr/bin/python3" -I -B', comando)
        self.assertTrue(p["KeepAlive"] and p["RunAtLoad"])
        self.assertEqual(p["EnvironmentVariables"]["HOME"], "/casa/dono")

    def test_unit_do_linux_le_o_env_de_cada_worker(self):
        u = aparelho.unit(self.PASTA, "/usr/bin/python3")
        self.assertIn("EnvironmentFile=/casa/dono/.fabrica/worker-%i.env", u)
        self.assertIn("ExecStart=/usr/bin/python3 -I -B ", u)


class NoturnoTest(unittest.TestCase):
    CFG = {"nome": "mac", "flow": "https://flow", "noite": 10, "dia": 2, "inicio": 23, "fim": 7}

    def test_janela_que_vira_o_dia(self):
        for hora, quantos in ((22, 2), (23, 10), (0, 10), (6, 10), (7, 2), (12, 2)):
            self.assertEqual(aparelho.workers_do_turno(hora, self.CFG), quantos, hora)

    def test_janela_dentro_do_mesmo_dia(self):
        cfg = {**self.CFG, "inicio": 1, "fim": 5}
        for hora, quantos in ((0, 2), (1, 10), (4, 10), (5, 2), (23, 2)):
            self.assertEqual(aparelho.workers_do_turno(hora, cfg), quantos, hora)

    def test_so_param_os_conteineres_que_nao_sao_da_fabrica(self):
        linhas = [
            "supabase_db_x\tpublic.ecr.aws/supabase/postgres:17",
            "serene_keller\tfabrica-agente",
            "outro\tfabrica-agente:latest",
            "fabrica-verif-abc\tnode:22-bookworm",
            "fabrica-verif-abc-postgres\tpostgres:16-alpine",
            "pg-447\tpostgres:16-alpine",
            "",
        ]
        self.assertEqual(aparelho.conteineres_de_fora(linhas), ["supabase_db_x", "pg-447"])

    def test_plist_chama_o_turno_nas_duas_viradas_e_ao_ligar(self):
        pasta = pathlib.Path("/Users/x/.fabrica")
        p = plistlib.loads(aparelho.plist_do_noturno(self.CFG, "/usr/bin/python3", "/bin", pasta))
        self.assertEqual(p["Label"], "tech.kuster.fabrica.noturno")
        self.assertEqual(p["ProgramArguments"][-1], "turno")
        self.assertEqual(p["StartCalendarInterval"], [{"Hour": 23, "Minute": 0}, {"Hour": 7, "Minute": 0}])
        self.assertTrue(p["RunAtLoad"])
        self.assertEqual(p["EnvironmentVariables"]["HOME"], "/Users/x")

    def test_teto_de_workers_e_o_das_vagas_do_worker(self):
        import config
        self.assertEqual(aparelho.MAX_WORKERS, config.MAX_VAGAS)
        with self.assertRaises(aparelho.Falta):
            aparelho._conferir_pedido("mac", aparelho.MAX_WORKERS + 1)
        aparelho._conferir_pedido("mac", aparelho.MAX_WORKERS)


if __name__ == "__main__":
    unittest.main()
