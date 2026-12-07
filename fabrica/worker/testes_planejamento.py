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
        for finalidade in ("planejar", "criticar", "atender", "analisar_pedido"):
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



ATENDIMENTO = {
    "item": {"titulo": "Exportar pessoas", "pergunta": "Posso tentar com o Opus?", "fatos": [], "pedido": None},
    "trava": None,
    "acoes": [{"chave": "encerrar", "rotulo": "Encerrar a demanda"}],
    "mensagens": [{"autor": "dono", "texto": "isso quebra algo?"}],
}


class AtenderTest(unittest.TestCase):
    """D8: o atendente do Decidir roda como o planejador (cópia só de leitura), com o pacote do atendimento."""

    setUp = tw.WorkerTest.setUp
    worker = tw.WorkerTest.worker

    def test_prompt_diz_o_formato_e_que_so_sugere_as_acoes_do_pacote(self):
        p = planejamento.montar_pedido({"finalidade": "atender"})
        self.assertIn("acaoSugerida", p)
        self.assertIn("acoes", p)
        self.assertIn("português", p)

    def test_atender_le_o_pacote_do_atendimento_e_devolve_a_mensagem(self):
        t = tw.tarefa(
            finalidade="atender", papel="atendente", tipoDaEtapa="leitura", etapaChave="atendimento",
            instrucoes="", verificacao="", atendimento=ATENDIMENTO,
        )
        f = tw.FlowFalso([t])
        self.worker(f).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual(r["tipo"], "turno")
        self.assertIn("Exportar pessoas", r["saida"]["mensagem"])
        self.assertEqual(r["saida"]["acaoSugerida"], "encerrar")


ANALISE = {
    "titulo": "A tela de pedidos não abre",
    "descricao": "Clico em Pedidos e aparece erro 500.",
    "relato": {"texto": "Clico em Pedidos e aparece erro 500.", "anexos": ["print.png"]},
    "projeto": "Projeto Alfa",
    "regrasConhecidas": [{"titulo": "Pedidos", "texto": "Todo usuário vê os próprios pedidos."}],
}


class AnalisarPedidoTest(unittest.TestCase):
    """F4 (E2): a Fábrica analisa o pedido do usuário e recomenda; roda como o crítico (só leitura, Sonnet)."""

    setUp = tw.WorkerTest.setUp
    worker = tw.WorkerTest.worker

    def test_prompt_diz_o_formato_a_definicao_de_bug_claro_e_na_duvida_pedido(self):
        p = planejamento.montar_pedido({"finalidade": "analisar_pedido"})
        for trecho in ("bug_claro", "recomendacao", "textoAjustado", "respostaAoUsuario", "Na dúvida, `pedido`", "português"):
            self.assertIn(trecho, p)
        self.assertEqual(planejamento.PAPEL["analisar_pedido"], "analista")

    def test_analisar_pedido_le_o_pacote_da_analise_e_devolve_o_json(self):
        t = tw.tarefa(
            finalidade="analisar_pedido", papel="analista", tipoDaEtapa="leitura", etapaChave="analise",
            instrucoes="", verificacao="", analise=ANALISE, modelo="sonnet",
        )
        f = tw.FlowFalso([t])
        self.worker(f).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual((r["tipo"], r["modelo"]), ("turno", "sonnet"))
        self.assertEqual(r["saida"]["classe"], "pedido")
        self.assertEqual(r["saida"]["recomendacao"], "aceitar")
        self.assertIn("A tela de pedidos não abre", r["saida"]["analise"])


if __name__ == "__main__":
    unittest.main()

