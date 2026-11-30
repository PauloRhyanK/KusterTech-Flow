import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import config as cfg  # noqa: E402
import qa  # noqa: E402


class FlowFalso:
    def __init__(self):
        self.capturas = []

    def enviar_captura(self, turno, captura, tela, png):
        self.capturas.append((turno, captura, tela, len(png)))


class QaTest(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        (self.dir / "node_modules" / "playwright").mkdir(parents=True)
        (self.dir / "node_modules" / "playwright" / "package.json").write_text('{"version": "1.64.1"}')
        self.cred = self.dir / "cred"
        self.cred.write_text("qa@local.test\nsenha-forte\n")
        self.config = cfg.Config(
            flow_url="http://flow", token_do_worker="fw_x", token_do_github="x", raiz=self.dir,
            qa_sites={"dono/flow": "http://127.0.0.1:13000"}, qa_credenciais=str(self.cred), qa_dir=str(self.dir),
        )
        self.tarefa = {
            "execucaoId": "t1", "repo": "dono/flow",
            "qa": {"rotas": [{"rota": "/fabrica", "conferir": "abre"}]},
        }

    def rodar_com(self, resultado, erros=None):
        def rodar(comando, input, **_):
            self.comando, self.entrada = comando, json.loads(input)
            for i, tela in enumerate(["desktop", "celular"]):
                (self.dir / "saida" / f"{tela}-0.png").write_bytes(b"\x89PNG..")
            dados = resultado or {
                "login": True,
                "rotas": [
                    {"rota": "/fabrica", "tela": t, "status": 200, "erros": erros or [], "arquivo": f"/qa/saida/{t}-0.png"}
                    for t in ("desktop", "celular")
                ],
            }
            return subprocess.CompletedProcess(comando, 0, json.dumps(dados).encode(), b"")

        return rodar

    def test_disponivel_so_com_tudo_configurado_e_a_versao_certa(self):
        self.assertTrue(qa.disponivel(self.config))
        (self.dir / "node_modules" / "playwright" / "package.json").write_text('{"version": "1.50.0"}')
        self.assertFalse(qa.disponivel(self.config))
        self.config.qa_sites = None
        self.assertFalse(qa.disponivel(self.config))

    def test_ambiente_temporario_so_precisa_do_playwright(self):
        self.assertEqual(qa.capacidade(self.config), "teste=dono/flow,teste-temporario")
        self.config.qa_sites = None
        self.config.qa_credenciais = None
        self.assertEqual(qa.capacidade(self.config), "teste-temporario")
        (self.dir / "node_modules" / "playwright" / "package.json").write_text('{"version": "1.50.0"}')
        self.assertIsNone(qa.capacidade(self.config))

    def test_worker_extra_sem_ambiente_temporario(self):
        # só o worker principal sobe ambiente temporário: a pasta de saída e a limpeza são da máquina toda
        self.config.qa_temporario = False
        self.assertEqual(qa.capacidade(self.config), "teste=dono/flow")
        self.config.qa_sites = None
        self.assertIsNone(qa.capacidade(self.config))

    def test_navegar_sem_usuario_e_com_login_do_projeto(self):
        login = {"rota": "/login", "campoEmail": "Email", "campoSenha": "Password", "botao": "Sign in"}
        qa.navegar(
            self.tarefa, self.config, FlowFalso(), base="http://localhost:3000", rede="container:app",
            email=None, senha=None, login=login, nome="fabrica-qa-x-navegador", rotulos=["--label", "fabrica.verif=1"],
            rodar=self.rodar_com(None),
        )
        self.assertEqual(self.entrada["login"], login)
        self.assertIsNone(self.entrada["email"])
        c = self.comando
        self.assertEqual(c[c.index("--network") + 1], "container:app")
        self.assertEqual(c[c.index("--name") + 1], "fabrica-qa-x-navegador")
        self.assertIn("fabrica.verif=1", c)

    def test_sem_root_e_so_a_saida_gravavel(self):
        qa.testar(self.tarefa, self.config, FlowFalso(), rodar=self.rodar_com(None))
        c = " ".join(self.comando)
        self.assertIn("--user", c)
        self.assertNotIn("--ipc", c)
        self.assertNotIn("--memory", c)  # o site no ar fica como era
        self.assertIn("node_modules:/qa/node_modules:ro", c)
        self.assertIn("qa_navegador.mjs:ro", c)

    def test_tela_que_o_leitor_nao_abre_e_configuracao_nao_falha_do_produto(self):
        dados = {
            "login": True,
            "rotas": [
                {"rota": "/configuracoes", "tela": "desktop", "status": 200, "erros": [],
                 "configuracao": ["o usuário só de leitura não pode abrir"], "arquivo": "/qa/saida/desktop-0.png"}
            ],
        }
        r = qa.testar(self.tarefa, self.config, FlowFalso(), rodar=self.rodar_com(dados))
        self.assertEqual(r["tipo"], "erro_de_configuracao")
        self.assertIn("/configuracoes", r["motivo"])

    def test_erro_do_navegador_vira_falha_tecnica_legivel(self):
        dados = {"login": True, "rotas": [], "erro": "chromium não abriu"}
        r = qa.testar(self.tarefa, self.config, FlowFalso(), rodar=self.rodar_com(dados))
        self.assertEqual(r["tipo"], "falha_tecnica")
        self.assertIn("chromium não abriu", r["motivo"])

    def test_passou_envia_capturas_e_a_senha_vai_pela_entrada(self):
        f = FlowFalso()
        r = qa.testar(self.tarefa, self.config, f, rodar=self.rodar_com(None))
        self.assertEqual(r["saida"]["resultado"], "passou")
        self.assertEqual(len(r["saida"]["capturas"]), 2)
        self.assertEqual([c[2] for c in f.capturas], ["desktop", "celular"])
        self.assertEqual(self.entrada["senha"], "senha-forte")
        self.assertNotIn("senha-forte", " ".join(self.comando))
        self.assertIn("mcr.microsoft.com/playwright:v1.64.1-noble", self.comando)

    def test_erro_na_tela_reprova_com_o_motivo(self):
        r = qa.testar(self.tarefa, self.config, FlowFalso(), rodar=self.rodar_com(None, ["HTTP 500"]))
        self.assertEqual(r["saida"]["resultado"], "falhou")
        self.assertIn("HTTP 500", r["saida"]["resumo"])

    def test_login_recusado_e_site_desconhecido_sao_erro_de_configuracao(self):
        r = qa.testar(self.tarefa, self.config, FlowFalso(), rodar=self.rodar_com({"login": False, "rotas": []}))
        self.assertEqual(r["tipo"], "erro_de_configuracao")
        r = qa.testar({**self.tarefa, "repo": "outro/repo"}, self.config, FlowFalso())
        self.assertEqual(r["tipo"], "erro_de_configuracao")


if __name__ == "__main__":
    unittest.main()
