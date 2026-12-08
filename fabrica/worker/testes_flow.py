import json
import unittest

import flow


class TransporteFalso:
    def __init__(self, respostas):
        self.respostas = list(respostas)
        self.chamadas = []
        self.prazos = []
        self.brutos = []

    def __call__(self, metodo, url, headers, corpo, timeout=None):
        self.prazos.append(timeout)
        self.brutos.append(corpo)
        self.chamadas.append((metodo, url, headers, json.loads(corpo) if corpo else None))
        r = self.respostas.pop(0)
        if isinstance(r, Exception):
            raise r
        status, dados = r
        return status, {}, json.dumps(dados).encode()


def cliente(*respostas):
    t = TransporteFalso(respostas)
    return flow.ClienteFlow("http://flow.local/", "fw_abc", transporte=t), t


IDEIA = "33333333-3333-4333-8333-333333333333"


class SessaoDoAtendenteTest(unittest.TestCase):
    def test_proximas_manda_as_abertas_e_as_contas_com_prazo_de_35s(self):
        c, t = cliente((200, {"mensagens": [], "fechar": [], "parar": []}))
        self.assertEqual(c.proximas_da_sessao([IDEIA], "fabrica"), {"mensagens": [], "fechar": [], "parar": []})
        metodo, url, headers, corpo = t.chamadas[0]
        self.assertEqual((metodo, url), ("POST", "http://flow.local/api/estudio/atendente/proximas"))
        self.assertEqual(corpo, {"abertas": [IDEIA]})
        self.assertEqual(headers["X-Fabrica-Contas"], "fabrica")
        self.assertEqual(t.prazos, [35])

    def test_proximas_manda_esperando_e_inicio_so_quando_ha(self):
        c, t = cliente((200, {}), (200, {}))
        c.proximas_da_sessao([IDEIA], None, esperando=[IDEIA], inicio=True)
        c.proximas_da_sessao([], None, esperando=[], inicio=False)
        self.assertEqual(t.chamadas[0][3], {"abertas": [IDEIA], "esperando": [IDEIA], "inicio": True})
        self.assertEqual(t.chamadas[1][3], {"abertas": []})

    def test_rotas_da_sessao_mandam_utf8_e_o_tamanho_confere(self):
        c, t = cliente((200, {"resultado": {}}))
        entrada = {"html": "<p>ação \"x\"</p>"}
        c.ferramenta_da_sessao(IDEIA, "gravar_tela", entrada)
        self.assertIn("ação".encode(), t.brutos[0])
        corpo = {"ideiaId": IDEIA, "nome": "gravar_tela", "entrada": entrada}
        self.assertEqual(flow.tamanho_do_corpo(corpo), len(t.brutos[0]))

    def test_eventos_ferramenta_e_fechar(self):
        c, t = cliente((200, {"parar": True}), (200, {"resultado": {"id": "d1"}}), (200, {"mensagemId": "m1", "continuar": False}))
        self.assertTrue(c.eventos_da_sessao(IDEIA, [{"tipo": "texto"}]))
        self.assertEqual(c.ferramenta_da_sessao(IDEIA, "propor_decisao", {"texto": "x"}), {"resultado": {"id": "d1"}})
        self.assertEqual(c.fechar_resposta(IDEIA, {"texto": "oi", "sessaoClaude": "s", "conta": "fabrica", "modelo": "m"}),
                         {"mensagemId": "m1", "continuar": False})
        self.assertEqual([x[1].rsplit("/", 1)[1] for x in t.chamadas], ["eventos", "ferramentas", "fechar"])
        self.assertEqual(t.chamadas[0][3], {"ideiaId": IDEIA, "eventos": [{"tipo": "texto"}]})
        self.assertEqual(t.chamadas[1][3], {"ideiaId": IDEIA, "nome": "propor_decisao", "entrada": {"texto": "x"}})
        self.assertEqual(t.chamadas[2][3], {"ideiaId": IDEIA, "texto": "oi", "sessaoClaude": "s", "conta": "fabrica", "modelo": "m"})
        self.assertEqual(t.prazos, [None, None, None])
        self.assertEqual(t.chamadas[0][2]["Authorization"], "Bearer fw_abc")

    def test_409_vira_ideia_fechada_e_5xx_indisponivel(self):
        c, _ = cliente((409, {}), (409, {}), (409, {}), (409, {}), (503, {}))
        with self.assertRaises(flow.IdeiaFechada):
            c.proximas_da_sessao([IDEIA], None)
        with self.assertRaises(flow.IdeiaFechada):
            c.eventos_da_sessao(IDEIA, [])
        with self.assertRaises(flow.IdeiaFechada):
            c.ferramenta_da_sessao(IDEIA, "perguntar", {})
        with self.assertRaises(flow.IdeiaFechada):
            c.fechar_resposta(IDEIA, {"texto": "x"})
        with self.assertRaises(flow.FlowIndisponivel):
            c.eventos_da_sessao(IDEIA, [])

    def test_config_le_as_duas_variaveis_do_atendente(self):
        import config

        env = {"FABRICA_FLOW_URL": "http://f", "FABRICA_WORKER_TOKEN_ARQUIVO": __file__,
               "FABRICA_GITHUB_TOKEN_ARQUIVO": __file__}
        padrao = config.do_ambiente(env)
        self.assertEqual((padrao.atendente_sessoes, padrao.atendente_ociosidade_s), (3, 1200))
        c = config.do_ambiente({**env, "FABRICA_ATENDENTE_SESSOES": "2", "FABRICA_ATENDENTE_OCIOSIDADE_S": "60"})
        self.assertEqual((c.atendente_sessoes, c.atendente_ociosidade_s), (2, 60))


class ClienteFlowTest(unittest.TestCase):
    def test_pedir_tarefa_manda_token_e_devolve_a_tarefa(self):
        c, t = cliente((200, {"tarefa": {"execucaoId": "e1"}}))
        self.assertEqual(c.pedir_tarefa(), {"execucaoId": "e1"})
        metodo, url, headers, corpo = t.chamadas[0]
        self.assertEqual((metodo, url), ("POST", "http://flow.local/api/fabrica/operacao/tarefas"))
        self.assertEqual(headers["Authorization"], "Bearer fw_abc")
        # `estudio`: o worker roda o turno de conversa do Estúdio
        self.assertEqual(headers["X-Fabrica-Capacidades"], "planejamento,estudio")
        self.assertNotIn("X-Fabrica-Toolkit", headers)

    def test_worker_so_estudio_declara_so_a_conversa(self):
        t = TransporteFalso([(200, {"tarefa": None})])
        c = flow.ClienteFlow("http://flow.local/", "fw_abc", transporte=t, so_estudio=True)
        c.pedir_tarefa(teste="teste=dono/repo")
        self.assertEqual(t.chamadas[0][2]["X-Fabrica-Capacidades"], "estudio,so-estudio")

    def test_worker_de_aparelho_manda_o_token_com_a_vaga_e_o_isolamento(self):
        t = TransporteFalso([(200, {"tarefa": None}), (200, {"resultado": "renovado"})])
        c = flow.ClienteFlow("http://flow.local/", "fa_abc", transporte=t, vaga=2, isolamento="caixa")
        c.pedir_tarefa(contas="fabrica")
        c.sinal("e1", 1)
        self.assertEqual(t.chamadas[0][2]["Authorization"], "Bearer fa_abc.2")
        self.assertEqual(t.chamadas[0][2]["X-Fabrica-Isolamento"], "caixa")
        self.assertEqual(t.chamadas[1][2]["Authorization"], "Bearer fa_abc.2")

    def test_worker_antigo_nao_manda_o_isolamento(self):
        c, t = cliente((200, {"tarefa": None}))
        c.pedir_tarefa()
        self.assertNotIn("X-Fabrica-Isolamento", t.chamadas[0][2])

    def test_pedir_tarefa_manda_o_toolkit_conferido(self):
        c, t = cliente((200, {"tarefa": None}))
        c.pedir_tarefa("verificador:docker")
        self.assertEqual(t.chamadas[0][2]["X-Fabrica-Toolkit"], "verificador:docker")

    def test_pedir_tarefa_declara_as_contas(self):
        c, t = cliente((200, {"tarefa": None}), (200, {"tarefa": None}), (200, {"tarefa": None}))
        c.pedir_tarefa(contas="fabrica,fabrica-reserva")
        self.assertEqual(t.chamadas[0][2]["X-Fabrica-Contas"], "fabrica,fabrica-reserva")
        c.pedir_tarefa(contas="")
        self.assertEqual(t.chamadas[1][2]["X-Fabrica-Contas"], "")
        c.pedir_tarefa()
        self.assertNotIn("X-Fabrica-Contas", t.chamadas[2][2])

    def test_pedido_de_tarefa_leva_contas_com_login_vencido(self):
        c, t = cliente((200, {"tarefa": None}), (200, {"tarefa": None}))
        c.pedir_tarefa(login_vencido="fabrica-reserva,fabrica")
        self.assertEqual(t.chamadas[0][2]["X-Fabrica-Login-Vencido"], "fabrica-reserva,fabrica")
        c.pedir_tarefa(login_vencido="")
        self.assertNotIn("X-Fabrica-Login-Vencido", t.chamadas[1][2])

    def test_sem_tarefa_devolve_none(self):
        c, _ = cliente((200, {"tarefa": None}))
        self.assertIsNone(c.pedir_tarefa())

    def test_sinal_renovado_e_obsoleto(self):
        c, t = cliente((200, {"resultado": "renovado"}), (409, {"resultado": "obsoleto"}))
        self.assertEqual(c.sinal("e1", 2), "renovado")
        self.assertEqual(c.sinal("e1", 2), "obsoleto")
        self.assertEqual(t.chamadas[0][1], "http://flow.local/api/fabrica/operacao/execucoes/e1/sinal")
        self.assertEqual(t.chamadas[0][3], {"geracao": 2})

    def test_resultado_aplicado_repetido_conflito(self):
        envio = {"idExterno": "r1", "geracao": 1, "resultado": {"tipo": "sem_pr"}}
        c, t = cliente(
            (200, {"resultado": "aplicado"}), (200, {"resultado": "repetido"}), (409, {"resultado": "conflito"})
        )
        self.assertEqual(c.enviar_resultado("e1", envio), "aplicado")
        self.assertEqual(c.enviar_resultado("e1", envio), "repetido")
        self.assertEqual(c.enviar_resultado("e1", envio), "conflito")
        self.assertEqual(t.chamadas[0][3], envio)

    def test_resultado_recusado_pelo_flow_e_definitivo(self):
        for status in (404, 413, 422):
            with self.subTest(status=status):
                c, _ = cliente((status, {"erro": "x"}))
                with self.assertRaises(flow.ResultadoRecusado):
                    c.enviar_resultado("e1", {"idExterno": "r1"})
        for r in ((401, {}), (429, {}), (408, {}), (503, {})):
            with self.subTest(r=r):
                c, _ = cliente(r)
                with self.assertRaises(flow.FlowIndisponivel):
                    c.enviar_resultado("e1", {"idExterno": "r1"})

    def test_rede_5xx_401_e_corpo_invalido_viram_flow_indisponivel(self):
        for r in (OSError("rede"), (500, {"erro": "x"}), (401, {"erro": "x"}), (422, {"erro": "x"})):
            with self.subTest(r=r):
                c, _ = cliente(r)
                with self.assertRaises(flow.FlowIndisponivel):
                    c.pedir_tarefa()

    def test_token_nunca_aparece_na_mensagem_de_erro(self):
        c, _ = cliente(OSError("Bearer fw_abc falhou"))
        with self.assertRaises(flow.FlowIndisponivel) as ctx:
            c.pedir_tarefa()
        self.assertNotIn("fw_abc", str(ctx.exception))



class TelasDaExecucaoTest(unittest.TestCase):
    V = "33333333-aaaa-4bbb-8ccc-000000000003"

    def transporte(self, status, bruto):
        chamadas = []

        def t(metodo, url, headers, corpo):
            chamadas.append((metodo, url, headers, corpo))
            if isinstance(bruto, Exception):
                raise bruto
            return status, {}, bruto
        return t, chamadas

    def test_baixa_o_html_da_tela_com_o_token(self):
        t, chamadas = self.transporte(200, "<main>Horários</main>".encode())
        c = flow.ClienteFlow("http://flow.local/", "fw_abc", transporte=t)
        self.assertEqual(c.tela_da_execucao("e1", self.V), "<main>Horários</main>")
        metodo, url, headers, corpo = chamadas[0]
        self.assertEqual((metodo, url), ("GET", f"http://flow.local/api/fabrica/operacao/execucoes/e1/telas/{self.V}"))
        self.assertEqual(headers["Authorization"], "Bearer fw_abc")
        self.assertIsNone(corpo)

    def test_fora_do_limite_status_ruim_ou_nao_utf8_vira_indisponivel(self):
        for status, bruto in (
            (404, b"{}"),
            (500, b"{}"),
            (200, b"x" * (flow.LIMITE_DA_TELA + 1)),
            (200, b"\xff\xfe"),
            (200, OSError("Bearer fw_abc caiu")),
        ):
            with self.subTest(status=status):
                t, _ = self.transporte(status, bruto)
                c = flow.ClienteFlow("http://flow.local/", "fw_abc", transporte=t)
                with self.assertRaises(flow.FlowIndisponivel) as ctx:
                    c.tela_da_execucao("e1", self.V)
                self.assertNotIn("fw_abc", str(ctx.exception))

    def test_id_de_versao_fora_do_formato_nao_vira_caminho(self):
        t, chamadas = self.transporte(200, b"x")
        c = flow.ClienteFlow("http://flow.local/", "fw_abc", transporte=t)
        with self.assertRaises(flow.FlowIndisponivel):
            c.tela_da_execucao("e1", "../../tarefas")
        self.assertEqual(chamadas, [])


class BuscasTest(unittest.TestCase):
    def test_buscar_faz_get_e_devolve_a_busca_ou_none(self):
        c, t = cliente((200, {"busca": {"id": "b1", "pergunta": "p", "fichas": [], "candidatas": 10}}), (200, {"busca": None}))
        self.assertEqual(c.buscar_busca()["id"], "b1")
        self.assertIsNone(c.buscar_busca())
        metodo, url, headers, _ = t.chamadas[0]
        self.assertEqual((metodo, url), ("GET", "http://flow.local/api/fabrica/buscas"))
        self.assertEqual(headers["Authorization"], "Bearer fw_abc")

    def test_textos_da_busca_manda_os_ids(self):
        c, t = cliente((200, {"demandas": [{"id": "d1", "titulo": "T", "texto": "x"}]}))
        self.assertEqual(c.textos_da_busca("b1", ["d1", "d2"]), [{"id": "d1", "titulo": "T", "texto": "x"}])
        self.assertEqual(t.chamadas[0][1], "http://flow.local/api/fabrica/buscas/b1/demandas?ids=d1,d2")

    def test_responder_busca_classifica_o_codigo(self):
        c, _ = cliente((201, {}), (200, {}), (422, {}), (410, {}))
        self.assertEqual(c.responder_busca("b1", {"id": "r"}), "aplicado")
        self.assertEqual(c.responder_busca("b1", {"id": "r"}), "repetido")
        self.assertEqual(c.responder_busca("b1", {"id": "r"}), "recusado")
        self.assertEqual(c.responder_busca("b1", {"id": "r"}), "encerrada")

    def test_responder_busca_com_flow_fora_e_transitorio(self):
        c, _ = cliente((503, {}))
        with self.assertRaises(flow.FlowIndisponivel):
            c.responder_busca("b1", {"id": "r"})

    # ------------------------------------------------------------ ferramentas do Estúdio (E5)

    def test_usar_ferramenta_200_devolve_o_corpo(self):
        c, t = cliente((200, {"ferramenta": "conhecimento", "itens": [], "trechos": []}))
        pedido = {"ferramenta": "conhecimento", "consulta": "retorno"}
        self.assertEqual(c.usar_ferramenta("t1", pedido)["ferramenta"], "conhecimento")
        metodo, url, headers, corpo = t.chamadas[0]
        self.assertEqual((metodo, url), ("POST", "http://flow.local/api/estudio/worker/turnos/t1/ferramentas"))
        self.assertEqual(corpo, pedido)
        self.assertEqual(headers["Authorization"], "Bearer fw_abc")

    def test_usar_ferramenta_403_e_429_viram_negado(self):
        c, _ = cliente((403, {"erro": "Fora do escopo."}), (429, {"erro": "Limite."}), (422, {"erro": "Corpo inválido."}))
        self.assertEqual(c.usar_ferramenta("t1", {}), {"negado": "Fora do escopo."})
        self.assertEqual(c.usar_ferramenta("t1", {}), {"negado": "Limite."})
        self.assertEqual(c.usar_ferramenta("t1", {}), {"negado": "Corpo inválido."})

    def test_usar_ferramenta_409_e_turno_obsoleto(self):
        c, _ = cliente((409, {"resultado": "obsoleto"}))
        with self.assertRaises(flow.TurnoObsoleto):
            c.usar_ferramenta("t1", {})

    def test_usar_ferramenta_500_e_flow_indisponivel(self):
        c, _ = cliente((500, {"erro": "Falha interna."}), (200, ["lista"]))
        with self.assertRaises(flow.FlowIndisponivel):
            c.usar_ferramenta("t1", {})
        with self.assertRaises(flow.FlowIndisponivel):
            c.usar_ferramenta("t1", {})

    def test_confirmar_leitura_manda_os_caminhos_lidos_e_devolve_as_refs(self):
        c, t = cliente((200, {"refs": ["projeto:p:LEIA.md"]}), (403, {"erro": "Leitura não pedida."}))
        self.assertEqual(c.confirmar_leitura("t1", "p", ["LEIA.md"]), ["projeto:p:LEIA.md"])
        _, url, _, corpo = t.chamadas[0]
        self.assertEqual(url, "http://flow.local/api/estudio/worker/turnos/t1/ferramentas")
        self.assertEqual(corpo, {"leitura": {"projetoId": "p", "caminhos": ["LEIA.md"]}})
        self.assertEqual(c.confirmar_leitura("t1", "p", ["x"]), [])

    def test_confirmar_leitura_leva_o_tempo_da_leitura_no_worker(self):
        c, t = cliente((200, {"refs": []}))
        c.confirmar_leitura("t1", "p", [], ms=1234)
        _, _, _, corpo = t.chamadas[0]
        self.assertEqual(corpo, {"leitura": {"projetoId": "p", "caminhos": [], "ms": 1234}})

    def test_confirmar_leitura_409_e_turno_obsoleto(self):
        c, _ = cliente((409, {"resultado": "obsoleto"}))
        with self.assertRaises(flow.TurnoObsoleto):
            c.confirmar_leitura("t1", "p", ["LEIA.md"])


if __name__ == "__main__":
    unittest.main()
