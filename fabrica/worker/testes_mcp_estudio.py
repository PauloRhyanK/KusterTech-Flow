import json
import os
import pathlib
import socket
import tempfile
import threading
import unittest

import mcp_estudio


class SocketFalso:
    def __init__(self, resposta):
        self.pasta = tempfile.mkdtemp()
        self.caminho = os.path.join(self.pasta, "f.sock")
        self.resposta = resposta
        self.recebidos = []
        self.servidor = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.servidor.bind(self.caminho)
        self.servidor.listen(5)
        self.fio = threading.Thread(target=self._servir, daemon=True)
        self.fio.start()

    def _servir(self):
        while True:
            try:
                conexao, _ = self.servidor.accept()
            except OSError:
                return
            with conexao:
                dados = b""
                while not dados.endswith(b"\n"):
                    pedaco = conexao.recv(65536)
                    if not pedaco:
                        break
                    dados += pedaco
                self.recebidos.append(json.loads(dados))
                conexao.sendall((json.dumps(self.resposta) + "\n").encode())

    def fechar(self):
        self.servidor.close()


def chamada(nome, argumentos, identificador=2):
    return {"jsonrpc": "2.0", "id": identificador, "method": "tools/call",
            "params": {"name": nome, "arguments": argumentos}}


class McpEstudioTest(unittest.TestCase):
    def test_initialize_e_lista_as_ferramentas(self):
        r = mcp_estudio.tratar({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                                "params": {"protocolVersion": "2025-03-26"}})
        self.assertEqual(r["result"]["protocolVersion"], "2025-03-26")
        self.assertEqual(r["result"]["capabilities"], {"tools": {}})
        self.assertEqual(r["result"]["serverInfo"]["name"], "flow-estudio")
        self.assertIsNone(mcp_estudio.tratar({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        lista = mcp_estudio.tratar({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})["result"]["tools"]
        nomes = {f["name"] for f in lista}
        self.assertEqual(nomes, {
            "propor_decisao", "abrir_pendencia", "registrar_material", "perguntar", "gravar_tela", "gravar_diagrama",
            "ler_material", "conhecimento", "demandas_parecidas", "ler_projeto", "chamar_especialista"})
        decisao = next(f for f in lista if f["name"] == "propor_decisao")
        self.assertEqual(decisao["inputSchema"]["properties"]["texto"]["maxLength"], 500)

    def test_campos_sao_os_do_flow(self):
        """Os nomes dos campos são os dos esquemas do Flow (ferramentas-da-sessao.ts e pedidoDeFerramentaSchema)."""
        campos = {n: (set(f["inputSchema"]["properties"]), set(f["inputSchema"]["required"]))
                  for n, f in mcp_estudio.FERRAMENTAS.items()}
        self.assertEqual(campos, {
            "propor_decisao": ({"texto", "substitui", "ref"}, {"texto"}),
            "abrir_pendencia": ({"texto", "bloqueia"}, {"texto"}),
            "registrar_material": ({"titulo", "tipo", "resumo", "ref"}, {"titulo", "tipo"}),
            "perguntar": ({"texto", "opcoes", "bloqueia"}, {"texto"}),
            "gravar_tela": ({"nome", "trilha", "formato", "arquivo", "resumo", "sobre"},
                            {"nome", "trilha", "arquivo", "resumo"}),
            "gravar_diagrama": ({"titulo", "arquivo", "resumo"}, {"titulo", "arquivo"}),
            "ler_material": ({"caminhos"}, {"caminhos"}),
            "conhecimento": ({"consulta"}, {"consulta"}),
            "demandas_parecidas": ({"consulta"}, {"consulta"}),
            "ler_projeto": ({"projetoId", "caminhos"}, {"projetoId"}),
            "chamar_especialista": ({"papel", "pergunta"}, {"papel", "pergunta"}),
        })
        item = mcp_estudio.FERRAMENTAS["ler_material"]["inputSchema"]["properties"]["caminhos"]["items"]
        self.assertEqual(set(item["properties"]), {"pacoteId", "caminho", "secao"})
        self.assertEqual(mcp_estudio.FERRAMENTAS["chamar_especialista"]["inputSchema"]["properties"]["papel"]["enum"],
                         ["seguranca", "dados", "interface", "segunda_opiniao"])

    def test_ler_projeto_nao_promete_ler_arquivos(self):
        descricao = mcp_estudio.FERRAMENTAS["ler_projeto"]["description"]
        self.assertIn("não lê", descricao)
        self.assertNotIn("até 5 arquivos", descricao)
        prompt = (pathlib.Path(mcp_estudio.__file__).parent / "prompts" / "parceiro-sessao.md").read_text()
        self.assertNotIn("leia com `ler_projeto`", prompt)
        self.assertNotIn("e até 5 arquivos", prompt)

    def test_call_repassa_ao_socket_e_devolve_o_resultado(self):
        falso = SocketFalso({"resultado": {"id": "d1"}})
        self.addCleanup(falso.fechar)
        r = mcp_estudio.tratar(chamada("propor_decisao", {"texto": "x"}), falso.caminho)
        self.assertEqual(falso.recebidos, [{"nome": "propor_decisao", "entrada": {"texto": "x"}}])
        self.assertNotIn("isError", r["result"])
        self.assertEqual(json.loads(r["result"]["content"][0]["text"]), {"id": "d1"})

    def test_erro_do_flow_vira_isError(self):
        falso = SocketFalso({"erro": "texto vazio"})
        self.addCleanup(falso.fechar)
        r = mcp_estudio.tratar(chamada("abrir_pendencia", {"texto": ""}), falso.caminho)
        self.assertTrue(r["result"]["isError"])
        self.assertEqual(json.loads(r["result"]["content"][0]["text"]), {"erro": "texto vazio"})

    def test_ferramenta_desconhecida_vira_erro_sem_ir_ao_socket(self):
        falso = SocketFalso({"resultado": 1})
        self.addCleanup(falso.fechar)
        r = mcp_estudio.tratar(chamada("apagar_tudo", {}), falso.caminho)
        self.assertTrue(r["result"]["isError"])
        self.assertEqual(falso.recebidos, [])

    def test_socket_fora_vira_erro_legivel(self):
        r = mcp_estudio.tratar(chamada("perguntar", {"texto": "?"}), "/nao/existe.sock")
        self.assertTrue(r["result"]["isError"])
        self.assertIn("não responderam", r["result"]["content"][0]["text"])

    def test_servir_le_linhas_e_ignora_notificacoes(self):
        import io

        entrada = io.StringIO(json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n"
                              + json.dumps({"jsonrpc": "2.0", "id": 7, "method": "ping"}) + "\nlixo\n")
        saida = io.StringIO()
        mcp_estudio.servir(entrada, saida)
        linhas = [json.loads(x) for x in saida.getvalue().splitlines()]
        self.assertEqual(linhas[0]["id"], 7)
        self.assertEqual(linhas[1]["error"]["code"], -32700)


if __name__ == "__main__":
    unittest.main()
