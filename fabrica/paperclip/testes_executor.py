import hmac
import json
import signal
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

from executor import executar_reserva, pacote_da_tarefa


DEMANDA = "75b039aa-ed44-4d46-ac17-7897b82b4a70"
TAREFA = "975dbfee-1067-4036-b351-5380434672b7"
EMPRESA = "83ad3c55-8aff-4140-9f43-7b0fcd5e22ca"
CHAVE = bytes([1]) * 32


class ExecutorPaperclipTest(unittest.TestCase):
    def test_guardiao_mata_a_sessao_quando_o_consumidor_desaparece(self):
        with subprocess.Popen(
            [sys.executable, str(Path(__file__).with_name("executor.py")), "--guardiao",
             sys.executable, "-c", 'import time; print("iniciou", flush=True); time.sleep(60)'],
            start_new_session=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        ) as guardiao:
            try:
                self.assertEqual(guardiao.stdout.readline().strip(), "iniciou")
                guardiao.stdin.close()
                self.assertEqual(guardiao.wait(timeout=5), -signal.SIGKILL)
            finally:
                if guardiao.poll() is None:
                    guardiao.kill()

    def test_guardiao_preserva_sucesso_do_filho_com_consumidor_vivo(self):
        with subprocess.Popen(
            [sys.executable, str(Path(__file__).with_name("executor.py")), "--guardiao",
             sys.executable, "-c", "pass"],
            start_new_session=True, stdin=subprocess.PIPE, stderr=subprocess.PIPE,
        ) as guardiao:
            try:
                self.assertEqual(guardiao.wait(timeout=5), 0, guardiao.stderr.read())
            finally:
                if guardiao.poll() is None:
                    guardiao.kill()

    def test_aceita_somente_pacote_coerente_de_repositorio_permitido(self):
        mensagem = json.dumps({
            "protocolo": "flow.paperclip.v1", "demanda": DEMANDA, "empresa": EMPRESA,
            "canal": "flow", "repositorio": "Time/Produto", "escopo": "rodar o teste",
        })
        issue = {
            "id": TAREFA, "companyId": EMPRESA, "channel": "flow",
            "kvLabels": {"flow.demanda": DEMANDA, "flow.ready": "true"},
            "description": json.dumps({
                "mensagem": mensagem, "assinatura": hmac.digest(CHAVE, mensagem.encode(), "sha256").hex(),
            }),
        }
        repos = {"time/produto": Path(".")}
        self.assertEqual(pacote_da_tarefa(issue, EMPRESA, "flow", repos, CHAVE)["demanda"], DEMANDA)
        with self.assertRaises(ValueError):
            pacote_da_tarefa(issue, EMPRESA, "outro", repos, CHAVE)
        with self.assertRaises(ValueError):
            pacote_da_tarefa(issue, EMPRESA, "flow", {}, CHAVE)
        with self.assertRaises(ValueError):
            pacote_da_tarefa(issue, EMPRESA, "flow", repos, bytes(32))

    def test_perda_da_reserva_na_ultima_renovacao_impede_resultado(self):
        api = Mock(side_effect=[(200, None), (409, None)])
        rodar = Mock(return_value={"resumo": "ok"})
        claim = {"issue": {"id": TAREFA}, "claimEpoch": 3, "claimToken": "teste"}
        self.assertFalse(executar_reserva(api, claim, rodar, CHAVE))
        self.assertEqual([chamada.args[0].split("/")[-1] for chamada in api.call_args_list], ["renew", "renew"])

    def test_conclusao_usa_somente_a_reserva_do_paperclip(self):
        api = Mock(return_value=(200, None))
        claim = {"issue": {"id": TAREFA}, "claimEpoch": 3, "claimToken": "teste"}
        self.assertTrue(executar_reserva(api, claim, lambda renovar: {"resumo": "ok"}, CHAVE))
        rota, dados = api.call_args.args
        self.assertEqual(rota, f"/issues/{TAREFA}/claim/complete")
        self.assertEqual(dados["claimEpoch"], 3)


if __name__ == "__main__":
    unittest.main()
