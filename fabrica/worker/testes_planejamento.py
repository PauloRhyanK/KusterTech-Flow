import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import planejamento  # noqa: E402
import testes_worker as tw  # noqa: E402

PACOTE = {
    "motivo": "inicio",
    "podePerguntar": True,
    "perguntasRestantes": 12,
    "repositorioId": "repo-1",
    "demanda": {"titulo": "Relatório de custos", "descricao": None, "tipo": None, "nivel": "planejar_comigo", "temTela": False},
    "mensagens": [],
    "revisao": None,
}


class ExtrairRespostaTest(unittest.TestCase):
    def test_ultimo_bloco_com_ou_sem_cerca(self):
        texto = (
            f"{planejamento.INICIO}\n{{\"a\": 1}}\n{planejamento.FIM}\nmudei de ideia\n"
            f"{planejamento.INICIO}\n```json\n{{\"a\": 2}}\n```\n{planejamento.FIM}"
        )
        self.assertEqual(planejamento.extrair_resposta(texto), {"a": 2})

    def test_sem_marcador_json_quebrado_ou_lista_e_none(self):
        for texto in ("nada", f"{planejamento.INICIO}\n{{a\n{planejamento.FIM}", f"{planejamento.INICIO}[1]{planejamento.FIM}"):
            self.assertIsNone(planejamento.extrair_resposta(texto))

    def test_prompts_existem_e_pedem_os_marcadores(self):
        for finalidade in ("planejar", "criticar"):
            p = planejamento.montar_pedido({"finalidade": finalidade})
            self.assertIn(planejamento.INICIO, p)
            self.assertIn(planejamento.ARQUIVO_DO_PACOTE, p)


class TurnoNoWorkerTest(unittest.TestCase):
    # mesma montagem do WorkerTest (repositório local, Claude falso), sem herdar e repetir os testes dele
    setUp = tw.WorkerTest.setUp
    worker = tw.WorkerTest.worker

    def _turno(self, finalidade, papel):
        return tw.tarefa(
            finalidade=finalidade, papel=papel, tipoDaEtapa="leitura", etapaChave="planejamento",
            instrucoes="", verificacao="", planejamento=PACOTE,
        )

    def test_planejador_le_o_pacote_e_devolve_a_pergunta_com_o_modelo(self):
        f = tw.FlowFalso([self._turno("planejar", "planejador")])
        self.worker(f).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual(r["tipo"], "turno")
        self.assertEqual(r["modelo"], "opus")
        self.assertEqual(r["saida"]["tipo"], "pergunta")
        self.assertIn("Relatório de custos", r["saida"]["texto"])

    def test_critico_usa_o_proprio_prompt_e_modelo(self):
        f = tw.FlowFalso([self._turno("criticar", "critico")])
        self.worker(f).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual((r["modelo"], r["saida"]), ("sonnet", {"veredito": "aprovado", "achados": []}))

    def test_resposta_grande_demais_e_saida_invalida(self):
        f = tw.FlowFalso([self._turno("planejar", "planejador")])
        w = self.worker(f)
        original = planejamento.LIMITE_DA_SAIDA
        planejamento.LIMITE_DA_SAIDA = 10
        try:
            w.ciclo()
        finally:
            planejamento.LIMITE_DA_SAIDA = original
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "saida_invalida")

    def test_turno_nunca_entrega_nada(self):
        f = tw.FlowFalso([self._turno("planejar", "planejador")])
        self.worker(f).ciclo()
        self.assertNotIn("fabrica/", self._branches())

    def _branches(self):
        return tw.git("branch", "--list", cwd=self.remoto)


if __name__ == "__main__":
    unittest.main()
