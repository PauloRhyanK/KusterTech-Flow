import json
import unittest

import checagem

CONTEINER = {"imagem": "node:22", "prazo": 3600}


def config(**extra):
    return json.dumps({"verificacao": CONTEINER, **extra})


class WsFalso:
    def __init__(self, novo=True):
        self.ponta = "a" * 40
        self.commits = 0
        self.desfeitos = 0
        self.novo = novo

    def mudou_desde_o_head(self, copia):
        return self.novo

    def head(self, copia):
        return self.ponta

    def commitar_local(self, copia, mensagem):
        self.commits += 1
        self.ponta = "b" * 40
        return self.ponta

    def desfazer_commit_local(self, copia):
        self.desfeitos += 1
        self.ponta = "a" * 40


class Copia:
    limpa = "/tmp/copia"


class Verificador:
    def __init__(self, *respostas):
        self.respostas = list(respostas)
        self.chamadas = []

    def __call__(self, repo_dir, sha, comando, *, conteiner):
        self.chamadas.append({"repo_dir": repo_dir, "sha": sha, "comando": comando, "conteiner": conteiner})
        return self.respostas.pop(0)


class TestesDaConfig(unittest.TestCase):
    def test_usa_checagem_rapida_da_base(self):
        c = checagem.checagem_da_config(config(checagemRapida={"comando": "pnpm x $ARQUIVOS", "prazo": 300}), "pnpm test")
        self.assertEqual(c["comando"], "pnpm x $ARQUIVOS")
        self.assertEqual(c["conteiner"]["prazo"], 300)
        self.assertEqual(c["conteiner"]["imagem"], "node:22")

    def test_sem_checagem_usa_verificacao_da_etapa_com_prazo_padrao(self):
        c = checagem.checagem_da_config(config(), "pnpm test")
        self.assertEqual(c["comando"], "pnpm test")
        self.assertEqual(c["conteiner"]["prazo"], 600)

    def test_sem_conteiner_nao_ha_checagem(self):
        self.assertIsNone(checagem.checagem_da_config(json.dumps({"protegidos": []}), "pnpm test"))
        self.assertIsNone(checagem.checagem_da_config(None, "pnpm test"))

    def test_sem_comando_nenhum_nao_ha_checagem(self):
        self.assertIsNone(checagem.checagem_da_config(config(), ""))

    def test_prazo_invalido_e_motivo(self):
        for prazo in (5000, 10, "600", True):
            motivo = checagem.checagem_da_config(config(checagemRapida={"comando": "x", "prazo": prazo}), "t")
            self.assertIsInstance(motivo, str)
            self.assertIn("checagemRapida.prazo", motivo)

    def test_comando_invalido_e_motivo(self):
        motivo = checagem.checagem_da_config(config(checagemRapida={"comando": "  "}), "t")
        self.assertIn("checagemRapida.comando", motivo)

    def test_config_da_copia_nao_vale(self):
        # a função só recebe o texto da base: o config da cópia do agente nunca entra
        c = checagem.checagem_da_config(config(), "pnpm test")
        self.assertEqual(c["comando"], "pnpm test")


class TestesDaExecucao(unittest.TestCase):
    def rodar(self, verificador, mudados=("a.ts",), comando="pnpm x $ARQUIVOS"):
        ws = WsFalso()
        c = {"comando": comando, "conteiner": {**CONTEINER, "prazo": 600}}
        r = checagem.rodar_checagem(ws, Copia(), verificador, c, list(mudados), segredos=("segredo-longo-1",))
        return ws, r

    def test_verde(self):
        v = Verificador({"codigo": 0, "saida": ""})
        ws, r = self.rodar(v)
        self.assertEqual(r, {"ok": True})
        self.assertEqual(v.chamadas[0]["sha"], "b" * 40)
        self.assertEqual(v.chamadas[0]["repo_dir"], "/tmp/copia")
        self.assertEqual(ws.desfeitos, 1)

    def test_arquivos_vao_com_aspas(self):
        v = Verificador({"codigo": 0, "saida": ""})
        self.rodar(v, mudados=["a b.ts", "c;rm.ts"])
        self.assertEqual(v.chamadas[0]["comando"], "pnpm x 'a b.ts' 'c;rm.ts'")

    def test_vermelha_devolve_trecho_e_desfaz_commit(self):
        v = Verificador({"codigo": 1, "saida": "erro X com segredo-longo-1"})
        ws, r = self.rodar(v)
        self.assertEqual(r, {"ok": False, "saida": "erro X com ***"})
        self.assertEqual(ws.ponta, "a" * 40)

    def test_tempo_esgotado_e_falha_de_ambiente(self):
        _, r = self.rodar(Verificador({"codigo": 124, "saida": "..."}))
        self.assertEqual(r["falha"], {"tipo": "falha_tecnica", "motivo": "a checagem rápida estourou o tempo (código 124)"})

    def test_verificador_interno_e_falha_tecnica(self):
        _, r = self.rodar(Verificador({"codigo": 2, "interno": True, "saida": "docker"}))
        self.assertTrue(r["falha"]["motivo"].startswith("verificador: "))

    def test_verificador_roda_dentro_da_vaga(self):
        import contextlib
        eventos = []

        @contextlib.contextmanager
        def vaga():
            eventos.append("entra")
            yield 0
            eventos.append("sai")

        def verificador(*a, **k):
            eventos.append("verifica")
            return {"codigo": 0}

        checagem.rodar_checagem(WsFalso(), Copia(), verificador, {"comando": "x", "conteiner": CONTEINER}, [], vaga=vaga)
        self.assertEqual(eventos, ["entra", "verifica", "sai"])

    def test_excecao_ainda_desfaz_commit(self):
        def explode(*a, **k):
            raise RuntimeError("x")

        ws = WsFalso()
        with self.assertRaises(RuntimeError):
            checagem.rodar_checagem(ws, Copia(), explode, {"comando": "x", "conteiner": CONTEINER}, [])
        self.assertEqual(ws.desfeitos, 1)


if __name__ == "__main__":
    unittest.main()
