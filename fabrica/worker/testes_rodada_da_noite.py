import json
import pathlib
import subprocess
import tempfile
import types
import unittest

import rodada_da_noite as rodada
import workspace


def git(*args, cwd):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


CONFIG = {
    "verificacao": {"imagem": "node:22", "prazo": 1800},
    "rodadaDaNoite": {"comando": "pnpm test && pnpm test:integration", "prazo": 5400},
}


class GitHubFalso:
    def branch_padrao(self, repo):
        return "main"


class ClienteFalso:
    def __init__(self, erro=None):
        self.envios = []
        self.erro = erro

    def enviar_rodada(self, envio):
        if self.erro:
            raise self.erro
        self.envios.append(envio)
        return {"resultado": "verde" if envio["codigo"] == 0 else "vermelha", "demandaId": None if envio["codigo"] == 0 else "d1"}


class VagaFalsa:
    def __init__(self):
        self.dentro = False
        self.usos = 0

    def __call__(self):
        outro = self

        class Ctx:
            def __enter__(self):
                outro.dentro = True
                outro.usos += 1

            def __exit__(self, *a):
                outro.dentro = False

        return Ctx()


class Base(unittest.TestCase):
    def setUp(self):
        self.base = pathlib.Path(tempfile.mkdtemp())
        self.remotos = {}
        self.ws = workspace.Workspace(self.base / "raiz", workspace.AgenteLocal(self.base / "agente"))
        self.config = types.SimpleNamespace(
            token_do_github="ghs_tokensecreto123", token_do_worker="fw_tokensecreto456",
            url_do_repo=str(self.base) + "/{repo}.git",
        )

    def repo(self, nome: str, config) -> str:
        remoto = self.base / f"{nome}.git"
        remoto.parent.mkdir(parents=True, exist_ok=True)
        git("init", "-q", "--bare", "-b", "main", str(remoto), cwd=self.base)
        semente = self.base / f"semente-{nome.replace('/', '-')}"
        git("clone", "-q", str(remoto), str(semente), cwd=self.base)
        (semente / "LEIA.md").write_text("oi\n")
        if config is not None:
            (semente / ".fabrica").mkdir()
            (semente / ".fabrica" / "config.json").write_text(config if isinstance(config, str) else json.dumps(config))
        git("add", "-A", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "inicio", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        return git("rev-parse", "HEAD", cwd=semente)

    def rodar(self, repos, verificador, cliente=None, vaga=None):
        linhas = []
        cliente = cliente or ClienteFalso()
        codigo = rodada.rodar(
            repos, self.ws, GitHubFalso(), cliente, self.config, verificador, vaga or VagaFalsa(), linhas.append,
        )
        return codigo, [json.loads(linha) for linha in linhas], cliente


class RodadaTest(Base):
    def test_roda_o_comando_da_rodada_no_head_do_main_com_o_prazo_dela_dentro_da_vaga(self):
        sha = self.repo("dono/flow", CONFIG)
        vaga = VagaFalsa()
        chamadas = []

        def verificador(pasta, sha_, comando, *, conteiner):
            chamadas.append((sha_, comando, conteiner, vaga.dentro, (pathlib.Path(pasta) / "LEIA.md").exists()))
            return {"codigo": 0, "saida": "tudo verde"}

        codigo, linhas, cliente = self.rodar(["dono/flow"], verificador, vaga=vaga)
        self.assertEqual(codigo, 0)
        self.assertEqual(
            chamadas, [(sha, "pnpm test && pnpm test:integration", {"imagem": "node:22", "prazo": 5400}, True, True)]
        )
        self.assertEqual(cliente.envios, [{"repo": "dono/flow", "sha": sha, "codigo": 0, "comando": "pnpm test && pnpm test:integration"}])
        self.assertEqual(linhas[0]["situacao"], "verde")
        # a cópia não fica para trás
        self.assertEqual(list((self.base / "raiz" / "limpa").glob("*")), [])

    def test_vermelha_manda_o_fim_da_saida_sem_os_segredos(self):
        self.repo("dono/flow", CONFIG)

        def verificador(pasta, sha, comando, *, conteiner):
            return {"codigo": 1, "saida": "x" * 20000 + "\x1b[31mFAIL\x1b[0m token ghs_tokensecreto123 e fw_tokensecreto456 fim"}

        codigo, linhas, cliente = self.rodar(["dono/flow"], verificador)
        self.assertEqual(codigo, 0)
        saida = cliente.envios[0]["saida"]
        self.assertLessEqual(len(saida), rodada.LIMITE_DA_SAIDA)
        self.assertTrue(saida.endswith("FAIL token *** e *** fim"), saida[-60:])
        self.assertEqual(linhas[0], {**linhas[0], "situacao": "vermelha", "codigo": 1, "demandaId": "d1"})

    def test_vermelha_roda_de_novo_antes_de_mandar_e_a_que_passa_na_segunda_fica_verde(self):
        self.repo("dono/flow", CONFIG)
        codigos = [1, 0]
        codigo, linhas, cliente = self.rodar(
            ["dono/flow"], lambda *a, **k: {"codigo": codigos.pop(0), "saida": "teste instável"}
        )
        self.assertEqual(codigo, 0)
        self.assertEqual(codigos, [])
        self.assertEqual(cliente.envios[0]["codigo"], 0)
        self.assertEqual((linhas[0]["situacao"], linhas[0]["instavel"]), ("verde", True))

    def test_vermelha_duas_vezes_e_mandada_uma_vez(self):
        self.repo("dono/flow", CONFIG)
        vezes = []

        def verificador(*a, **k):
            vezes.append(1)
            return {"codigo": 124, "saida": "tempo esgotado"}

        _, linhas, cliente = self.rodar(["dono/flow"], verificador)
        self.assertEqual(len(vezes), 2)
        self.assertEqual([e["codigo"] for e in cliente.envios], [124])
        self.assertNotIn("instavel", linhas[0])

    def test_conteiner_que_nao_subiu_ou_foi_morto_e_falha_da_maquina(self):
        self.repo("dono/flow", CONFIG)
        for morto in (125, 137):
            with self.subTest(codigo=morto):
                codigo, linhas, cliente = self.rodar(["dono/flow"], lambda *a, **k: {"codigo": morto, "saida": "Killed"})
                self.assertEqual(codigo, 1)
                self.assertEqual(linhas[0]["situacao"], "falha_da_maquina")
                self.assertEqual(cliente.envios, [])

    def test_saida_cheia_de_emoji_cabe_no_limite_do_flow(self):
        self.repo("dono/flow", CONFIG)
        _, _, cliente = self.rodar(["dono/flow"], lambda *a, **k: {"codigo": 1, "saida": "😀" * 20000})
        saida = cliente.envios[0]["saida"]
        self.assertLessEqual(len(saida.encode("utf-16-le")) // 2, rodada.LIMITE_DA_SAIDA)
        self.assertGreater(len(saida), rodada.LIMITE_DA_SAIDA // 2 - 10)

    def test_repositorio_sem_rodada_na_config_e_pulado_sem_rodar_nada(self):
        self.repo("dono/sem", {"verificacao": {"imagem": "node:22"}})
        self.repo("dono/nada", None)

        def verificador(*a, **k):
            raise AssertionError("não devia rodar")

        codigo, linhas, cliente = self.rodar(["dono/sem", "dono/nada"], verificador)
        self.assertEqual(codigo, 0)
        self.assertEqual([linha["situacao"] for linha in linhas], ["fora_da_rodada", "fora_da_rodada"])
        self.assertEqual(cliente.envios, [])

    def test_falha_da_maquina_nao_vira_resultado_e_a_rodada_sai_com_erro(self):
        self.repo("dono/flow", CONFIG)
        codigo, linhas, cliente = self.rodar(
            ["dono/flow"], lambda *a, **k: {"codigo": 125, "saida": "docker não respondeu", "interno": True}
        )
        self.assertEqual(codigo, 1)
        self.assertEqual(linhas[0]["situacao"], "falha_da_maquina")
        self.assertEqual(cliente.envios, [])

    def test_um_repositorio_com_problema_nao_para_os_outros(self):
        sha = self.repo("dono/flow", CONFIG)
        codigo, linhas, cliente = self.rodar(
            ["dono/inexistente", "dono/flow"], lambda *a, **k: {"codigo": 0, "saida": ""}
        )
        self.assertEqual(codigo, 1)
        self.assertEqual([linha["situacao"] for linha in linhas], ["erro", "verde"])
        self.assertEqual(cliente.envios[0]["sha"], sha)

    def test_flow_fora_do_ar_e_erro_da_rodada(self):
        self.repo("dono/flow", CONFIG)
        codigo, linhas, _ = self.rodar(
            ["dono/flow"], lambda *a, **k: {"codigo": 0, "saida": ""}, cliente=ClienteFalso(RuntimeError("fora do ar"))
        )
        self.assertEqual(codigo, 1)
        self.assertEqual(linhas[0]["situacao"], "erro")


class SoAsVermelhasTest(unittest.TestCase):
    class GitHub:
        def __init__(self, cabecas):
            self.cabecas = cabecas

        def branch_padrao(self, repo):
            return "main"

        def sha_da_branch(self, repo, branch):
            if self.cabecas[repo] is None:
                raise RuntimeError("github fora do ar")
            return self.cabecas[repo]

    class Cliente:
        def __init__(self, vermelhas):
            self.vermelhas = vermelhas

        def rodadas_vermelhas(self):
            return self.vermelhas

    AGORA = 1_800_000_000.0
    ANTIGA = "2027-01-15T00:00:00.000Z"  # mais de duas horas antes de AGORA
    RECENTE = "2027-01-15T07:30:00.000Z"  # meia hora antes de AGORA

    def test_so_roda_a_vermelha_que_ja_recebeu_commit_novo(self):
        cliente = self.Cliente([
            {"repo": "Dono/Parado", "sha": "a" * 40, "em": self.ANTIGA},
            {"repo": "dono/andou", "sha": "a" * 40, "em": self.ANTIGA},
            {"repo": "dono/fora-da-lista", "sha": "a" * 40, "em": self.ANTIGA},
        ])
        github = self.GitHub({"dono/parado": "a" * 40, "dono/andou": "b" * 40, "dono/verde": "c" * 40})
        escolhidos = rodada.so_as_vermelhas(
            ["dono/parado", "dono/andou", "dono/verde"], cliente, github, self.AGORA, lambda _: None
        )
        self.assertEqual(escolhidos, ["dono/andou"])

    def test_a_que_rodou_ha_menos_de_duas_horas_espera(self):
        cliente = self.Cliente([{"repo": "dono/andou", "sha": "a" * 40, "em": self.RECENTE}])
        github = self.GitHub({"dono/andou": "b" * 40})
        self.assertEqual(rodada.so_as_vermelhas(["dono/andou"], cliente, github, self.AGORA, lambda _: None), [])

    def test_sem_conseguir_ler_o_main_nao_roda_a_suite_a_toa(self):
        cliente = self.Cliente([{"repo": "dono/x", "sha": "a" * 40, "em": self.ANTIGA}])
        linhas = []
        escolhidos = rodada.so_as_vermelhas(["dono/x"], cliente, self.GitHub({"dono/x": None}), self.AGORA, linhas.append)
        self.assertEqual(escolhidos, [])
        self.assertIn("sem_ler_o_main", linhas[0])

    def test_nenhuma_vermelha_nao_roda_nada(self):
        self.assertEqual(
            rodada.so_as_vermelhas(["dono/x"], self.Cliente([]), self.GitHub({}), self.AGORA, lambda _: None), []
        )


class ConfigTest(unittest.TestCase):
    def test_config_valida(self):
        self.assertEqual(
            rodada.rodada_da_config(json.dumps(CONFIG)),
            {"comando": "pnpm test && pnpm test:integration", "conteiner": {"imagem": "node:22", "prazo": 5400}},
        )

    def test_prazo_padrao(self):
        r = rodada.rodada_da_config(json.dumps({"verificacao": {"imagem": "x"}, "rodadaDaNoite": {"comando": "t"}}))
        self.assertEqual(r["conteiner"]["prazo"], rodada.PRAZO_PADRAO)

    def test_sem_a_chave_fica_fora(self):
        self.assertIsNone(rodada.rodada_da_config(json.dumps({"verificacao": {"imagem": "x"}})))

    def test_invalidas(self):
        for config in (
            "{", {"rodadaDaNoite": "pnpm test", "verificacao": {}}, {"rodadaDaNoite": {"comando": ""}, "verificacao": {}},
            {"rodadaDaNoite": {"comando": "t", "prazo": 10}, "verificacao": {}},
            {"rodadaDaNoite": {"comando": "t", "prazo": True}, "verificacao": {}}, {"rodadaDaNoite": {"comando": "t"}},
        ):
            with self.subTest(config=config):
                texto = config if isinstance(config, str) else json.dumps(config)
                self.assertIsInstance(rodada.rodada_da_config(texto), str)

    def test_a_config_do_proprio_flow_tem_a_rodada_valida_e_os_modelos_intactos(self):
        raiz = pathlib.Path(__file__).resolve().parents[2]
        texto = (raiz / ".fabrica" / "config.json").read_text()
        r = rodada.rodada_da_config(texto)
        self.assertIn("pnpm test:integration", r["comando"])
        self.assertEqual(r["conteiner"]["prazo"], 7200)
        self.assertIn("qa", json.loads(texto)["modelos"])

    def test_repos_do_ambiente(self):
        self.assertEqual(rodada.repos_do_ambiente({"FABRICA_RODADA_REPOS": " a/b , c/d,, "}), ["a/b", "c/d"])
        self.assertEqual(rodada.repos_do_ambiente({}), [])


if __name__ == "__main__":
    unittest.main()
