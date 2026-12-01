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
    def __init__(self, recusa_papel=None):
        self.capturas = []
        self.recusa_papel = recusa_papel

    def enviar_captura(self, turno, captura, tela, png, papel="implementada", indice=None):
        if papel == self.recusa_papel:
            raise qa.ArquivoRecusado("POST captura: HTTP 413")
        self.capturas.append((turno, captura, tela, len(png), papel, indice))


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
        self.assertEqual({c[4] for c in f.capturas}, {"implementada"})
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



    def test_captura_da_rota_recusada_por_espaco_nao_derruba_o_teste(self):
        r = qa.testar(self.tarefa, self.config, FlowFalso(recusa_papel="implementada"), rodar=self.rodar_com(None))
        self.assertEqual(r["tipo"], "erro_de_configuracao")
        self.assertIn("espaço", r["motivo"])


TELA = "0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b"
VERSAO = "1c7a8b4f-2d3e-4f60-9bac-1d2e3f4a5b6c"


class ComparacaoVisualTest(unittest.TestCase):
    """E20: a rota com tela aprovada também é comparada com ela (só no computador)."""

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
        self.aprovada = {"indice": 0, "telaId": TELA, "versaoId": VERSAO, "html": "<main>ok</main>"}
        self.tarefa = {
            "execucaoId": "t1", "repo": "dono/flow",
            "qa": {
                "rotas": [{"rota": "/agenda", "conferir": "abre", "tela": TELA}, {"rota": "/ajuda", "conferir": "abre"}],
                "aprovadas": [self.aprovada],
            },
        }

    def rodar_com(self, comparacoes, tamanho_aprovada=100):
        def rodar(comando, input, **_):
            self.comando, self.entrada = comando, json.loads(input)
            saida = self.dir / "saida"
            for tela in ("desktop", "celular"):
                for i in (0, 1):
                    (saida / f"{tela}-{i}.png").write_bytes(b"\x89PNG..")
            (saida / "desktop-0-aprovada.png").write_bytes(b"\x89" * tamanho_aprovada)
            (saida / "desktop-0-diferenca.png").write_bytes(b"\x89PNG..")
            dados = {
                "login": True,
                "rotas": [
                    {"rota": r, "tela": t, "indice": i, "status": 200, "erros": [], "arquivo": f"/qa/saida/{t}-{i}.png"}
                    for t in ("desktop", "celular")
                    for i, r in enumerate(["/agenda", "/ajuda"])
                ],
                "comparacoes": comparacoes,
            }
            return subprocess.CompletedProcess(comando, 0, json.dumps(dados).encode(), b"")

        return rodar

    PRONTA = {
        "indice": 0, "telaId": TELA, "versaoId": VERSAO, "percentual": 3.2,
        "regioes": [{"x": 1, "y": 2, "largura": 3, "altura": 4}],
        "alturaAprovada": 900, "alturaImplementada": 1400, "alturaComparada": 900,
        "larguraComparada": 1280, "larguraImplementada": 1600,
        "arquivoAprovada": "/qa/saida/desktop-0-aprovada.png", "arquivoDiferenca": "/qa/saida/desktop-0-diferenca.png",
    }

    def test_comparacao_pronta_manda_as_tres_imagens_e_o_resultado(self):
        f = FlowFalso()
        r = qa.testar(self.tarefa, self.config, f, rodar=self.rodar_com([self.PRONTA]))
        self.assertEqual(r["saida"]["resultado"], "passou")
        papeis = [(c[2], c[4], c[5]) for c in f.capturas]
        self.assertIn(("desktop", "aprovada", 0), papeis)
        self.assertIn(("desktop", "diferenca", 0), papeis)
        # a primeira captura é a da rota 0 no computador (a implementada)
        implementada = f.capturas[0][1]
        self.assertEqual(f.capturas[0][2:5], ("desktop", 6, "implementada"))
        aprovada = next(c[1] for c in f.capturas if c[4] == "aprovada")
        diferenca = next(c[1] for c in f.capturas if c[4] == "diferenca")
        self.assertEqual(r["saida"]["comparacoes"], [{
            "indice": 0, "telaId": TELA, "versaoId": VERSAO, "estado": "pronta", "percentual": 3.2,
            "regioes": [{"x": 1, "y": 2, "largura": 3, "altura": 4}], "alturaAprovada": 900,
            "alturaImplementada": 1400, "alturaComparada": 900, "larguraComparada": 1280,
            "larguraImplementada": 1600, "implementadaId": implementada, "aprovadaId": aprovada,
            "diferencaId": diferenca,
        }])
        # as imagens da comparação não entram nas capturas do evento `teste`
        self.assertNotIn(aprovada, r["saida"]["capturas"])
        self.assertIn(implementada, r["saida"]["capturas"])

    def test_navegador_antigo_sem_larguras_nao_manda_as_chaves(self):
        antiga = {k: v for k, v in self.PRONTA.items() if not k.startswith("largura")}
        r = qa.testar(self.tarefa, self.config, FlowFalso(), rodar=self.rodar_com([antiga]))
        c = r["saida"]["comparacoes"][0]
        self.assertEqual(c["estado"], "pronta")
        self.assertNotIn("larguraComparada", c)
        self.assertNotIn("larguraImplementada", c)

    def test_erro_na_comparacao_nao_reprova_o_teste(self):
        erro = {"indice": 0, "telaId": TELA, "versaoId": VERSAO, "erro": "a tela aprovada não abriu"}
        r = qa.testar(self.tarefa, self.config, FlowFalso(), rodar=self.rodar_com([erro]))
        self.assertEqual(r["saida"]["resultado"], "passou")
        self.assertEqual(r["saida"]["comparacoes"], [
            {"indice": 0, "telaId": TELA, "versaoId": VERSAO, "estado": "falhou", "motivo": "a tela aprovada não abriu"}
        ])

    def test_flow_recusa_a_imagem_e_a_comparacao_falha_sem_reprovar(self):
        r = qa.testar(self.tarefa, self.config, FlowFalso(recusa_papel="diferenca"), rodar=self.rodar_com([self.PRONTA]))
        self.assertEqual(r["saida"]["resultado"], "passou")
        self.assertEqual(r["saida"]["comparacoes"][0]["estado"], "falhou")

    def test_sem_aprovadas_nada_muda(self):
        del self.tarefa["qa"]["aprovadas"]
        f = FlowFalso()
        r = qa.testar(self.tarefa, self.config, f, rodar=self.rodar_com([]))
        self.assertNotIn("aprovadas", self.entrada)
        self.assertNotIn("comparacoes", r["saida"])
        self.assertEqual({c[4] for c in f.capturas}, {"implementada"})

    def test_imagem_acima_do_limite_nao_e_enviada_e_a_comparacao_fica_com_motivo(self):
        f = FlowFalso()
        r = qa.testar(
            self.tarefa, self.config, f,
            rodar=self.rodar_com([self.PRONTA], tamanho_aprovada=qa.LIMITE_DA_CAPTURA + 1),
        )
        self.assertNotIn("aprovada", [c[4] for c in f.capturas])
        self.assertEqual(r["saida"]["comparacoes"][0]["estado"], "falhou")
        self.assertIn("limite", r["saida"]["comparacoes"][0]["motivo"])

    def test_comparacao_de_indice_que_a_tarefa_nao_pediu_e_ignorada_e_a_pedida_falha(self):
        outra = {**self.PRONTA, "indice": 1}
        r = qa.testar(self.tarefa, self.config, FlowFalso(), rodar=self.rodar_com([outra]))
        # a pedida que o navegador não devolveu fica "Sem comparação", nunca some
        self.assertEqual(r["saida"]["comparacoes"], [
            {"indice": 0, "telaId": TELA, "versaoId": VERSAO, "estado": "falhou",
             "motivo": "o navegador não comparou esta tela"}
        ])

    def test_a_entrada_do_navegador_leva_o_html_so_das_aprovadas(self):
        qa.testar(self.tarefa, self.config, FlowFalso(), rodar=self.rodar_com([]))
        self.assertEqual(self.entrada["aprovadas"], [self.aprovada])
        self.assertEqual(self.entrada["rotas"][1], {"rota": "/ajuda", "conferir": "abre"})
        self.assertIn("diferenca_visual.mjs:ro", " ".join(self.comando))
        self.assertIn("qa_comparacao.mjs:/qa/qa_comparacao.mjs:ro", " ".join(self.comando))


    def test_envio_da_imagem_leva_papel_e_indice(self):
        import flow

        urls = []

        def transporte(metodo, url, headers, corpo):
            urls.append(url)
            return 201, {}, b"{}"

        cliente = flow.ClienteFlow("http://flow", "fw_x", transporte=transporte)
        cliente.enviar_captura("t1", "c1", "desktop", b"png")
        cliente.enviar_captura("t1", "c2", "desktop", b"png", papel="diferenca", indice=3)
        self.assertEqual(urls[0], "http://flow/api/fabrica/operacao/turnos/t1/capturas?id=c1&tela=desktop")
        self.assertTrue(urls[1].endswith("?id=c2&tela=desktop&papel=diferenca&indice=3"))

    def test_413_vira_arquivo_recusado_e_5xx_continua_transitorio(self):
        import flow

        respostas = iter([413, 503])
        cliente = flow.ClienteFlow("http://flow", "fw_x", transporte=lambda *a: (next(respostas), {}, b"{}"))
        with self.assertRaises(flow.ArquivoRecusado):
            cliente.enviar_captura("t1", "c1", "desktop", b"png")
        with self.assertRaises(flow.FlowIndisponivel):
            cliente.enviar_captura("t1", "c1", "desktop", b"png")


if __name__ == "__main__":
    unittest.main()
