import json
import os
import pathlib
import subprocess
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import ambiente  # noqa: E402
import config as cfg  # noqa: E402

SHA = "a" * 40
QA = {
    "imagem": "node:22-bookworm",
    "preparo": "pnpm install && pnpm build",
    "subir": "pnpm start -p 3000",
    "porta": 3000,
    "servicos": [{"nome": "postgres", "imagem": "postgres:16-alpine", "env": {"POSTGRES_PASSWORD": "teste"}, "porta": 5432}],
    "semente": "pnpm db:migrate",
    "usuario": {"email": "qa@flow.test", "senha": "senha-falsa"},
    "env": {"DATABASE_URL": "postgresql://postgres:teste@postgres:5432/qa"},
}


class Copia:
    def __init__(self, limpa):
        self.limpa = limpa
        self.execucao_id = "t1"


class WorkspaceFalso:
    def __init__(self, raiz):
        self.raiz = raiz
        self.preparadas, self.limpas = [], []

    def preparar(self, url, repo, branch, base, execucao_id, cabecalho=None):
        self.preparadas.append((url, repo, branch, base, execucao_id))
        return Copia(self.raiz)

    def limpar(self, copia):
        self.limpas.append(copia.execucao_id)


class DockerFalso:
    """Responde aos comandos docker; `app_vivo` e `sondas` decidem como o ambiente se comporta."""

    def __init__(self, app_vivo=True, sondas=None):
        self.chamadas = []
        self.app_vivo = app_vivo
        self.sondas = list(sondas or [])  # códigos das sondas, na ordem; acabou: 0

    def __call__(self, argv, **kwargs):
        self.chamadas.append(list(argv))
        sub = argv[1]
        if sub == "run" and "-e" in argv and "/sonda" in " ".join(argv):
            codigo = self.sondas.pop(0) if self.sondas else 0
            return subprocess.CompletedProcess(argv, codigo, "", "")
        if sub == "inspect":
            return subprocess.CompletedProcess(argv, 0, "true\n" if self.app_vivo else "false\n", "")
        if sub == "logs":
            return subprocess.CompletedProcess(argv, 0, "instalando\nError: build falhou no passo 3\n", "")
        return subprocess.CompletedProcess(argv, 0, "id\n", "")

    def de(self, *prefixo):
        return [c for c in self.chamadas if c[1 : 1 + len(prefixo)] == list(prefixo)]


class Relogio:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t

    def dormir(self, s):
        self.t += s


class AmbienteTest(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        self.ws = WorkspaceFalso(self.dir)
        self.config = cfg.Config(flow_url="http://flow", token_do_worker="x", token_do_github="x", raiz=self.dir)
        self.tarefa = {
            "execucaoId": "t1", "repo": "dono/app", "sha": SHA,
            "qa": {"rotas": [{"rota": "/painel", "conferir": "abre"}], "ambiente": True},
        }
        self.navegacoes = []
        self.exportados = []

    def exportar_com(self, qa):
        def exportar(repo_dir, sha, destino, executar=None):
            self.exportados.append((str(repo_dir), sha, destino))
            if qa is not None:
                (pathlib.Path(destino) / ".fabrica").mkdir(parents=True)
                (pathlib.Path(destino) / ".fabrica" / "config.json").write_text(json.dumps({"qa": qa}))
            return []

        return exportar

    def navegar(self, tarefa, config, flow, **kw):
        self.navegacoes.append(kw)
        return {"tipo": "turno", "modelo": "playwright", "saida": {"resultado": "passou", "resumo": "ok", "capturas": []}}

    def _testar(self, docker, qa=QA, navegar=None, cancelar=None):
        self.relogio = Relogio()
        return ambiente.testar(
            self.tarefa, self.config, object(), self.ws, "https://github.com/dono/app.git", "main", "cab",
            cancelar=cancelar, executar=docker, navegar=navegar or self.navegar,
            relogio=self.relogio, dormir=self.relogio.dormir, exportar=self.exportar_com(qa),
        )

    def assert_derrubou_tudo(self, docker):
        removidos = [c[-1] for c in docker.de("rm", "-f", "-v")]
        self.assertTrue(any(r.endswith("-app") for r in removidos), removidos)
        self.assertTrue(any(r.endswith("-postgres") for r in removidos), removidos)
        self.assertTrue(any(r.endswith("-navegador") for r in removidos), removidos)
        self.assertEqual(len(docker.de("network", "rm")), 1)
        self.assertEqual(self.ws.limpas, ["t1"])
        for _, _, destino in self.exportados:
            self.assertFalse(os.path.lexists(pathlib.Path(destino).parent))

    def test_sobe_servicos_e_app_testa_e_derruba(self):
        docker = DockerFalso(sondas=[1, 0, 1, 0])  # postgres e app respondem na segunda tentativa
        r = self._testar(docker)
        self.assertEqual(r["saida"]["resultado"], "passou")
        # o commit mergeado, exportado da cópia do branch padrão
        self.assertEqual(self.ws.preparadas[0][2:4], ("main", "main"))
        self.assertEqual(self.exportados[0][1], SHA)
        # rede própria, com o rótulo que a limpeza de resíduos do kit recolhe
        rede = docker.de("network", "create")[0]
        self.assertIn("fabrica.verif=1", rede)
        nome_da_rede = rede[-1]
        postgres = next(c for c in docker.de("run", "-d") if "postgres:16-alpine" in c)
        self.assertIn("postgres", postgres[postgres.index("--network-alias") + 1])
        self.assertIn("POSTGRES_PASSWORD=teste", postgres)
        app = next(c for c in docker.de("run", "-d") if "node:22-bookworm" in c)
        self.assertEqual(app[app.index("--network") + 1], nome_da_rede)
        for flag in ("--cap-drop", "--security-opt", "--memory", "--pids-limit", "--user"):
            self.assertIn(flag, app)
        self.assertIn("FABRICA_QA_EMAIL=qa@flow.test", app)
        self.assertIn("DATABASE_URL=postgresql://postgres:teste@postgres:5432/qa", app)
        roteiro = app[-1]
        self.assertLess(roteiro.index("pnpm install"), roteiro.index("pnpm db:migrate"))
        self.assertLess(roteiro.index("pnpm db:migrate"), roteiro.index("exec pnpm start -p 3000"))
        # o postgres respondeu antes de o app nascer
        indice_app = docker.chamadas.index(app)
        sondas = [i for i, c in enumerate(docker.chamadas) if "/sonda" in " ".join(c)]
        self.assertTrue(any(i < indice_app for i in sondas))
        # o navegador entra pela rede do app, no endereço local
        nav = self.navegacoes[0]
        self.assertEqual(nav["base"], "http://localhost:3000")
        self.assertEqual(nav["rede"], "container:" + app[app.index("--name") + 1])
        self.assertEqual((nav["email"], nav["senha"]), ("qa@flow.test", "senha-falsa"))
        self.assertEqual(nav["login"]["rota"], "/entrar")
        self.assert_derrubou_tudo(docker)

    def test_sem_qa_na_config_e_erro_de_configuracao(self):
        docker = DockerFalso()
        r = self._testar(docker, qa=None)
        self.assertEqual(r["tipo"], "erro_de_configuracao")
        self.assertIn("qa", r["motivo"])
        self.assertEqual(docker.de("run"), [])
        self.assertEqual(self.ws.limpas, ["t1"])

    def test_qa_invalida_diz_o_campo(self):
        r = self._testar(DockerFalso(), qa={**QA, "porta": "3000"})
        self.assertEqual(r["tipo"], "erro_de_configuracao")
        self.assertIn("porta", r["motivo"])

    def test_app_que_morre_vira_falha_tecnica_com_a_ultima_linha_do_log(self):
        docker = DockerFalso(app_vivo=False, sondas=[0])
        r = self._testar(docker)
        self.assertEqual(r["tipo"], "falha_tecnica")
        self.assertIn("build falhou no passo 3", r["motivo"])
        self.assertEqual(self.navegacoes, [])
        self.assert_derrubou_tudo(docker)

    def test_prazo_de_15_min_derruba_e_vira_falha_tecnica(self):
        docker = DockerFalso(sondas=[0] + [1] * 1000)
        r = self._testar(docker)
        self.assertEqual(r["tipo"], "falha_tecnica")
        self.assertIn("15 min", r["motivo"])
        self.assertLessEqual(self.relogio.t, ambiente.PRAZO_S + ambiente.INTERVALO_S)
        self.assert_derrubou_tudo(docker)

    def test_erro_no_navegador_tambem_derruba(self):
        docker = DockerFalso()

        def explode(*a, **k):
            raise RuntimeError("quebrou")

        with self.assertRaises(RuntimeError):
            self._testar(docker, navegar=explode)
        self.assert_derrubou_tudo(docker)

    def test_reserva_perdida_cancela(self):
        cancelar = threading.Event()
        cancelar.set()
        docker = DockerFalso(sondas=[1] * 10)
        r = self._testar(docker, cancelar=cancelar)
        self.assertEqual(r, {"tipo": "cancelada"})
        self.assert_derrubou_tudo(docker)

    def test_docker_que_trava_vira_falha_tecnica_legivel_e_derruba(self):
        class Lento(DockerFalso):
            def __call__(s, argv, **kw):
                if argv[1] == "run" and "/sonda" in " ".join(argv):
                    s.chamadas.append(list(argv))
                    raise subprocess.TimeoutExpired(argv, 60)
                return super().__call__(argv, **kw)

        docker = Lento()
        r = self._testar(docker)
        self.assertEqual(r["tipo"], "falha_tecnica")
        self.assertNotIn("FABRICA_QA_SENHA", r["motivo"])
        self.assert_derrubou_tudo(docker)
        self.assertTrue(any(c[-1].endswith("-sonda") for c in docker.de("rm", "-f", "-v")))

    def test_restos_de_ambiente_interrompido_saem_na_partida(self):
        docker = DockerFalso()
        ambiente.limpar_restos(executar=docker)
        listagens = [c for c in docker.chamadas if "name=fabrica-qa-" in " ".join(c)]
        self.assertEqual(len(listagens), 2)  # contêineres e redes

    def test_navegador_recebe_o_tempo_que_sobra(self):
        self._testar(DockerFalso())
        self.assertLessEqual(self.navegacoes[0]["prazo_s"], ambiente.PRAZO_S)
        self.assertTrue(self.navegacoes[0]["nome"].endswith("-navegador"))
        self.assertIn("fabrica.verif=1", self.navegacoes[0]["rotulos"])
        self.assertEqual(self.navegacoes[0]["memoria"], "2g")


if __name__ == "__main__":
    unittest.main()
