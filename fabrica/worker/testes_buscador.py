import json
import subprocess
import unittest

import buscador
import flow


def busca(fichas=("d1", "d2")):
    return {
        "id": "b1",
        "pergunta": "bot do whatsapp",
        "fichas": [{"id": i, "titulo": f"Demanda {i}"} for i in fichas],
        "candidatas": 10,
    }


class FlowFalso:
    def __init__(self, buscas=(), respostas=()):
        self.buscas = list(buscas)
        self.respostas = list(respostas)
        self.enviados = []

    def buscar_busca(self):
        return self.buscas.pop(0) if self.buscas else None

    def textos_da_busca(self, busca_id, ids):
        return [{"id": i, "titulo": f"Demanda {i}", "texto": "texto"} for i in ids]

    def responder_busca(self, busca_id, corpo):
        r = self.respostas.pop(0) if self.respostas else "aplicado"
        if isinstance(r, Exception):
            raise r
        self.enviados.append((busca_id, corpo))
        return r


def chamadas(*saidas):
    """Um `chamar` falso que devolve as saídas em ordem (ou levanta a exceção)."""
    fila = list(saidas)

    def chamar(prompt, schema, **_):
        s = fila.pop(0)
        if isinstance(s, Exception):
            raise s
        return {"saida": s, "custoUsd": 0.01, "tokensEntrada": 100, "tokensSaida": 10}

    return chamar


class ExecutarTest(unittest.TestCase):
    def test_duas_etapas_somam_o_gasto_e_so_aceitam_ids_do_lote(self):
        chamar = chamadas(
            {"candidatas": ["d2", "inventado", "d2"], "resumo": "r1"},
            {"resumo": "Já existe.", "itens": [
                {"demandaId": "d2", "relevancia": "alta", "motivo": "Trata disso."},
                {"demandaId": "d1", "relevancia": "alta", "motivo": "Não era candidata."},
            ]},
        )
        corpo = buscador.executar_busca(busca(), FlowFalso(), "haiku", 0.5, chamar)
        self.assertEqual(corpo["resumo"], "Já existe.")
        self.assertEqual(corpo["itens"], [{"demandaId": "d2", "relevancia": "alta", "motivo": "Trata disso."}])
        self.assertEqual((corpo["tokensEntrada"], corpo["tokensSaida"], corpo["custoUsd"]), (200, 20, 0.02))
        self.assertEqual(corpo["modelo"], "haiku")

    def test_sem_candidatas_responde_so_com_o_resumo(self):
        corpo = buscador.executar_busca(busca(), FlowFalso(), "haiku", 0.5, chamadas({"candidatas": [], "resumo": "Nada."}))
        self.assertEqual((corpo["resumo"], corpo["itens"]), ("Nada.", []))

    def test_falha_do_modelo_vira_falha_com_o_custo_gasto(self):
        chamar = chamadas(buscador.FalhaDaChamada("passou de 60 s", 0.03))
        corpo = buscador.executar_busca(busca(), FlowFalso(), "haiku", 0.5, chamar)
        self.assertEqual(corpo["falha"], "passou de 60 s")
        self.assertEqual(corpo["custoUsd"], 0.03)
        self.assertNotIn("itens", corpo)


class PassoTest(unittest.TestCase):
    def test_sem_busca_nao_faz_nada(self):
        b = buscador.Buscador(FlowFalso(), "haiku", 0.5, chamar=chamadas())
        self.assertEqual(b.passo(), "sem_busca")

    def test_busca_respondida(self):
        f = FlowFalso([busca()])
        b = buscador.Buscador(f, "haiku", 0.5, chamar=chamadas({"candidatas": [], "resumo": "Nada."}))
        self.assertEqual(b.passo(), "respondeu")
        self.assertEqual(f.enviados[0][0], "b1")

    def test_flow_fora_no_envio_guarda_e_reenvia_o_mesmo_corpo(self):
        f = FlowFalso([busca()], [flow.FlowIndisponivel("x"), "aplicado"])
        b = buscador.Buscador(f, "haiku", 0.5, chamar=chamadas({"candidatas": [], "resumo": "Nada."}))
        self.assertEqual(b.passo(), "flow_indisponivel")
        self.assertEqual(b.passo(), "respondeu")
        self.assertEqual(len(f.enviados), 1)

    def test_resposta_recusada_vira_falha_com_id_novo(self):
        f = FlowFalso([busca()], ["recusado", "aplicado"])
        b = buscador.Buscador(f, "haiku", 0.5, chamar=chamadas({"candidatas": [], "resumo": "Nada."}))
        self.assertEqual(b.passo(), "respondeu")
        corpo = f.enviados[-1][1]
        self.assertEqual(corpo["falha"], buscador.RECUSADA)

    def test_erro_inesperado_nao_derruba(self):
        class Quebrado(FlowFalso):
            def buscar_busca(self):
                raise RuntimeError("boom")

        b = buscador.Buscador(Quebrado(), "haiku", 0.5, chamar=chamadas())
        self.assertEqual(b.passo(), "erro")


class AgenteFalso:
    isolado = True

    def __init__(self):
        self.chamadas = []

    def receber(self, execucao_id, pacote):
        self.chamadas.append(("receber", execucao_id))

    def comando(self, execucao_id, comando):
        self.chamadas.append(("comando", execucao_id))
        return ["sudo", "rodar", execucao_id, *comando], "/"

    def limpar(self, execucao_id):
        self.chamadas.append(("limpar", execucao_id))

    def matar(self):
        self.chamadas.append(("matar", None))


class AgenteIsoladoTest(unittest.TestCase):
    def test_a_busca_roda_pelo_agente_isolado_com_a_trava_e_limpa_a_pasta(self):
        import threading

        agente, trava, vistos = AgenteFalso(), threading.Lock(), []

        def executar(argv, **kw):
            vistos.append((argv[:3], kw.get("cwd"), trava.locked()))
            saida = {"structured_output": {"candidatas": [], "resumo": "Nada."}, "total_cost_usd": 0.0, "usage": {}}
            return subprocess.CompletedProcess(argv, 0, json.dumps(saida), "")

        f = FlowFalso([busca()])
        b = buscador.Buscador(f, "haiku", 0.5, agente=agente, trava=trava, executar=executar)
        self.assertEqual(b.passo(), "respondeu")
        self.assertEqual(vistos, [(["sudo", "rodar", "b1"], "/", True)])
        self.assertEqual([c[0] for c in agente.chamadas], ["receber", "comando", "limpar"])
        self.assertFalse(trava.locked())


class TravaEPrazoTest(unittest.TestCase):
    def test_com_o_agente_ocupado_a_busca_nem_pega_o_pedido(self):
        import threading

        trava = threading.Lock()
        f = FlowFalso([busca()])
        b = buscador.Buscador(f, "haiku", 0.5, agente=AgenteFalso(), trava=trava, chamar=chamadas())
        trava.acquire()
        try:
            self.assertEqual(b.passo(), "agente_ocupado")
        finally:
            trava.release()
        self.assertEqual(len(f.buscas), 1)  # continua pendente no Flow

    def test_estourou_o_prazo_chama_o_limpador_e_vira_falha(self):
        mortos = []

        class Processo:
            def __init__(self, *a, **kw):
                self.returncode = None

            def communicate(self, input=None, timeout=None):
                if not mortos:
                    raise subprocess.TimeoutExpired("claude", timeout)
                return ("", "")

            def kill(self):
                raise PermissionError("outro usuário")

        with self.assertRaises(buscador.FalhaDaChamada) as c:
            buscador.rodar_claude(
                "p", {}, modelo="haiku", max_custo_usd=0.5, binario="claude", timeout_s=1,
                executar=lambda argv, **kw: buscador._rodar_com_prazo(argv, popen=Processo, **kw),
                ao_estourar=lambda: mortos.append(1),
            )
        self.assertEqual(mortos, [1])
        self.assertIn("passou de 1 s", str(c.exception))


class LinhaDaBuscaTest(unittest.TestCase):
    def test_roda_seguido_enquanto_responde_e_espera_quando_nao_ha_busca(self):
        import threading

        import worker

        parar = threading.Event()
        vistos = []

        class Falso:
            def passo(self):
                vistos.append(1)
                if len(vistos) == 3:
                    parar.set()
                return "respondeu" if len(vistos) < 2 else "sem_busca"

        worker.linha_da_busca(Falso(), parar, intervalo_s=0)
        self.assertEqual(len(vistos), 3)


class RodarClaudeTest(unittest.TestCase):
    def test_monta_o_cli_sem_ferramentas_e_le_a_saida_estruturada(self):
        visto = {}

        def executar(argv, **kw):
            visto["argv"], visto["kw"] = argv, kw
            saida = {"structured_output": {"candidatas": []}, "total_cost_usd": 0.02,
                     "usage": {"input_tokens": 5, "cache_read_input_tokens": 7, "output_tokens": 3}}
            return subprocess.CompletedProcess(argv, 0, json.dumps(saida), "")

        r = buscador.rodar_claude("p", {"type": "object"}, modelo="haiku", max_custo_usd=0.5, binario="claude", executar=executar)
        self.assertEqual(r, {"saida": {"candidatas": []}, "custoUsd": 0.02, "tokensEntrada": 12, "tokensSaida": 3})
        argv = visto["argv"]
        self.assertEqual(argv[argv.index("--tools") + 1], "")
        self.assertIn("--no-session-persistence", argv)
        self.assertEqual(argv[argv.index("--max-budget-usd") + 1], "0.5")
        self.assertEqual(visto["kw"]["input"], "p")
        self.assertNotIn("FABRICA_WORKER_TOKEN_ARQUIVO", visto["kw"]["env"])

    def test_erro_do_cli_vira_falha_com_custo(self):
        def executar(argv, **kw):
            return subprocess.CompletedProcess(argv, 1, json.dumps({"is_error": True, "result": "limite", "total_cost_usd": 0.01}), "")

        with self.assertRaises(buscador.FalhaDaChamada) as c:
            buscador.rodar_claude("p", {}, modelo="haiku", max_custo_usd=0.5, binario="claude", executar=executar)
        self.assertEqual((str(c.exception), c.exception.custo_usd), ("limite", 0.01))


if __name__ == "__main__":
    unittest.main()
