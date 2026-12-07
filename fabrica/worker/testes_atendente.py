import json
import pathlib
import shutil
import tempfile
import threading
import time
import unittest
from unittest import mock

import atendente
import config as config_
import flow as flow_

FALSO = str(pathlib.Path(__file__).resolve().parent / "claude_falso.py")
IDEIAS = [f"{i}{i}{i}{i}{i}{i}{i}{i}-aaaa-4bbb-8ccc-00000000000{i}" for i in range(1, 6)]
A = IDEIAS[0]


def abertura(sessao=None, liberadas=("diagramas_e_telas",), web=False):
    return {"sessaoClaude": sessao, "conta": "fabrica", "modelo": "opus", "orcamentoUsd": None,
            "autonomia": "assistido", "web": web,
            "pacote": {"ideia": {"titulo": "Núcleo"}, "ferramentas": {"liberadas": list(liberadas), "web": web},
                       "mensagens": [{"autor": "dono", "texto": "primeira"}]}}


def msg(ideia, texto, abrir=None, n=[0]):
    n[0] += 1
    return {"ideiaId": ideia, "mensagemId": f"m{n[0]}", "texto": texto, "abrir": abrir}


class FlowFalso:
    def __init__(self):
        self.lotes = []  # respostas de `proximas`, na ordem
        self.abertas = []
        self.eventos = {}
        self.ferramentas = []
        self.fechadas = []
        self.continuar = []  # `continuar` das próximas respostas fechadas
        self.parar = False
        self.fechada = set()  # ideias que respondem 409
        self.pedidos = []  # o corpo de cada `proximas` (esperando, inicio)
        self.fora = 0  # quantas `proximas` seguintes respondem Flow fora
        self.lento = 0.0  # espera de cada `fechar`
        self.trava = threading.Lock()

    def proximas_da_sessao(self, abertas, contas=None, esperando=None, inicio=False):
        self.abertas.append(list(abertas))
        self.pedidos.append({"esperando": list(esperando or []), "inicio": inicio})
        if self.fora:
            self.fora -= 1
            raise flow_.FlowIndisponivel("fora")
        with self.trava:
            if self.lotes:
                return self.lotes.pop(0)
        time.sleep(0.02)
        return {"mensagens": [], "fechar": [], "parar": []}

    def eventos_da_sessao(self, ideia, eventos):
        if ideia in self.fechada:
            raise flow_.IdeiaFechada("409")
        with self.trava:
            self.eventos.setdefault(ideia, []).extend(eventos)
            parar, self.parar = self.parar, False
        return parar

    def ferramenta_da_sessao(self, ideia, nome, entrada):
        if ideia in self.fechada:
            raise flow_.IdeiaFechada("409")
        self.ferramentas.append((ideia, nome, entrada))
        return {"resultado": {"telaId": "t1", "versao": 1}}

    def fechar_resposta(self, ideia, envio):
        if ideia in self.fechada:
            raise flow_.IdeiaFechada("409")
        time.sleep(self.lento)
        with self.trava:
            self.fechadas.append((ideia, envio))
            continuar = self.continuar.pop(0) if self.continuar else False
        return {"mensagemId": f"r{len(self.fechadas)}", "continuar": continuar}

    def de(self, ideia):
        return [e for i, e in self.fechadas if i == ideia]


def esperar(condicao, prazo=10.0):
    fim = time.monotonic() + prazo
    while time.monotonic() < fim:
        if condicao():
            return True
        time.sleep(0.02)
    return False


class AtendenteTest(unittest.TestCase):
    def setUp(self):
        # o caminho do socket Unix tem limite (~104 bytes no macOS): pasta curta
        self.raiz = pathlib.Path(tempfile.mkdtemp(dir="/tmp"))
        self.flow = FlowFalso()
        contas = {"fabrica": config_.Conta("fabrica", "claude", FALSO, ("opus",))}
        self.atendente = atendente.Atendente(self.flow, contas, self.raiz, "sonnet", ociosidade_s=60)
        self.addCleanup(shutil.rmtree, self.raiz, True)
        self.addCleanup(self.atendente.encerrar_tudo)

    def volta(self, *mensagens, fechar=(), parar=()):
        self.flow.lotes.append({"mensagens": list(mensagens), "fechar": list(fechar), "parar": list(parar)})
        self.atendente.volta()

    def chamadas(self, ideia=A):
        caminho = self.raiz / "estudio" / ideia / "_chamadas.jsonl"
        return [json.loads(l) for l in caminho.read_text().splitlines()] if caminho.exists() else []

    def respostas(self, n, ideia=A, prazo=10.0):
        self.assertTrue(esperar(lambda: len(self.flow.de(ideia)) >= n, prazo), self.flow.fechadas)
        return self.flow.de(ideia)

    def test_primeira_mensagem_abre_e_fecha_a_resposta_com_a_sessao(self):
        self.volta(msg(A, "primeira", abertura()))
        [r] = self.respostas(1)
        self.assertEqual(r["texto"], "eco: primeira")
        self.assertEqual(r["sessaoClaude"], "sessao-falsa-1")
        self.assertEqual((r["conta"], r["modelo"]), ("fabrica", "opus"))
        self.assertEqual(r["custoUsd"], 0.01)
        self.assertEqual(r["tokens"], 16)
        self.assertNotIn("erro", r)
        # o pacote foi gravado e o comando é o da sessão: stream-json nos dois sentidos, isolado, sem shell
        pacote = json.loads((self.raiz / "estudio" / A / "_ESTUDIO_TURNO.json").read_text())
        self.assertEqual(pacote["ideia"]["titulo"], "Núcleo")
        [args] = self.chamadas()
        for opcao in ("--input-format", "--include-partial-messages", "--append-system-prompt", "--strict-mcp-config"):
            self.assertIn(opcao, args)
        self.assertEqual(args[args.index("--output-format") + 1], "stream-json")
        self.assertEqual(args[args.index("--permission-mode") + 1], "dontAsk")
        self.assertNotIn("-p", args)
        self.assertNotIn("--resume", args)
        self.assertIn("Bash", args[args.index("--disallowedTools"):])
        self.assertIn("Write(./saida/**)", args)
        self.assertIn("mcp__flow-estudio__gravar_tela", args)
        servidores = json.loads(args[args.index("--mcp-config") + 1])["mcpServers"]
        self.assertEqual(list(servidores), ["flow-estudio"])
        # o MCP só conhece o socket: nenhum token no comando
        self.assertNotIn("token", json.dumps(args).lower())
        # a tela ao vivo recebeu o texto em trechos
        self.assertTrue(esperar(lambda: any(e.get("tipo") == "texto" for e in self.flow.eventos.get(A, []))))
        texto = "".join(e["trecho"] for e in self.flow.eventos[A] if e["tipo"] == "texto")
        self.assertEqual(texto, "eco: primeira")

    def test_abertura_manda_so_a_mensagem_mais_nova(self):
        self.volta(msg(A, "antiga", abertura()), msg(A, "nova"))
        [r] = self.respostas(1)
        self.assertEqual(r["texto"], "eco: nova")

    def test_segunda_mensagem_usa_o_mesmo_processo(self):
        self.volta(msg(A, "um", abertura()))
        self.respostas(1)
        self.volta(msg(A, "dois"))
        r = self.respostas(2)
        self.assertEqual(r[1]["texto"], "eco: dois")
        self.assertEqual(len(self.chamadas()), 1)
        # o custo é o desta resposta, não a soma do processo
        self.assertEqual(r[1]["custoUsd"], 0.01)
        self.assertIn(A, self.flow.abertas[-1])

    def test_mensagem_no_meio_entra_na_mesma_sessao(self):
        self.volta(msg(A, "trava aqui", abertura()))
        self.assertTrue(esperar(lambda: self.atendente.sessoes[A].ocupada))
        self.volta(msg(A, "e mais isto"))
        [r] = self.respostas(1)
        self.assertIn("trabalhando", r["texto"])
        self.assertIn("e vi: e mais isto", r["texto"])
        self.assertEqual(len(self.chamadas()), 1)

    def test_parar_interrompe(self):
        self.volta(msg(A, "trava aqui", abertura()))
        self.assertTrue(esperar(lambda: any(e.get("tipo") == "texto" for e in self.flow.eventos.get(A, []))))
        self.volta(parar=[A])
        [r] = self.respostas(1)
        self.assertEqual(r["texto"], "trabalhando")
        self.assertNotIn("erro", r)
        # a sessão continua aberta: a próxima mensagem vai ao mesmo processo
        self.volta(msg(A, "depois"))
        self.assertEqual(self.respostas(2)[1]["texto"], "eco: depois")
        self.assertEqual(len(self.chamadas()), 1)

    def test_parar_pelos_eventos_tambem_interrompe(self):
        self.volta(msg(A, "trava aqui", abertura()))
        self.assertTrue(esperar(lambda: self.atendente.sessoes[A].ocupada))
        self.flow.parar = True
        [r] = self.respostas(1)
        self.assertEqual(r["texto"], "trabalhando")

    def test_parada_nao_continua_mesmo_com_continuar(self):
        self.flow.continuar = [True]
        self.volta(msg(A, "trava aqui", abertura()))
        self.assertTrue(esperar(lambda: self.atendente.sessoes[A].ocupada))
        self.volta(parar=[A])
        self.respostas(1)
        time.sleep(0.5)
        self.assertEqual(len(self.flow.de(A)), 1)

    def test_fechar_encerra_o_processo(self):
        self.volta(msg(A, "um", abertura()))
        self.respostas(1)
        sessao = self.atendente.sessoes[A]
        self.volta(fechar=[A])
        self.assertTrue(sessao.fechada)
        self.assertIsNotNone(sessao._proc.poll())
        self.assertNotIn(A, self.atendente.abertas())
        self.assertFalse((self.raiz / "estudio" / A / "ferramentas.sock").exists())

    def test_quarta_ideia_espera_vaga(self):
        for ideia in IDEIAS[:4]:
            self.volta(msg(ideia, f"oi {ideia[:4]}", abertura()))
        for ideia in IDEIAS[:3]:
            self.respostas(1, ideia)
        self.assertEqual(len(self.atendente.sessoes), 3)
        self.assertEqual(self.chamadas(IDEIAS[3]), [])
        # a que espera conta como aberta: o Flow não manda outra abertura para ela
        self.assertIn(IDEIAS[3], self.atendente.abertas())
        self.volta(msg(IDEIAS[3], "mais uma"))
        self.volta(fechar=[IDEIAS[0]])
        r = self.respostas(2, IDEIAS[3])
        self.assertEqual([x["texto"] for x in r], ["eco: oi 4444", "eco: mais uma"])
        self.assertEqual(len(self.chamadas(IDEIAS[3])), 1)

    def test_ociosidade_fecha_e_a_proxima_reabre_com_resume(self):
        self.atendente.ociosidade_s = 0.3
        self.volta(msg(A, "um", abertura()))
        self.respostas(1)
        sessao = self.atendente.sessoes[A]
        time.sleep(0.4)
        self.atendente.volta()
        self.assertTrue(sessao.fechada)
        self.assertNotIn(A, self.atendente.abertas())
        self.atendente.ociosidade_s = 60
        self.volta(msg(A, "dois", abertura(sessao="sessao-falsa-1")))
        self.assertEqual(self.respostas(2)[1]["texto"], "eco: dois")
        primeira, segunda = self.chamadas()
        self.assertNotIn("--resume", primeira)
        self.assertEqual(segunda[segunda.index("--resume") + 1], "sessao-falsa-1")

    def test_queda_reabre_uma_vez_e_depois_fecha_com_erro(self):
        self.volta(msg(A, "cai agora", abertura()))
        # a primeira queda reabre com --resume e manda continuar; a retomada responde
        [r] = self.respostas(1)
        self.assertEqual(r["texto"], "comecei\n\nretomei")
        self.assertNotIn("erro", r)
        _, segunda = self.chamadas()
        self.assertEqual(segunda[segunda.index("--resume") + 1], "sessao-falsa-1")
        # caindo de novo na retomada, a resposta fecha com erro e o texto parcial
        (self.raiz / "estudio" / A / "_cai_sempre").write_text("")
        self.volta(msg(A, "cai agora"))
        r = self.respostas(2)[1]
        self.assertIn("caiu duas vezes", r["erro"])
        self.assertEqual(r["texto"], "comecei")
        self.assertEqual(len(self.chamadas()), 3)
        self.assertTrue(esperar(lambda: self.atendente.sessoes[A].fechada))

    def test_continuar_manda_o_continue(self):
        self.flow.continuar = [True]
        self.volta(msg(A, "um", abertura()))
        r = self.respostas(2)
        self.assertEqual(r[1]["texto"], f"eco: {atendente.TEXTO_DO_CONTINUE}")
        time.sleep(0.3)
        self.assertEqual(len(self.flow.de(A)), 2)

    def test_gravar_tela_le_o_arquivo_e_manda_o_html(self):
        self.volta(msg(A, "um", abertura()))
        self.respostas(1)
        telas = self.raiz / "estudio" / A / "saida" / "telas"
        (telas / "inicio.html").write_text("<h1>Início</h1>")
        entrada = {"nome": "Início", "trilha": "Dono", "arquivo": "saida/telas/inicio.html", "resumo": "A primeira"}
        self.volta(msg(A, "ferramenta: gravar_tela " + json.dumps(entrada)))
        r = self.respostas(2)[1]
        self.assertIn('"telaId": "t1"', r["texto"])
        [(ideia, nome, enviada)] = self.flow.ferramentas
        self.assertEqual((ideia, nome), (A, "gravar_tela"))
        self.assertEqual(enviada, {"nome": "Início", "trilha": "Dono", "resumo": "A primeira",
                                   "html": "<h1>Início</h1>"})

    def test_gravar_tela_recusa_atalho_e_arquivo_fora_do_padrao(self):
        self.volta(msg(A, "um", abertura()))
        self.respostas(1)
        telas = self.raiz / "estudio" / A / "saida" / "telas"
        (telas / "atalho.html").symlink_to(self.raiz / "estudio" / A / "_ESTUDIO_TURNO.json")
        sessao = self.atendente.sessoes[A]
        for arquivo in ("saida/telas/atalho.html", "../x.html", "saida/telas/Grande.html", "saida/telas/falta.html"):
            with self.subTest(arquivo=arquivo):
                r = sessao.tratar_ferramenta("gravar_tela", {"nome": "x", "trilha": "t", "arquivo": arquivo,
                                                             "resumo": "r"})
                self.assertIn("erro", r)
        (telas / "grande.html").write_text("a" * (atendente.estudio.LIMITE_DO_DESENHO + 1))
        self.assertIn("erro", sessao.tratar_ferramenta("gravar_tela", {"arquivo": "saida/telas/grande.html"}))
        self.assertIn("erro", sessao.tratar_ferramenta("apagar_tudo", {}))
        self.assertEqual(self.flow.ferramentas, [])
        # o caminho dentro da caixa também vale
        (telas / "ok.html").write_text("<p>ok</p>")
        r = sessao.tratar_ferramenta("gravar_tela", {"nome": "x", "arquivo": "/run/estudio/saida/telas/ok.html"})
        self.assertEqual(r, {"resultado": {"telaId": "t1", "versao": 1}})

    def test_login_vencido_vira_erro_da_conta(self):
        self.volta(msg(A, "login vencido", abertura()))
        [r] = self.respostas(1)
        self.assertEqual(r["erro"], "o login da conta fabrica venceu")
        self.assertTrue(esperar(lambda: self.atendente.sessoes[A].fechada))
        self.assertEqual(self.atendente.contas_declaradas(), "")

    def test_sem_login_tambem_vira_erro_da_conta(self):
        sessao = atendente.SessaoDaIdeia(A, abertura(), self.atendente.contas["fabrica"], "opus", self.flow,
                                         self.raiz / "estudio" / A)
        sessao._resultado({"type": "result", "subtype": "success", "is_error": True,
                           "result": "Not logged in · Please run /login", "session_id": "s"})
        self.assertEqual(self.flow.de(A)[0]["erro"], "o login da conta fabrica venceu")

    def test_ideia_fechada_encerra_sem_gravar(self):
        self.volta(msg(A, "trava aqui", abertura()))
        self.assertTrue(esperar(lambda: self.atendente.sessoes[A].ocupada))
        sessao = self.atendente.sessoes[A]
        self.flow.fechada.add(A)
        self.assertTrue(esperar(lambda: sessao.fechada))
        self.assertIsNotNone(sessao._proc.poll())
        self.assertEqual(self.flow.fechadas, [])
        self.atendente.volta()
        self.assertNotIn(A, self.atendente.abertas())

    def test_sigterm_fecha_com_o_texto_parcial(self):
        self.volta(msg(A, "trava aqui", abertura()))
        self.assertTrue(esperar(lambda: any(e.get("tipo") == "texto" for e in self.flow.eventos.get(A, []))))
        self.atendente.encerrar_tudo()
        [r] = self.flow.de(A)
        self.assertEqual(r["texto"], "trabalhando")
        self.assertIn("reiniciado", r["erro"])
        self.assertIsNotNone(self.atendente.sessoes[A]._proc.poll())


class ComandoTest(unittest.TestCase):
    CAIXA = atendente.Caminhos(atendente.SOCKET_NA_CAIXA, atendente.MCP_NA_CAIXA, atendente.PYTHON_NA_CAIXA,
                               atendente.SAIDA_NA_CAIXA)

    def test_sem_desenhos_nao_escreve_e_sem_web_bloqueia_a_web(self):
        c = atendente.montar_comando("/opt/claude/claude-2", "opus", abertura(liberadas=()), self.CAIXA)
        permitidas = c[c.index("--allowedTools") + 1:]
        self.assertFalse([p for p in permitidas if p.startswith(("Write", "Edit"))])
        self.assertIn("WebSearch", c[c.index("--disallowedTools"):c.index("--permission-mode")])
        self.assertNotIn("--add-dir", c)

    def test_na_caixa_o_mcp_e_a_saida_ficam_em_run_estudio(self):
        c = atendente.montar_comando("/opt/claude/claude-2", "opus", abertura(), self.CAIXA, sessao="s-1")
        servidor = json.loads(c[c.index("--mcp-config") + 1])["mcpServers"]["flow-estudio"]
        self.assertEqual(servidor, {"command": "/usr/bin/python3", "args": ["-I", "-B", "/run/estudio/mcp_estudio.py"],
                                    "env": {"FLOW_ESTUDIO_SOCKET": "/run/estudio/ferramentas.sock"}})
        self.assertIn("Write(//run/estudio/saida/**)", c)
        self.assertEqual(c[c.index("--add-dir") + 1], "/run/estudio/saida")
        self.assertEqual(c[c.index("--resume") + 1], "s-1")

    def test_web_liberada_leva_o_navegador_com_o_flow(self):
        navegador = json.dumps({"mcpServers": {"playwright": {"command": "npx", "args": ["@playwright/mcp"]}}})
        c = atendente.montar_comando("claude", "opus", abertura(web=True), self.CAIXA, mcp_do_navegador=navegador)
        self.assertEqual(set(json.loads(c[c.index("--mcp-config") + 1])["mcpServers"]), {"playwright", "flow-estudio"})
        self.assertIn("WebSearch", c[c.index("--allowedTools"):])
        self.assertIn("mcp__playwright__browser_evaluate", c[c.index("--disallowedTools"):c.index("--permission-mode")])

    def test_na_caixa_monta_so_run_estudio(self):
        class Caixa:
            def __init__(self):
                self.pedidos = []

            def comando_da_sessao(self, ideia, comando, montagens):
                self.pedidos.append(montagens)
                return ["true"], "/"

        caixa = Caixa()
        raiz = pathlib.Path(tempfile.mkdtemp(dir="/tmp"))
        self.addCleanup(shutil.rmtree, raiz, True)
        conta = config_.Conta("fabrica", "claude", "/opt/claude/claude-2", ("opus",))
        sessao = atendente.SessaoDaIdeia(A, abertura(), conta, "opus", FlowFalso(), raiz / A, agente=caixa)
        self.addCleanup(sessao.descartar)
        (raiz / A).mkdir()
        (raiz / A / "_ESTUDIO_TURNO.json").write_text("{}")
        sessao.abrir()
        [montagens] = caixa.pedidos
        self.assertTrue(all(destino.startswith("/run/estudio/") for _, destino, _ in montagens))
        self.assertEqual({d: m for _, d, m in montagens}, {
            "/run/estudio/ferramentas.sock": "rw", "/run/estudio/saida": "rw",
            "/run/estudio/_ESTUDIO_TURNO.json": "ro", "/run/estudio/mcp_estudio.py": "ro",
        })
        self.assertEqual((raiz / A / "saida").stat().st_mode & 0o777, 0o777)


class RotuloTest(unittest.TestCase):
    def test_rotulos_legiveis(self):
        r = atendente.rotulo_do_passo
        self.assertEqual(r("Read", {"file_path": "/srv/x/_ESTUDIO_TURNO.json"}), ("Lendo _ESTUDIO_TURNO.json", False))
        self.assertEqual(r("Write", {"file_path": "saida/telas/nucleo.html"}), ("Desenhando a tela nucleo", False))
        self.assertEqual(r("mcp__flow-estudio__gravar_tela", {"nome": "Núcleo"}),
                         ("Publicando a tela Núcleo no Canvas", True))
        self.assertEqual(r("mcp__playwright__browser_navigate", {}), ("Usando o navegador", False))



class RevisaoFinalTest(AtendenteTest):
    """Os achados da revisão final: silêncio longo, entrega no máximo uma vez, sessão velha, orçamento e SIGTERM."""

    def eventos(self, ideia=A):
        with self.flow.trava:
            return list(self.flow.eventos.get(ideia, []))

    def test_c1_batida_mantem_a_resposta_viva_no_silencio(self):
        with mock.patch.object(atendente, "BATIDA_S", 0.3):
            self.volta(msg(A, "trava aqui", abertura()))
            self.assertTrue(esperar(lambda: any(e["tipo"] == "texto" for e in self.eventos())))
            antes = len([e for e in self.eventos() if e["tipo"] == "estado"])
            # o CLI não manda nada (desenhando um arquivo grande): o atendente manda o estado de novo
            self.assertTrue(esperar(lambda: len([e for e in self.eventos() if e["tipo"] == "estado"]) >= antes + 2,
                                    prazo=5))
        self.assertEqual(self.eventos()[-1], {"tipo": "estado", "rotulo": "Escrevendo…"})

    def test_c1_passo_comeca_no_inicio_da_ferramenta_com_o_caminho(self):
        self.volta(msg(A, "desenha devagar", abertura()))
        em_curso = {"tipo": "passo", "rotulo": "Desenhando a tela agenda", "estado": "em_curso"}
        # o conteúdo ainda está chegando (sem o evento `assistant`), e o passo já está na tela
        self.assertTrue(esperar(lambda: em_curso in self.eventos()), self.eventos())
        self.assertIn({"tipo": "estado", "rotulo": "Desenhando a tela agenda…"}, self.eventos())

    def test_c1_passo_do_trecho_nao_se_repete_no_assistant(self):
        self.volta(msg(A, "desenha", abertura()))
        self.respostas(1)
        self.assertTrue(esperar(lambda: any(e.get("estado") == "feito" for e in self.eventos())))
        passos = [e for e in self.eventos() if e["tipo"] == "passo"]
        self.assertEqual(passos, [{"tipo": "passo", "rotulo": "Desenhando a tela agenda", "estado": "em_curso"},
                                  {"tipo": "passo", "rotulo": "Desenhando a tela agenda", "estado": "feito"}])

    def test_i1_fechar_leva_as_mensagens_que_a_resposta_recebeu(self):
        antiga, nova = msg(A, "antiga", abertura()), msg(A, "nova")
        self.volta(antiga, nova)
        [r] = self.respostas(1)
        # o pacote já trazia as duas: a resposta cobre as duas
        self.assertEqual(r["mensagemIds"], [antiga["mensagemId"], nova["mensagemId"]])
        # a que chega no meio da resposta fica para a próxima (pode ainda estar na entrada do processo)
        trava, meio = msg(A, "trava aqui"), msg(A, "no meio")
        self.volta(trava)
        self.assertTrue(esperar(lambda: self.atendente.sessoes[A].ocupada))
        self.volta(meio)
        self.assertEqual(self.respostas(2)[1]["mensagemIds"], [trava["mensagemId"]])
        self.volta(msg(A, "outra"))
        self.assertEqual(self.respostas(3)[2]["mensagemIds"][0], meio["mensagemId"])

    def test_i1_primeira_proximas_pede_a_reentrega_ate_dar_certo(self):
        self.flow.fora = 1
        with self.assertRaises(flow_.FlowIndisponivel):
            self.atendente.volta()
        self.atendente.volta()
        self.atendente.volta()
        self.assertEqual([p["inicio"] for p in self.flow.pedidos], [True, True, False])

    def test_ideia_em_espera_vai_em_esperando(self):
        self.atendente.max_sessoes = 1
        self.volta(msg(A, "trava aqui", abertura()), msg(IDEIAS[1], "oi", abertura()))
        self.assertIn(IDEIAS[1], self.atendente.espera)
        self.atendente.volta()
        self.assertEqual(self.flow.pedidos[-1]["esperando"], [IDEIAS[1]])

    def test_i2_recusa_nao_manda_sessao_inventada(self):
        self.volta(msg(A, "oi", {**abertura(), "conta": "outra"}))
        [r] = self.respostas(1)
        self.assertNotIn("sessaoClaude", r)
        self.assertEqual(r["mensagemIds"], [])
        self.assertIn("não está no atendente", r["erro"])

    def test_i2_sessao_que_nao_existe_mais_reabre_do_pacote(self):
        self.volta(msg(A, "um", abertura(sessao="sessao-velha")))
        [r] = self.respostas(1)
        self.assertEqual(r["texto"], "eco: um")
        self.assertEqual(r["sessaoClaude"], "sessao-falsa-1")
        self.assertNotIn("erro", r)
        velha, nova = self.chamadas()
        self.assertEqual(velha[velha.index("--resume") + 1], "sessao-velha")
        self.assertNotIn("--resume", nova)

    def test_i5_orcamento_da_chave_vai_no_comando(self):
        self.volta(msg(A, "um", {**abertura(), "orcamentoUsd": 2.5}))
        self.respostas(1)
        [args] = self.chamadas()
        self.assertEqual(args[args.index("--max-budget-usd") + 1], "2.5")
        self.assertEqual(args[0:2], ["--input-format", "stream-json"])

    def test_i7_sigterm_espera_o_fechamento_em_curso(self):
        self.volta(msg(A, "trava aqui", abertura()))
        self.assertTrue(esperar(lambda: any(e["tipo"] == "texto" for e in self.eventos())))
        self.flow.lento = 0.5
        primeiro = threading.Thread(target=self.atendente.encerrar_tudo)
        primeiro.start()
        time.sleep(0.1)
        self.atendente.encerrar_tudo()  # o `finally` de rodar: espera o fechamento que o sinal começou
        self.assertEqual(len(self.flow.de(A)), 1)
        primeiro.join()

    def test_i7_depois_de_parar_nao_trata_proximas(self):
        self.atendente.encerrar_tudo()
        self.volta(msg(A, "um", abertura()))
        self.assertEqual(self.atendente.sessoes, {})
        self.assertEqual(self.chamadas(), [])

    def test_interrompida_zera_quando_a_resposta_seguinte_comeca(self):
        sessao = atendente.SessaoDaIdeia(A, abertura(), self.atendente.contas["fabrica"], "opus", self.flow,
                                         self.raiz / "estudio" / A)
        sessao._interrompida = True
        sessao._evento({"type": "stream_event", "event": {"type": "message_start", "message": {"id": "x"}}})
        self.assertFalse(sessao._interrompida)
        self.assertTrue(sessao.ocupada)

    def test_eventos_que_sobram_no_fechar_sao_descartados(self):
        class FlowFora(FlowFalso):
            def eventos_da_sessao(self, ideia, eventos):
                raise flow_.FlowIndisponivel("fora")

            def fechar_resposta(self, ideia, envio):
                raise flow_.FlowIndisponivel("fora")

        sessao = atendente.SessaoDaIdeia(A, abertura(), self.atendente.contas["fabrica"], "opus", FlowFora(),
                                         self.raiz / "estudio" / A)
        sessao._ocupada = True
        sessao._mudar_estado("Lendo X…")
        sessao._eventos.append({"tipo": "passo", "rotulo": "Lendo X", "estado": "em_curso"})
        with mock.patch.object(atendente.time, "sleep"), mock.patch.object(atendente, "_log") as log:
            sessao._fechar_resposta(erro="caiu")
        self.assertEqual(sessao._eventos, [])
        self.assertTrue(any("não fechou" in c.args[0] for c in log.call_args_list), log.call_args_list)

    def test_custo_do_resume_desconta_o_que_o_cli_restaurou(self):
        self.atendente.ociosidade_s = 0.3
        self.volta(msg(A, "um", abertura()))
        self.assertEqual(self.respostas(1)[0]["custoUsd"], 0.01)
        time.sleep(0.4)
        self.atendente.volta()
        self.atendente.ociosidade_s = 60
        # o CLI do --resume começa do custo da sessão (0.01): a resposta nova custou só 0.01
        self.volta(msg(A, "dois", abertura(sessao="sessao-falsa-1")))
        self.assertEqual(self.respostas(2)[1]["custoUsd"], 0.01)

    def test_diagrama_grande_demais_no_json_volta_erro_claro(self):
        self.volta(msg(A, "um", abertura()))
        self.respostas(1)
        (self.raiz / "estudio" / A / "saida" / "diagramas" / "fluxo.html").write_text('"' * 900)
        sessao = self.atendente.sessoes[A]
        with mock.patch.object(atendente, "LIMITE_DO_CORPO_DA_FERRAMENTA", 1000):
            r = sessao.tratar_ferramenta("gravar_diagrama", {"titulo": "Fluxo", "arquivo": "saida/diagramas/fluxo.html"})
        self.assertIn("grande demais", r["erro"])
        self.assertEqual(self.flow.ferramentas, [])


if __name__ == "__main__":
    unittest.main()
