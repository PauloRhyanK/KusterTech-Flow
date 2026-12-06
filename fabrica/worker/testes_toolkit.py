import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import testes_worker as tw  # noqa: E402
import toolkit  # noqa: E402
import worker  # noqa: E402
import workspace  # noqa: E402


class Rodar:
    """Finge os comandos: os nomes em `faltam` dão erro; FileNotFoundError para `sumido`."""

    def __init__(self, faltam=()):
        self.faltam = set(faltam)
        self.chamadas = []

    def __call__(self, argv, **_):
        self.chamadas.append(argv)
        if argv[0] == "sumido":
            raise FileNotFoundError(argv[0])
        return subprocess.CompletedProcess(argv, 1 if argv[0] in self.faltam else 0)


class ToolkitTest(unittest.TestCase):
    def test_manifesto_do_repositorio_e_valido(self):
        m = toolkit.carregar()
        self.assertIn("engenheiro", m["perfis"])

    def test_perfil_especialista_no_manifesto_e_valido(self):
        m = toolkit.carregar()
        self.assertIn("especialista", m["perfis"])
        por_nome = {f["nome"]: f for f in m["ferramentas"]}
        for nome in ("claude", "git"):
            self.assertIn("especialista", por_nome[nome]["perfis"])
        for nome in ("pesquisa-web", "navegador", "auditoria-seguranca"):
            self.assertTrue(por_nome[nome]["opcional"])
            self.assertIsNone(por_nome[nome]["verificar"])
            self.assertEqual(por_nome[nome]["modoPadrao"], "manual")
        self.assertEqual(por_nome["auditoria-seguranca"]["perfis"], ["especialista"])
        # só o claude e o git são conferidos para o especialista; o resto é opcional
        faltando = toolkit.conferir(m, "claude", Rodar(faltam={"claude"}))
        self.assertEqual(faltando["especialista"], ["claude"])

    def test_tudo_instalado_e_ok_e_opcional_nunca_falta(self):
        m = toolkit.carregar()
        r = Rodar()
        self.assertEqual(toolkit.cabecalho(toolkit.conferir(m, "/opt/claude", r)), "ok")
        self.assertIn(["/opt/claude", "--version"], r.chamadas)
        self.assertNotIn("archify", [c[0] for c in r.chamadas])

    def test_ferramenta_faltando_deixa_os_perfis_dela_incompletos(self):
        m = toolkit.carregar()
        faltando = toolkit.conferir(m, "claude", Rodar(faltam={"docker", "claude"}))
        self.assertEqual(faltando["verificador"], ["docker"])
        self.assertEqual(faltando["engenheiro"], ["claude"])
        self.assertEqual(
            toolkit.cabecalho(faltando),
            "critico:claude,engenheiro:claude,especialista:claude,parceiro:claude,planejador:claude,revisor:claude,"
            "verificador:docker",
        )

    def test_comando_inexistente_conta_como_faltando(self):
        m = {"perfis": {"x": ""}, "ferramentas": [{"nome": "sumido", "perfis": ["x"], "verificar": ["sumido"]}]}
        self.assertEqual(toolkit.conferir(m, "claude", Rodar()), {"x": ["sumido"]})

    def test_manifesto_invalido_e_recusado(self):
        ruins = [
            {"perfis": {}, "ferramentas": [{"nome": "Ruim Nome", "verificar": ["x"]}]},
            {"perfis": {}, "ferramentas": [{"nome": "x", "verificar": "x --version"}]},
            {"perfis": {}, "ferramentas": [{"nome": "x", "verificar": None}]},
        ]
        for dados in ruins:
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
                json.dump(dados, f)
            with self.assertRaises(ValueError):
                toolkit.carregar(pathlib.Path(f.name))

    def test_manifesto_de_forma_inesperada_nao_derruba_o_worker(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump({"perfis": {}, "ferramentas": ["nao-e-objeto"]}, f)
        c = toolkit.Conferencia("claude", caminho=pathlib.Path(f.name), rodar=Rodar())
        self.assertEqual(c.valor(), "manifesto:ilegivel")

    def test_cabecalho_longo_corta_entre_itens(self):
        faltando = {f"perfil{chr(97 + i)}": ["ferramenta-com-nome-longo"] * 5 for i in range(20)}
        v = toolkit.cabecalho(faltando)
        self.assertLessEqual(len(v), 500)
        self.assertTrue(all(":" in item for item in v.split(",")))

    def test_confere_de_hora_em_hora_e_manifesto_ilegivel_bloqueia(self):
        agora = [0.0]
        r = Rodar()
        c = toolkit.Conferencia("claude", rodar=r, relogio=lambda: agora[0])
        self.assertEqual(c.valor(), "ok")
        n = len(r.chamadas)
        agora[0] = 100
        c.valor()
        self.assertEqual(len(r.chamadas), n)  # dentro da hora não confere de novo
        agora[0] = toolkit.INTERVALO_S + 1
        c.valor()
        self.assertGreater(len(r.chamadas), n)
        ilegivel = toolkit.Conferencia("claude", caminho=pathlib.Path("/nao/existe.json"), rodar=r)
        self.assertEqual(ilegivel.valor(), "manifesto:ilegivel")



class WorkerMandaOToolkitTest(unittest.TestCase):
    setUp = tw.WorkerTest.setUp

    def test_cada_pedido_leva_o_que_foi_conferido(self):
        class Fixo:
            def valor(self):
                return "verificador:docker"

        f = tw.FlowFalso([])
        w = worker.Worker(
            f, self.caixa, tw.GitHubFalso(), workspace.Workspace(self.config.raiz), self.config, toolkit=Fixo()
        )
        self.assertEqual(w.ciclo(), "sem_tarefa")
        self.assertEqual(f.toolkit, "verificador:docker")



class ClaudeNaCaixaTest(unittest.TestCase):
    def test_o_claude_da_caixa_e_conferido_dentro_da_imagem(self):
        chamadas = []

        def rodar(argv, **k):
            chamadas.append(argv)
            return subprocess.CompletedProcess(argv, 0, b"", b"")

        manifesto = {"perfis": {"engenheiro": "x"}, "ferramentas": [
            {"nome": "claude", "perfis": ["engenheiro"], "verificar": ["{claude}", "--version"]},
        ]}
        caixa = ["docker", "run", "--rm", "--entrypoint", "/opt/claude/claude-9", "fabrica-agente"]
        self.assertEqual(toolkit.conferir(manifesto, caixa, rodar), {})
        self.assertEqual(chamadas, [[*caixa, "--version"]])


if __name__ == "__main__":
    unittest.main()
