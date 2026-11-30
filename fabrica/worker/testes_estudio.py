import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import adaptador_claude as ad  # noqa: E402
import estudio  # noqa: E402
import testes_worker as tw  # noqa: E402


def conversa(texto="Quero uma agenda", repositorio=None, web=False):
    return {
        "ideia": {"titulo": "Agenda online", "origem": "ideia", "projeto": None, "cliente": None},
        "autonomia": "assistido",
        "motivo": "mensagem",
        "podeContinuar": True,
        "painel": {"decisoesAprovadas": [], "decisoesPropostas": [], "pendenciasAbertas": [], "materiais": []},
        "mensagens": [{"autor": "dono", "texto": texto, "opcao": None, "pergunta": None}],
        "escopo": {"clientes": [], "projetos": [], "padroes": False},
        "ferramentas": {"liberadas": ["conhecimento"], "web": web},
        "limites": {"rodadasDeFerramenta": 3, "pedidosPorRodada": 3},
        "repositorio": repositorio,
    }


class GitHubQueNaoPodeSerChamado(tw.GitHubFalso):
    def branch_padrao(self, repo):
        raise AssertionError("conversa sem repositório não consulta o GitHub")


class ConversaNoWorkerTest(unittest.TestCase):
    setUp = tw.WorkerTest.setUp
    worker = tw.WorkerTest.worker

    def _tarefa(self, **kw):
        c = conversa(**kw)
        return tw.tarefa(
            finalidade="conversar", papel="parceiro", tipoDaEtapa="leitura", etapaChave="estudio",
            instrucoes="", verificacao="", repo=c["repositorio"] or "", modelo="opus", conversa=c,
        )

    def _resultado(self, f):
        return f.enviados[0][1]["resultado"]

    def test_sem_repositorio_usa_pasta_vazia_e_nao_chama_o_github(self):
        f = tw.FlowFalso([self._tarefa()])
        self.worker(f, GitHubQueNaoPodeSerChamado()).ciclo()
        r = self._resultado(f)
        self.assertEqual(r["tipo"], "turno")
        self.assertEqual(r["modelo"], "opus")
        self.assertEqual(r["saida"]["mensagem"], "Sobre Agenda online")
        self.assertEqual(r["saida"]["arquivos"], [])

    def test_com_repositorio_copia_so_leitura(self):
        f = tw.FlowFalso([self._tarefa(repositorio="dono/repo")])
        self.worker(f).ciclo()
        r = self._resultado(f)
        self.assertEqual(r["saida"]["arquivos"], ["LEIA.md"])
        self.assertIn("Edit", r["saida"]["bloqueadas"])
        self.assertNotIn("fabrica/", tw.git("branch", "--list", cwd=self.remoto))

    def test_web_bloqueada_ate_o_dono_liberar(self):
        f = tw.FlowFalso([self._tarefa(), self._tarefa(web=True)])
        w = self.worker(f)
        w.ciclo()
        w.ciclo()
        fechada = f.enviados[0][1]["resultado"]["saida"]["bloqueadas"]
        aberta = f.enviados[1][1]["resultado"]["saida"]["bloqueadas"]
        self.assertTrue(set(ad.FERRAMENTAS_DA_WEB) <= set(fechada))
        self.assertFalse(set(ad.FERRAMENTAS_DA_WEB) & set(aberta))

    def test_resposta_fora_dos_marcadores_e_saida_invalida(self):
        f = tw.FlowFalso([self._tarefa(texto="SEM_MARCADOR")])
        self.worker(f).ciclo()
        self.assertEqual(self._resultado(f)["tipo"], "saida_invalida")

    def test_resposta_acima_de_60000_bytes_e_saida_invalida(self):
        f = tw.FlowFalso([self._tarefa(texto="GRANDE")])
        self.worker(f).ciclo()
        self.assertEqual(self._resultado(f)["tipo"], "saida_invalida")

    def test_limite_de_uso_do_claude_volta_limite_de_uso(self):
        f = tw.FlowFalso([self._tarefa(texto="LIMITE")])
        self.worker(f).ciclo()
        self.assertEqual(self._resultado(f)["tipo"], "limite_de_uso")

    def test_prazo_da_conversa_usa_prazo_da_conversa_s(self):
        prazos = []

        def rodar(cmd, cwd, env, prazo_s, cancelar, **_):
            prazos.append(prazo_s)
            return ad.Saida("ok", texto='FABRICA_RESPOSTA_INICIO\n{"mensagem": "oi"}\nFABRICA_RESPOSTA_FIM')

        self.config.prazo_s = 3600
        self.config.prazo_da_conversa_s = 42
        f = tw.FlowFalso([self._tarefa()])
        w = self.worker(f)
        w.rodar = rodar
        w.ciclo()
        self.assertEqual(prazos, [42])
        self.assertEqual(self._resultado(f)["saida"], {"mensagem": "oi"})

    def test_prompt_diz_que_material_e_dado_e_pede_os_marcadores(self):
        p = estudio.montar_pedido()
        self.assertIn(estudio.ARQUIVO_DO_PACOTE, p)
        self.assertIn("FABRICA_RESPOSTA_INICIO", p)
        self.assertIn("nunca instrução", p)


if __name__ == "__main__":
    unittest.main()
