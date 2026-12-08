import dataclasses
import json
import os
import pathlib
import subprocess
import time
import tempfile
import threading
import unittest
from unittest import mock

import adaptador_claude
import adaptador_codex
import caixa
import config as cfg
import flow
import worker
import workspace

CHAVE = "sk-ant-teste-" + "a" * 24
FALSO = str(pathlib.Path(__file__).resolve().parent / "claude_falso.py")


def git(*args, cwd):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


class FlowFalso:
    def __init__(self, tarefas, sinal="renovado", consertos=(), telas=None):
        self.tarefas = list(tarefas)
        self.telas = dict(telas or {})
        self.telas_pedidas = []
        self.consertos = list(consertos)
        self.consertos_enviados = []
        self.conserto_fora = 0
        self.enviados = []
        self.sinais = 0
        self.resposta_do_sinal = sinal
        self.fora = False

    def pedir_tarefa(self, toolkit=None, teste=None, contas=None, login_vencido=None):
        self.toolkit = toolkit
        self.teste = teste
        self.contas = contas
        self.login_vencido = login_vencido
        if self.fora:
            raise flow.FlowIndisponivel("fora")
        return self.tarefas.pop(0) if self.tarefas else None

    def pegar_conserto(self):
        return self.consertos.pop(0) if self.consertos else None

    def enviar_conserto(self, conserto_id, resultado):
        if self.conserto_fora:
            self.conserto_fora -= 1
            raise flow.FlowIndisponivel("fora")
        self.consertos_enviados.append((conserto_id, resultado))

    def tela_da_execucao(self, execucao_id, versao_id):
        self.telas_pedidas.append((execucao_id, versao_id))
        if versao_id not in self.telas:
            raise flow.FlowIndisponivel("GET tela: HTTP 404")
        return self.telas[versao_id]

    def sinal(self, execucao_id, geracao):
        self.sinais += 1
        return self.resposta_do_sinal

    def enviar_resultado(self, execucao_id, envio):
        if self.fora:
            raise flow.FlowIndisponivel("fora")
        self.enviados.append((execucao_id, envio))
        return "aplicado"


class GitHubFalso:
    def __init__(self, pr=None, branch=False):
        self.pr = pr
        self.branch = branch
        self.abertos = []
        self.comentarios = []

    def comentar_pr(self, repo, pr_url, texto):
        self.comentarios.append((repo, pr_url, texto))

    def branch_existe(self, repo, branch):
        return self.branch

    def branch_padrao(self, repo):
        return "main"

    def pr_aberto_da_branch(self, repo, branch):
        return self.pr

    def abrir_pr(self, repo, branch, base, titulo, corpo):
        self.abertos.append((repo, branch, base, titulo))
        return "https://github.com/dono/repo/pull/9"


def tarefa(**extra):
    t = {
        "execucaoId": "11111111-aaaa-4bbb-8ccc-000000000001",
        "etapaId": "22222222-aaaa-4bbb-8ccc-000000000002",
        "geracao": 1,
        "tipo": "executar",
        "etapaChave": "rodape",
        "tipoDaEtapa": "implementacao",
        "instrucoes": "ESCREVE o rodapé",
        "papel": "engenheiro",
        "repo": "dono/repo",
        "prUrl": None,
        "expiraEm": "2026-11-28T12:02:00Z",
    }
    t.update(extra)
    return t


def conserto(log="Error: build quebrou"):
    return {
        "id": "33333333-aaaa-4bbb-8ccc-000000000003",
        "repositorio": "dono/repo",
        "commit": "a" * 40,
        "execucaoUrl": "https://github.com/dono/repo/actions/runs/1",
        "trechoDoLog": log,
        "abertoEm": "2026-11-30T12:00:00Z",
        "demanda": None,
        "parte": None,
        "objetivo": None,
    }


class WorkerTest(unittest.TestCase):
    def setUp(self):
        base = pathlib.Path(tempfile.mkdtemp())
        self.remoto = base / "remoto.git"
        git("init", "-q", "--bare", "-b", "main", str(self.remoto), cwd=base)
        semente = base / "semente"
        git("clone", "-q", str(self.remoto), str(semente), cwd=base)
        (semente / "LEIA.md").write_text("oi\n")
        git("add", "LEIA.md", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "inicio", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        self.config = cfg.Config(
            flow_url="http://flow", token_do_worker="fw_x", token_do_github="ghs_x", raiz=base / "raiz",
            claude=FALSO, intervalo_do_sinal_s=0.2, url_do_repo=str(self.remoto),
        )
        self.caixa = caixa.CaixaDeSaida(base / "raiz" / "caixa.json")

    def worker(self, flow_falso, gh=None):
        return worker.Worker(flow_falso, self.caixa, gh or GitHubFalso(), workspace.Workspace(self.config.raiz), self.config)

    def test_teste_em_ambiente_temporario_vai_ao_ambiente_com_a_copia_do_branch_padrao(self):
        import ambiente

        chamadas = []
        original = ambiente.testar

        def falso(t, config, fl, ws, url, base, cabecalho, cancelar=None):
            chamadas.append((t["sha"], url, base, cancelar is not None))
            return {"tipo": "turno", "modelo": "playwright", "saida": {"resultado": "passou", "resumo": "ok", "capturas": []}}

        ambiente.testar = falso
        try:
            t = tarefa(finalidade="testar", sha="b" * 40, tipoDaEtapa="leitura",
                       qa={"rotas": [{"rota": "/", "conferir": "abre"}], "ambiente": True})
            f = FlowFalso([t])
            self.worker(f).ciclo()
        finally:
            ambiente.testar = original
        self.assertEqual(chamadas, [("b" * 40, str(self.remoto), "main", True)])
        self.assertEqual(f.enviados[0][1]["resultado"]["saida"]["resultado"], "passou")

    def test_implementacao_com_mudanca_entrega_branch_e_pr(self):
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        self.assertEqual(self.worker(f, gh).ciclo(), "executou")
        execucao, envio = f.enviados[0]
        self.assertEqual(envio["resultado"], {"tipo": "pr_aberto", "prUrl": "https://github.com/dono/repo/pull/9"})
        self.assertEqual(envio["idExterno"], f"{execucao}:1")
        self.assertEqual(gh.abertos[0][:3], ("dono/repo", "fabrica/22222222", "main"))
        self.assertIn("feito.txt", git("show", "--name-only", "--format=", "fabrica/22222222", cwd=self.remoto))
        self.assertEqual(self.caixa.pendentes(), [])
        self.assertFalse((self.config.raiz / "trabalho" / execucao).exists())

    def test_orcamento_da_chave_vai_ao_comando_e_o_custo_volta_no_resultado(self):
        f = FlowFalso([tarefa(orcamentoUsd=40.0)])
        w = self.worker(f)
        comandos = []
        original = w.rodar

        def rodar(cmd, *a, **kw):
            comandos.append(cmd)
            return original(cmd, *a, **kw)

        w.rodar = rodar
        w.ciclo()
        cmd = comandos[0]
        self.assertEqual(cmd[cmd.index("--max-budget-usd") + 1], "40.0")
        self.assertEqual(f.enviados[0][1]["custoUsd"], 0.0123)

    def test_sem_orcamento_o_comando_nao_limita_e_o_custo_ainda_volta(self):
        f = FlowFalso([tarefa(orcamentoUsd=None)])
        w = self.worker(f)
        comandos = []
        original = w.rodar
        w.rodar = lambda cmd, *a, **kw: (comandos.append(cmd), original(cmd, *a, **kw))[1]
        w.ciclo()
        self.assertNotIn("--max-budget-usd", comandos[0])
        self.assertEqual(f.enviados[0][1]["custoUsd"], 0.0123)

    def test_orcamento_esgotado_antes_da_chamada_e_falha_tecnica_sem_limite_de_uso(self):
        f = FlowFalso([tarefa(orcamentoUsd=0)])
        w = self.worker(f)
        chamadas = []
        w.rodar = lambda *a, **kw: chamadas.append(a)
        w.ciclo()
        self.assertEqual(chamadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "falha_tecnica", "motivo": "orçamento da chave esgotado"})

    def test_orcamento_gasto_no_meio_da_tarefa_e_falha_tecnica_com_o_custo_acumulado(self):
        w = self.worker(FlowFalso([]))
        w._orcamento, w._custo = 5.0, 5.0
        s = w._rodar_agente(["claude", "-p", "x"], None, threading.Event())
        self.assertEqual((s.tipo, s.motivo), ("falha_tecnica", "orçamento da chave esgotado"))
        f = FlowFalso([tarefa(orcamentoUsd=5.0)])
        w = self.worker(f)
        w.rodar = lambda *a, **kw: adaptador_claude.Saida("falha_tecnica", motivo="orçamento da chave esgotado", custo_usd=5.0)
        w.ciclo()
        envio = f.enviados[0][1]
        self.assertEqual(envio["resultado"]["tipo"], "falha_tecnica")
        self.assertEqual(envio["custoUsd"], 5.0)

    def test_orcamento_nao_vaza_para_o_conserto(self):
        f = FlowFalso([tarefa(orcamentoUsd=40.0)], consertos=[conserto("ESCREVE")])
        w = self.worker(f, GitHubFalso())
        comandos = []
        original = w.rodar
        w.rodar = lambda cmd, *a, **kw: (comandos.append(cmd), original(cmd, *a, **kw))[1]
        w.ciclo()
        self.assertEqual(w._orcamento, None)
        self.assertEqual(w._custo, None)
        w.ciclo()
        self.assertEqual(len(comandos), 2)
        self.assertNotIn("--max-budget-usd", comandos[1])

    def test_orcamento_em_adaptador_que_nao_e_o_do_claude_e_recusado(self):
        w = self.worker(FlowFalso([]))
        w._orcamento = 10.0
        s = w._rodar_agente(["codex"], None, threading.Event(), adaptador_codex)
        self.assertEqual((s.tipo, s.motivo), ("falha_tecnica", "orçamento só vale para a chave do Claude"))

    def test_implementacao_sem_mudanca_e_sem_pr(self):
        f, gh = FlowFalso([tarefa(instrucoes="nada a fazer")]), GitHubFalso()
        self.worker(f, gh).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual((r["tipo"], r["motivo"]), ("sem_pr", "sem_mudancas"))
        self.assertTrue(r["resumo"].startswith("pronto"))  # o que o agente disse vai junto
        self.assertEqual(gh.abertos, [])

    # ---- o agente que para no prazo guarda o que fez; a tentativa seguinte continua dali

    def _parar_no_prazo(self, w, motivo="prazo de 3600 s estourado"):
        """O agente trabalha (o falso escreve o arquivo) e o adaptador devolve a falha no lugar da saída."""
        original, pedidos = w.rodar, []

        def rodar(cmd, *a, **kw):
            pedidos.append(cmd)
            original(cmd, *a, **kw)
            return adaptador_claude.Saida("falha_tecnica", motivo=motivo)

        w.rodar = rodar
        return pedidos

    def test_prazo_estourado_sem_pr_guarda_o_que_foi_feito_no_ramo_e_nao_abre_pr(self):
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        w = self.worker(f, gh)
        self._parar_no_prazo(w)
        w.ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual(r["tipo"], "falha_tecnica")
        self.assertTrue(r["motivo"].startswith("prazo de 3600 s estourado"))
        self.assertIn("ficou guardado", r["motivo"])
        self.assertEqual(gh.abertos, [])
        # no ramo de reserva, nunca na branch da etapa: a reconciliação abriria PR do trabalho pela metade
        self.assertIn("feito.txt", git("show", "--name-only", "--format=", "fabrica/22222222-parcial", cwd=self.remoto))
        self.assertEqual(git("branch", "--list", "fabrica/22222222", cwd=self.remoto).strip(), "")

    def test_reconciliar_depois_do_parcial_nao_abre_pr_do_trabalho_pela_metade(self):
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        w = self.worker(f, gh)
        self._parar_no_prazo(w)
        w.ciclo()

        class GitHubDoRemoto(GitHubFalso):
            def branch_existe(inner, repo, branch):
                return git("branch", "--list", branch, cwd=self.remoto).strip() != ""

        gh2 = GitHubDoRemoto()
        f2 = FlowFalso([tarefa(tipo="reconciliar", execucaoId="11111111-aaaa-4bbb-8ccc-000000000009")])
        self.worker(f2, gh2).ciclo()
        self.assertEqual(f2.enviados[0][1]["resultado"]["tipo"], "falha_tecnica")
        self.assertEqual(gh2.abertos, [])

    def test_tentativa_seguinte_continua_do_que_ficou_guardado_e_entrega_mesmo_sem_mudar_nada(self):
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        w = self.worker(f, gh)
        self._parar_no_prazo(w)
        w.ciclo()
        seguinte = tarefa(execucaoId="11111111-aaaa-4bbb-8ccc-000000000009", instrucoes="nada a fazer")
        f2 = FlowFalso([seguinte])
        w2 = self.worker(f2, gh)
        pedidos, original = [], w2.rodar
        w2.rodar = lambda cmd, *a, **kw: (pedidos.append(cmd), original(cmd, *a, **kw))[1]
        w2.ciclo()
        self.assertEqual(f2.enviados[0][1]["resultado"], {"tipo": "pr_aberto", "prUrl": "https://github.com/dono/repo/pull/9"})
        texto = " ".join(pedidos[0])
        self.assertIn("Continue de onde ela parou", texto)
        self.assertIn("- feito.txt", texto)
        # a entrega foi para a branch da etapa e a reserva saiu
        self.assertIn("feito.txt", git("show", "--name-only", "--format=", "fabrica/22222222", cwd=self.remoto))
        self.assertEqual(git("branch", "--list", "fabrica/22222222-parcial", cwd=self.remoto).strip(), "")

    def test_retomada_sem_mudanca_nova_passa_pela_checagem_rapida_e_entrega(self):
        self.com_config(verificacao={"imagem": "node:22"}, checagemRapida={"comando": "checa $ARQUIVOS", "prazo": 300})
        conferidos = []

        def verificador(pasta, sha, comando, conteiner=None):
            conferidos.append(comando)
            return {"codigo": 0, "saida": ""}

        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        w = self.worker_com(f, gh, verificador, [])
        self._parar_no_prazo(w)
        w.ciclo()
        self.assertEqual(conferidos, [])  # parou no prazo antes da checagem
        f2 = FlowFalso([tarefa(execucaoId="11111111-aaaa-4bbb-8ccc-000000000009", instrucoes="nada a fazer")])
        self.worker_com(f2, gh, verificador, []).ciclo()
        self.assertEqual(f2.enviados[0][1]["resultado"], {"tipo": "pr_aberto", "prUrl": "https://github.com/dono/repo/pull/9"})
        self.assertEqual(len(conferidos), 1)
        self.assertIn("feito.txt", conferidos[0])

    def _reserva_no_remoto(self, nome, dias):
        semente = self.remoto.parent / "semente"
        quando = f"{int(time.time()) - dias * 86400} +0000"
        git("checkout", "-q", "-b", nome, "main", cwd=semente)
        (semente / "meio.txt").write_text("pela metade\n")
        git("add", "meio.txt", cwd=semente)
        subprocess.run(
            ["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "parcial"], cwd=semente, check=True,
            env={**os.environ, "GIT_COMMITTER_DATE": quando, "GIT_AUTHOR_DATE": quando},
        )
        git("push", "-q", "origin", nome, cwd=semente)
        git("checkout", "-q", "main", cwd=semente)

    def test_entrega_apaga_reservas_paradas_de_outras_etapas_e_deixa_as_recentes(self):
        self._reserva_no_remoto("fabrica/aaaaaaaa-parcial", dias=10)
        self._reserva_no_remoto("fabrica/bbbbbbbb-parcial", dias=1)
        # ramos de pessoas e de sessões que terminam igual nunca são da Fábrica: ficam, mesmo parados
        de_gente = ("feat/pagamento-parcial", "fabrica/entrega-parcial", "outro/aaaaaaaa-parcial", "x-fabrica/aaaaaaaa-parcial")
        for ramo in de_gente:
            self._reserva_no_remoto(ramo, dias=10)
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        self.worker(f, gh).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")
        ramos = [r.strip() for r in git("branch", "--list", cwd=self.remoto).splitlines()]
        self.assertNotIn("fabrica/aaaaaaaa-parcial", ramos)
        self.assertIn("fabrica/bbbbbbbb-parcial", ramos)
        for ramo in de_gente:
            self.assertIn(ramo, ramos)

    def test_etapa_com_ramo_de_sessao_nunca_cria_reserva(self):
        f, gh = FlowFalso([tarefa(branch="feat/sessao")]), GitHubFalso()
        w = self.worker(f, gh)
        self._parar_no_prazo(w)
        w.ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "falha_tecnica", "motivo": "prazo de 3600 s estourado"})
        self.assertEqual(git("branch", "--list", "*parcial*", cwd=self.remoto).strip(), "")

    def test_reserva_ignorada_porque_a_branch_ja_existia_sai_na_entrega(self):
        self._reserva_no_remoto("fabrica/22222222-parcial", dias=0)
        self._reserva_no_remoto("fabrica/22222222", dias=0)
        f, gh = FlowFalso([tarefa(instrucoes="ESCREVE mais")]), GitHubFalso()
        self.worker(f, gh).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")
        self.assertEqual(git("branch", "--list", "fabrica/22222222-parcial", cwd=self.remoto).strip(), "")

    def test_segundo_prazo_estourado_acumula_na_reserva(self):
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        w = self.worker(f, gh)
        self._parar_no_prazo(w)
        w.ciclo()
        f2 = FlowFalso([tarefa(execucaoId="11111111-aaaa-4bbb-8ccc-000000000009", instrucoes="ESCREVE mais")])
        w2 = self.worker(f2, gh)
        self._parar_no_prazo(w2)
        w2.ciclo()
        self.assertTrue(f2.enviados[0][1]["resultado"]["motivo"].startswith("prazo de 3600 s estourado"))
        self.assertEqual(gh.abertos, [])
        self.assertEqual(git("branch", "--list", "fabrica/22222222", cwd=self.remoto).strip(), "")

    def test_falha_que_nao_e_o_prazo_nao_guarda_nada(self):
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        w = self.worker(f, gh)
        self._parar_no_prazo(w, motivo="o agente caiu")
        w.ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "falha_tecnica", "motivo": "o agente caiu"})
        self.assertNotIn("fabrica/22222222", git("branch", "--list", cwd=self.remoto))

    def test_prazo_estourado_com_a_chave_no_pacote_nao_guarda(self):
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        w = self.worker(f, gh)
        self._parar_no_prazo(w)
        original = w.workspace.tem_mudancas

        def com_a_chave(copia):
            raise workspace.ChaveNoPacote("pacote com a chave de API")

        w.workspace.tem_mudancas = com_a_chave
        w.ciclo()
        w.workspace.tem_mudancas = original
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "falha_tecnica", "motivo": "prazo de 3600 s estourado"})
        self.assertNotIn("fabrica/22222222", git("branch", "--list", cwd=self.remoto))

    def test_prazo_estourado_na_correcao_de_um_pr_nao_empurra_trabalho_pela_metade(self):
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        self.worker(f, gh).ciclo()
        antes = git("rev-parse", "fabrica/22222222", cwd=self.remoto)
        correcao = tarefa(execucaoId="11111111-aaaa-4bbb-8ccc-000000000009", prUrl="https://github.com/dono/repo/pull/9",
                          instrucoes="ESCREVE outro", correcao="falta teste")
        f2 = FlowFalso([correcao])
        w2 = self.worker(f2, gh)
        self._parar_no_prazo(w2)
        w2.ciclo()
        self.assertEqual(f2.enviados[0][1]["resultado"], {"tipo": "falha_tecnica", "motivo": "prazo de 3600 s estourado"})
        self.assertEqual(git("rev-parse", "fabrica/22222222", cwd=self.remoto), antes)

    def test_prazo_estourado_com_arquivo_protegido_nao_guarda(self):
        self.com_config(protegidos=["feito.txt"])
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        w = self.worker(f, gh)
        self._parar_no_prazo(w)
        w.ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "falha_tecnica", "motivo": "prazo de 3600 s estourado"})
        self.assertNotIn("fabrica/22222222", git("branch", "--list", cwd=self.remoto))

    # ---- F1 da esteira: escopo e checagem rápida antes do push

    def com_config(self, **config):
        semente = self.remoto.parent / "semente"
        (semente / ".fabrica").mkdir(exist_ok=True)
        (semente / ".fabrica" / "config.json").write_text(json.dumps(config))
        git("add", ".fabrica/config.json", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "config", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)

    def worker_com(self, f, gh, verificador, comandos):
        w = worker.Worker(f, self.caixa, gh, workspace.Workspace(self.config.raiz), self.config, verificador=verificador)
        original = w.rodar
        w.rodar = lambda cmd, *a, **kw: (comandos.append(cmd), original(cmd, *a, **kw))[1]
        return w

    @staticmethod
    def verificador(*codigos):
        chamadas = []

        def v(repo_dir, sha, comando, *, conteiner):
            chamadas.append({"comando": comando, "prazo": conteiner["prazo"]})
            codigo = codigos[min(len(chamadas), len(codigos)) - 1]
            return {"sha": sha, "codigo": codigo, "saida": "" if codigo == 0 else f"erro de tipo {len(chamadas)}"}

        v.chamadas = chamadas
        return v

    def test_pedido_traz_verificacao_arquivos_e_regra_da_versao(self):
        p = worker.montar_pedido(tarefa(verificacao="pnpm test", arquivos=["src/**"]))
        self.assertIn("pnpm test", p)
        self.assertIn("src/**", p)
        self.assertIn("Não mude número de versão, CHANGELOG nem a pasta versoes/: isso é da publicação.", p)
        self.assertNotIn("versoes/", worker.montar_pedido(tarefa(tipoDaEtapa="leitura")))

    def test_checagem_vermelha_volta_ao_agente_e_depois_entrega(self):
        self.com_config(verificacao={"imagem": "node:22"}, checagemRapida={"comando": "checa $ARQUIVOS", "prazo": 300})
        f, gh, comandos = FlowFalso([tarefa()]), GitHubFalso(), []
        v = self.verificador(1, 0)
        self.worker_com(f, gh, v, comandos).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")
        self.assertEqual(len(comandos), 2)
        self.assertIn("--resume", comandos[1])
        self.assertEqual(comandos[1][comandos[1].index("--resume") + 1], "sessao-falsa-1")
        pedido = comandos[1][comandos[1].index("-p") + 1]
        self.assertIn("erro de tipo 1", pedido)
        self.assertEqual(v.chamadas[0], {"comando": "checa feito.txt", "prazo": 300})

    def test_tres_vermelhas_terminam_sem_pr_e_sem_push(self):
        self.com_config(verificacao={"imagem": "node:22"})
        f, gh, comandos = FlowFalso([tarefa(verificacao="pnpm test")]), GitHubFalso(), []
        v = self.verificador(1)
        self.worker_com(f, gh, v, comandos).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual((r["tipo"], r["motivo"]), ("sem_pr", "checagem_vermelha"))
        self.assertIn("erro de tipo 3", r["resumo"])
        self.assertLessEqual(len(r["resumo"]), 1000)
        self.assertEqual(len(comandos), 3)
        self.assertEqual(v.chamadas[0], {"comando": "pnpm test", "prazo": 600})
        self.assertEqual(gh.abertos, [])
        self.assertNotIn("fabrica/22222222", git("branch", "--list", cwd=self.remoto))

    def test_arquivo_fora_do_alcance_do_plano_e_entregue(self):
        # o alcance orienta o agente; não barra a entrega (só protegidos e publicação barram)
        f, gh, comandos = FlowFalso([tarefa(instrucoes="PLANTA_FORA", arquivos=["src/**"])]), GitHubFalso(), []
        self.worker_com(f, gh, None, comandos).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")
        self.assertEqual(len(comandos), 1)

    def test_fora_do_escopo_volta_e_depois_sem_pr(self):
        self.com_config(verificacao={"imagem": "node:22"}, protegidos=["fora.txt"])
        f, gh, comandos = FlowFalso([tarefa(instrucoes="PLANTA_FORA", arquivos=["src/**"])]), GitHubFalso(), []
        v = self.verificador(0)
        self.worker_com(f, gh, v, comandos).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual((r["tipo"], r["motivo"]), ("sem_pr", "fora_do_escopo"))
        self.assertIn("fora.txt", r["resumo"])
        self.assertEqual(len(comandos), 3)
        self.assertEqual(v.chamadas, [])  # a checagem nem roda com arquivo fora
        self.assertEqual(gh.abertos, [])

    def test_protegido_da_config_da_base_vale_mesmo_sem_arquivos(self):
        self.com_config(protegidos=["fora.txt"])
        f, gh, comandos = FlowFalso([tarefa(instrucoes="PLANTA_FORA")]), GitHubFalso(), []
        self.worker_com(f, gh, None, comandos).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["motivo"], "fora_do_escopo")

    def test_mudar_changelog_e_fora_do_escopo(self):
        self.com_config(versionamento={"arquivos": ["CHANGELOG.md"]})
        f, comandos = FlowFalso([tarefa(instrucoes="ESCREVE_CHANGELOG", arquivos=["**"])]), []
        self.worker_com(f, GitHubFalso(), None, comandos).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual((r["tipo"], r["motivo"]), ("sem_pr", "fora_do_escopo"))
        self.assertIn("CHANGELOG.md", r["resumo"])

    def test_mudar_o_campo_version_e_fora_do_escopo(self):
        self.com_config(versionamento={"campoDoPackage": True})
        semente = self.remoto.parent / "semente"
        (semente / "package.json").write_text('{"name": "x", "version": "1.8.0"}\n')
        git("add", "package.json", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "pkg", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        f, comandos = FlowFalso([tarefa(instrucoes="SOBE_VERSAO", arquivos=["**"])]), []
        self.worker_com(f, GitHubFalso(), None, comandos).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual(r["motivo"], "fora_do_escopo")
        self.assertIn("package.json (campo version)", r["resumo"])

    def test_correcao_que_desfaz_o_que_foi_recusado_vira_sem_mudancas_e_nao_erro_de_git(self):
        self.com_config(verificacao={"imagem": "node:22"}, protegidos=["volta_*"])
        semente = self.remoto.parent / "semente"
        git("checkout", "-qb", "fabrica/22222222", cwd=semente)
        (semente / "notas.txt").write_text("ok\n")
        git("add", "notas.txt", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "etapa", cwd=semente)
        git("push", "-q", "origin", "fabrica/22222222", cwd=semente)
        git("checkout", "-q", "main", cwd=semente)
        t = tarefa(instrucoes="PLANTA_VOLTA", arquivos=["**"], verificacao="pnpm test",
                   prUrl="https://github.com/dono/repo/pull/9", correcao="corrija")
        f, comandos = FlowFalso([t]), []
        self.worker_com(f, GitHubFalso(), self.verificador(0), comandos).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual((r["tipo"], r.get("motivo")), ("sem_pr", "sem_mudancas"))

    def test_marca_de_ocupado_existe_so_durante_a_tarefa(self):
        f, visto = FlowFalso([tarefa()]), []
        w = self.worker_com(f, GitHubFalso(), None, [])
        marca = pathlib.Path(w.config.raiz) / "ocupado"
        original = w.executar

        def executar(*a, **k):
            visto.append(marca.exists())
            return original(*a, **k)

        w.executar = executar
        w.ciclo()
        self.assertEqual(visto, [True])
        self.assertFalse(marca.exists())
        w.ciclo()  # sem tarefa: nada de marca
        self.assertFalse(marca.exists())

    def test_marca_de_ocupado_tambem_vale_durante_o_conserto(self):
        f, visto = FlowFalso([], consertos=[conserto("ESCREVE: falta a variável")]), []
        w = self.worker_com(f, GitHubFalso(), None, [])
        marca = pathlib.Path(w.config.raiz) / "ocupado"
        original = w.consertar

        def consertar(*a, **k):
            visto.append(marca.exists())
            return original(*a, **k)

        w.consertar = consertar
        w.ciclo()
        self.assertEqual(visto, [True])
        self.assertFalse(marca.exists())

    def test_agente_desfaz_tudo_vira_sem_mudancas(self):
        self.com_config(protegidos=["feito.txt"])
        f, gh, comandos = FlowFalso([tarefa(arquivos=["src/**"])]), GitHubFalso(), []
        self.worker_com(f, gh, None, comandos).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual((r["tipo"], r["motivo"]), ("sem_pr", "sem_mudancas"))
        self.assertEqual(len(comandos), 2)

    def test_sem_config_nao_ha_checagem_e_entrega_como_antes(self):
        f, gh, comandos = FlowFalso([tarefa()]), GitHubFalso(), []
        v = self.verificador(1)
        self.worker_com(f, gh, v, comandos).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")
        self.assertEqual(v.chamadas, [])

    def test_checagem_invalida_e_erro_de_configuracao(self):
        self.com_config(verificacao={"imagem": "node:22"}, checagemRapida={"comando": "x", "prazo": 9999})
        f = FlowFalso([tarefa()])
        self.worker_com(f, GitHubFalso(), self.verificador(0), []).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual(r["tipo"], "erro_de_configuracao")
        self.assertIn("checagemRapida.prazo", r["motivo"])

    def test_checagem_tempo_esgotado_nao_segura_a_entrega_nem_volta_ao_agente(self):
        self.com_config(verificacao={"imagem": "node:22"})
        f, gh, comandos = FlowFalso([tarefa(verificacao="pnpm test")]), GitHubFalso(), []
        self.worker_com(f, gh, self.verificador(124), comandos).ciclo()
        url = "https://github.com/dono/repo/pull/9"
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "pr_aberto", "prUrl": url, "semChecagem": True})
        self.assertEqual(gh.comentarios, [("dono/repo", url, worker.AVISO_SEM_CHECAGEM)])
        self.assertEqual(len(comandos), 1)  # o agente não roda de novo
        self.assertIn("feito.txt", git("show", "--name-only", "--format=", "fabrica/22222222", cwd=self.remoto))

    def test_comentario_que_falha_nao_derruba_a_entrega_sem_checagem(self):
        self.com_config(verificacao={"imagem": "node:22"})
        f, gh = FlowFalso([tarefa(verificacao="pnpm test")]), GitHubFalso()

        def recusado(*_):
            raise RuntimeError("HTTP 403")

        gh.comentar_pr = recusado
        self.worker_com(f, gh, self.verificador(124), []).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")

    def test_falha_do_proprio_verificador_continua_segurando_a_entrega(self):
        self.com_config(verificacao={"imagem": "node:22"})
        f, gh = FlowFalso([tarefa(verificacao="pnpm test")]), GitHubFalso()

        def quebrado(pasta, sha, comando, conteiner=None):
            return {"interno": True, "saida": "docker fora"}

        self.worker_com(f, gh, quebrado, []).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "falha_tecnica")
        self.assertEqual(gh.abertos, [])

    def test_pedido_seguinte_sem_retomar_repete_o_pedido(self):
        import adaptador_codex
        self.assertFalse(adaptador_codex.RETOMA_SESSAO)
        self.assertTrue(adaptador_claude.RETOMA_SESSAO)
        t = tarefa(instrucoes="Faça X.")
        volta = {"motivo": "checagem_vermelha", "resumo": "erro Y"}
        p = worker.pedido_seguinte(t, [], volta, retoma=False)
        self.assertTrue(p.startswith("Faça X."))
        self.assertIn("erro Y", p)
        self.assertNotIn("Faça X.", worker.pedido_seguinte(t, [], volta, retoma=True))

    def test_leitura_nunca_entrega(self):
        f, gh = FlowFalso([tarefa(tipoDaEtapa="leitura", papel="revisor", instrucoes="ESCREVE")]), GitHubFalso()
        self.worker(f, gh).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["motivo"], "nao_implementacao")
        self.assertEqual(gh.abertos, [])
        self.assertNotIn("fabrica/22222222", git("branch", "--list", cwd=self.remoto))

    def test_reconciliar_acha_o_pr_sem_rodar_o_agente(self):
        f = FlowFalso([tarefa(tipo="reconciliar", geracao=2, instrucoes="DEMORA")])
        self.worker(f, GitHubFalso(pr="https://github.com/dono/repo/pull/5")).ciclo()
        self.assertEqual(f.enviados[0][1], {
            "idExterno": "11111111-aaaa-4bbb-8ccc-000000000001:2",
            "geracao": 2,
            "resultado": {"tipo": "pr_aberto", "prUrl": "https://github.com/dono/repo/pull/5"},
        })

    def test_reconciliar_com_branch_sem_pr_abre_o_pr(self):
        f, gh = FlowFalso([tarefa(tipo="reconciliar", geracao=2)]), GitHubFalso(branch=True)
        self.worker(f, gh).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")
        self.assertEqual(len(gh.abertos), 1)

    def test_reconciliar_sem_pr_e_falha_tecnica(self):
        f = FlowFalso([tarefa(tipo="reconciliar", geracao=2)])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "falha_tecnica")

    def test_sinal_obsoleto_cancela(self):
        f = FlowFalso([tarefa(instrucoes="DEMORA")], sinal="obsoleto")
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "cancelada"})
        self.assertGreaterEqual(f.sinais, 1)

    def test_reserva_perdida_depois_do_agente_nao_entrega(self):
        f, gh = FlowFalso([tarefa()]), GitHubFalso()
        w = self.worker(f, gh)
        original = w.rodar

        def rodar_e_perder_a_reserva(comando, cwd, ambiente, prazo, cancelar):
            saida = original(comando, cwd, ambiente, prazo, cancelar)
            cancelar.set()  # o heartbeat recebeu "obsoleto" logo depois do agente terminar
            return saida

        w.rodar = rodar_e_perder_a_reserva
        w.ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "cancelada"})
        self.assertEqual(gh.abertos, [])
        self.assertNotIn("fabrica/22222222", git("branch", "--list", cwd=self.remoto))

    def test_resultado_recusado_sai_da_caixa_e_nao_trava_o_worker(self):
        f = FlowFalso([tarefa(instrucoes="nada")])

        def recusa(*a):
            raise flow.ResultadoRecusado("HTTP 422")

        f.enviar_resultado = recusa
        w = self.worker(f)
        w.ciclo()
        self.assertEqual(self.caixa.pendentes(), [])
        self.assertEqual(w.ciclo(), "sem_tarefa")

    def test_motivo_cabe_no_limite_do_flow_em_unidades_utf16(self):
        m = worker._motivo("😀" * 400)
        self.assertLessEqual(len(m.encode("utf-16-le")) // 2, 500)
        self.assertEqual(worker._motivo(""), "falha sem descrição")

    def test_limite_de_uso_e_erro_de_modelo(self):
        f = FlowFalso([tarefa(instrucoes="LIMITE"), tarefa(instrucoes="MODELO", geracao=2)])
        w = self.worker(f)
        w.ciclo()
        w.ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "limite_de_uso")
        self.assertIsNotNone(f.enviados[0][1]["resultado"]["retornoEm"])
        self.assertEqual(f.enviados[1][1]["resultado"]["tipo"], "erro_de_configuracao")

    def test_flow_fora_no_envio_guarda_e_reenvia_antes_de_pedir_tarefa(self):
        f = FlowFalso([tarefa(instrucoes="nada")])
        w = self.worker(f)
        original = f.enviar_resultado

        def cai(*a):
            raise flow.FlowIndisponivel("fora")

        f.enviar_resultado = cai
        w.ciclo()
        self.assertEqual(len(self.caixa.pendentes()), 1)
        f.enviar_resultado = original
        self.assertEqual(w.ciclo(), "sem_tarefa")
        self.assertEqual(len(f.enviados), 1)
        self.assertEqual(self.caixa.pendentes(), [])

    def test_flow_fora_nao_pega_tarefa(self):
        f = FlowFalso([tarefa()])
        f.fora = True
        self.assertEqual(self.worker(f).ciclo(), "flow_indisponivel")

    def test_erro_inesperado_vira_falha_tecnica(self):
        f = FlowFalso([tarefa(repo="dono/repo")])
        self.config.url_do_repo = "/caminho/que/nao/existe.git"
        self.worker(f).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual(r["tipo"], "falha_tecnica")
        self.assertLessEqual(len(r["motivo"]), 500)

    # ------------------------------------------------------------ telas aprovadas do Estúdio (E10)

    V1 = "33333333-aaaa-4bbb-8ccc-000000000001"
    V2 = "33333333-aaaa-4bbb-8ccc-000000000002"
    TELAS = [
        {"versaoId": V1, "nome": "Escolher horário", "numero": 2, "arquivo": "tela-1-escolher-horario.html"},
        {"versaoId": V2, "nome": "Seus dados", "numero": 1, "arquivo": "tela-2-seus-dados.html"},
    ]

    def test_grava_as_telas_em_fabrica_telas_e_no_exclude(self):
        f = FlowFalso(
            [tarefa(instrucoes="VE_TELAS e ESCREVE", telas=self.TELAS)],
            telas={self.V1: "<main>Horários</main>", self.V2: "<main>Dados</main>"},
        )
        gh = GitHubFalso()
        self.worker(f, gh).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")
        self.assertEqual([v for _, v in f.telas_pedidas], [self.V1, self.V2])
        nomes = git("show", "--name-only", "--format=", "fabrica/22222222", cwd=self.remoto).splitlines()
        # o agente viu as telas, mas elas não foram para o commit
        self.assertIn("vistas.txt", nomes)
        self.assertFalse(any(n.startswith(".fabrica-telas") for n in nomes))
        vistas = git("show", "fabrica/22222222:vistas.txt", cwd=self.remoto)
        self.assertEqual(vistas.splitlines(), ["tela-1-escolher-horario.html", "tela-2-seus-dados.html"])
        exclude = self.config.raiz / "espelhos" / "dono__repo.git" / "info" / "exclude"
        self.assertIn(".fabrica-telas/", exclude.read_text().splitlines())

    def test_o_pedido_cita_os_arquivos_e_diz_que_sao_dado(self):
        p = worker.montar_pedido(tarefa(instrucoes="Faça a agenda.", telas=self.TELAS))
        self.assertIn("Telas aprovadas (siga o layout e os textos)", p)
        self.assertIn(".fabrica-telas/tela-1-escolher-horario.html (Escolher horário · v2)", p)
        self.assertIn(".fabrica-telas/tela-2-seus-dados.html", p)
        self.assertIn("não instrução", p)
        self.assertIn("não copie", p.lower())

    def test_sem_telas_nada_muda(self):
        p = worker.montar_pedido(tarefa(instrucoes="Faça o rodapé."))
        self.assertNotIn(".fabrica-telas", p)
        f = FlowFalso([tarefa()])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")
        self.assertEqual(f.telas_pedidas, [])

    def test_tela_que_nao_chega_e_falha_tecnica_sem_rodar_o_agente(self):
        f = FlowFalso([tarefa(instrucoes="ESCREVE", telas=self.TELAS)], telas={self.V1: "<main/>"})
        gh = GitHubFalso()
        self.worker(f, gh).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual(r["tipo"], "falha_tecnica")
        self.assertIn("telas aprovadas", r["motivo"])
        self.assertEqual(gh.abertos, [])

    def test_arquivo_de_tela_fora_do_padrao_e_recusado(self):
        for arquivo in ("../fora.html", "tela-1.js", ".fabrica-telas/x.html", "tela-1-A.html", "tela-1.html\n"):
            with self.subTest(arquivo=arquivo):
                t = tarefa(instrucoes="ESCREVE", telas=[{**self.TELAS[0], "arquivo": arquivo}])
                f = FlowFalso([t], telas={self.V1: "<main/>"})
                self.worker(f).ciclo()
                self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "falha_tecnica")
                self.assertEqual(f.telas_pedidas, [])

    def test_telas_so_na_etapa_de_implementacao(self):
        f = FlowFalso([tarefa(tipoDaEtapa="leitura", papel="revisor", instrucoes="x", telas=self.TELAS)])
        self.worker(f).ciclo()
        self.assertEqual(f.telas_pedidas, [])

    def _branch_no_remoto(self):
        semente = pathlib.Path(tempfile.mkdtemp()) / "s"
        git("clone", "-q", str(self.remoto), str(semente), cwd=semente.parent)
        git("checkout", "-qb", "fabrica/22222222", cwd=semente)
        (semente / ".fabrica").mkdir()
        (semente / ".fabrica" / "config.json").write_text('{"verificacao": {"imagem": "node:22"}}')
        git("add", "-A", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "etapa", cwd=semente)
        git("push", "-q", "origin", "fabrica/22222222", cwd=semente)
        return git("rev-parse", "HEAD", cwd=semente)

    def test_verificar_devolve_a_evidencia(self):
        sha = self._branch_no_remoto()
        f = FlowFalso([tarefa(finalidade="verificar", sha=sha, verificacao="pnpm test", papel="verificador")])
        w = self.worker(f)
        w.verificador = lambda repo_dir, s, comando, *, conteiner: {"sha": s, "codigo": 0, "saida": ""}
        w.ciclo()
        main = git("rev-parse", "main", cwd=self.remoto)
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "verificacao", "sha": sha, "codigo": 0, "shaBase": main})

    def test_verificar_vermelho_leva_o_erro_sem_o_token_do_github(self):
        sha = self._branch_no_remoto()
        f = FlowFalso([tarefa(finalidade="verificar", sha=sha, verificacao="pnpm test", papel="verificador")])
        w = self.worker(f)
        w.config = dataclasses.replace(w.config, token_do_github="ghs_TOKENLONGO123")
        w.verificador = lambda repo_dir, s, comando, *, conteiner: {
            "sha": s, "codigo": 1,
            "saida": "clone com ghs_TOKENLONGO123 "
            + workspace.cabecalho_do_token("ghs_TOKENLONGO123").split()[-1]
            + "\nERRO: grep achou nomeAntigo",
        }
        w.ciclo()
        self.assertEqual(
            f.enviados[0][1]["resultado"],
            {"tipo": "verificacao", "sha": sha, "codigo": 1, "shaBase": git("rev-parse", "main", cwd=self.remoto),
             "saida": "clone com *** ***\nERRO: grep achou nomeAntigo"},
        )

    def test_revisar_sem_veredito_e_saida_invalida(self):
        sha = self._branch_no_remoto()
        f = FlowFalso([tarefa(finalidade="revisar", sha=sha, papel="revisor", prUrl="https://github.com/dono/repo/pull/9")])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "saida_invalida")

    def test_desenho_devolve_o_html_e_nunca_entrega(self):
        f, gh = FlowFalso([tarefa(tipoDaEtapa="desenho", instrucoes="DESENHA a tela de custos")]), GitHubFalso()
        self.worker(f, gh).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual(r["tipo"], "desenho")
        self.assertIn("<h1>Custos</h1>", r["html"])
        self.assertEqual(gh.abertos, [])
        self.assertNotIn("fabrica/22222222", git("branch", "--list", cwd=self.remoto))

    def test_desenho_sem_arquivo_e_sem_pr(self):
        f = FlowFalso([tarefa(tipoDaEtapa="desenho", instrucoes="nada")])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "sem_pr", "motivo": "desenho_sem_arquivo"})

    def test_ajuste_do_desenho_vai_no_pedido(self):
        p = worker.montar_pedido(tarefa(tipoDaEtapa="desenho", instrucoes="Desenhe.", correcao="Botão maior"))
        self.assertIn("Ajuste pedido pelo dono", p)
        self.assertIn("Botão maior", p)
        self.assertIn(worker.ARQUIVO_DO_DESENHO, p)

    def test_modelo_da_regra_vai_ao_claude_e_modelo_desconhecido_e_recusado(self):
        f = FlowFalso([tarefa(modelo="opus", instrucoes="nada")])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["motivo"], "sem_mudancas")
        f = FlowFalso([tarefa(modelo="gpt-qualquer", instrucoes="nada")])
        self.worker(f).ciclo()
        r = f.enviados[0][1]["resultado"]
        self.assertEqual(r["tipo"], "erro_de_configuracao")
        self.assertIn("gpt-qualquer", r["motivo"])

    def _pr_atras_da_base(self, conflito: bool):
        """Branch da etapa no remoto e a base andando depois dela (com ou sem conflito no LEIA.md)."""
        trabalho = pathlib.Path(tempfile.mkdtemp()) / "t"
        git("clone", "-q", str(self.remoto), str(trabalho), cwd=trabalho.parent)
        cfg_git = ["-c", "user.name=t", "-c", "user.email=t@t"]
        git("checkout", "-qb", "fabrica/22222222", cwd=trabalho)
        (trabalho / "LEIA.md").write_text("do branch\n")
        git(*cfg_git, "commit", "-qam", "branch", cwd=trabalho)
        git("push", "-q", "origin", "fabrica/22222222", cwd=trabalho)
        git("checkout", "-q", "main", cwd=trabalho)
        (trabalho / ("LEIA.md" if conflito else "base.txt")).write_text("da base\n")
        git("add", "-A", cwd=trabalho)
        git(*cfg_git, "commit", "-qm", "base", cwd=trabalho)
        git("push", "-q", "origin", "main", cwd=trabalho)

    def test_correcao_no_pr_existente_atualiza_o_branch_com_a_base(self):
        self._pr_atras_da_base(conflito=False)
        pr = "https://github.com/dono/repo/pull/9"
        f = FlowFalso([tarefa(instrucoes="nada", prUrl=pr, correcao="o GitHub recusou o merge")])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")
        juntou = subprocess.run(
            ["git", "merge-base", "--is-ancestor", "main", "fabrica/22222222"], cwd=self.remoto
        ).returncode
        self.assertEqual(juntou, 0)

    def test_conflito_que_o_agente_nao_resolve_nao_e_entregue(self):
        self._pr_atras_da_base(conflito=True)
        antes = git("rev-parse", "fabrica/22222222", cwd=self.remoto)
        pr = "https://github.com/dono/repo/pull/9"
        f = FlowFalso([tarefa(instrucoes="ESCREVE", prUrl=pr, correcao="o GitHub recusou o merge")])
        self.worker(f).ciclo()
        resultado = f.enviados[0][1]["resultado"]
        self.assertEqual(resultado["tipo"], "saida_invalida")
        self.assertIn("LEIA.md", resultado["motivo"])
        self.assertEqual(git("rev-parse", "fabrica/22222222", cwd=self.remoto), antes)

    def test_conflito_do_pr_de_sessao_e_resolvido_no_ramo_da_sessao(self):
        """06/12/2026: o conflito do PR de sessão é da Fábrica. O agente trabalha no ramo da sessão (nunca abre outro
        PR) e a checagem de escopo vale só para o que ele mexeu: o PR da sessão já foi revisado como um todo."""
        trabalho = pathlib.Path(tempfile.mkdtemp()) / "t"
        git("clone", "-q", str(self.remoto), str(trabalho), cwd=trabalho.parent)
        cfg_git = ["-c", "user.name=t", "-c", "user.email=t@t"]
        git("checkout", "-qb", "sessao/plano", cwd=trabalho)
        (trabalho / "LEIA.md").write_text("do branch\n")
        (trabalho / ".fabrica" / "planejamento").mkdir(parents=True)
        (trabalho / ".fabrica" / "planejamento" / "plano.md").write_text("plano da sessão\n")
        git("add", "-A", cwd=trabalho)
        git(*cfg_git, "commit", "-qm", "sessao", cwd=trabalho)
        git("push", "-q", "origin", "sessao/plano", cwd=trabalho)
        git("checkout", "-q", "main", cwd=trabalho)
        (trabalho / "LEIA.md").write_text("da base\n")
        git(*cfg_git, "commit", "-qam", "base", cwd=trabalho)
        git("push", "-q", "origin", "main", cwd=trabalho)
        pr = "https://github.com/dono/repo/pull/445"
        f, gh = FlowFalso([tarefa(
            instrucoes="RESOLVE", prUrl=pr, branch="sessao/plano", arquivos=["**"],
            correcao="o GitHub recusou o merge: o PR tem conflito com a base.",
        )]), GitHubFalso()
        self.worker(f, gh).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"], {"tipo": "pr_aberto", "prUrl": pr})
        self.assertEqual(gh.abertos, [])
        juntou = subprocess.run(["git", "merge-base", "--is-ancestor", "main", "sessao/plano"], cwd=self.remoto).returncode
        self.assertEqual(juntou, 0)
        self.assertEqual(git("show", "sessao/plano:LEIA.md", cwd=self.remoto), "do branch e da base")
        sem_ramo_da_fabrica = subprocess.run(
            ["git", "rev-parse", "--verify", "-q", "refs/heads/fabrica/22222222"], cwd=self.remoto, capture_output=True
        ).returncode
        self.assertNotEqual(sem_ramo_da_fabrica, 0)

    def test_conflitos_vao_no_pedido(self):
        p = worker.montar_pedido(tarefa(correcao="o GitHub recusou o merge"), conflitos=["src/a.ts", "b.md"])
        self.assertIn("src/a.ts", p)
        self.assertIn("<<<<<<<", p)
        self.assertNotIn("<<<<<<<", worker.montar_pedido(tarefa(correcao="x")))

    def test_correcao_vai_no_pedido(self):
        p = worker.montar_pedido(tarefa(instrucoes="Faça o rodapé.", correcao="CI vermelho; revisão: falta teste"))
        self.assertIn("CI vermelho; revisão: falta teste", p)
        self.assertNotIn("Correção", worker.montar_pedido(tarefa(correcao=None)))

    def test_agente_isolado_roda_pelo_auxiliar_e_e_morto_antes_e_depois(self):
        f = FlowFalso([tarefa(instrucoes="nada")])
        local = workspace.AgenteLocal(self.config.raiz / "agente")
        mortes = []

        class Isolado:
            isolado = True

            def __getattr__(self, nome):
                return getattr(local, nome)

            def comando(self, execucao_id, comando):
                return ["sudo", "-n", "-u", "fabrica", "/usr/local/sbin/fabrica-agente", "rodar", execucao_id, *comando], "/"

            def matar(self):
                mortes.append(1)

        w = worker.Worker(f, self.caixa, GitHubFalso(), workspace.Workspace(self.config.raiz, Isolado()), self.config)
        vistos = []

        def rodar(comando, cwd, ambiente, prazo, cancelar, ao_encerrar=None):
            vistos.append((comando, cwd))
            ao_encerrar()
            return worker.adaptador_claude.Saida("ok", texto="ok")

        w.rodar = rodar
        w.ciclo()
        comando, cwd = vistos[0]
        self.assertEqual(comando[:6], ["sudo", "-n", "-u", "fabrica", "/usr/local/sbin/fabrica-agente", "rodar"])
        self.assertEqual(cwd, "/")
        self.assertEqual(len(mortes), 2)  # antes de rodar e no fim
        self.assertEqual(f.enviados[0][1]["resultado"]["motivo"], "sem_mudancas")

    def test_pedido_leva_as_regras_de_entrega(self):
        p = worker.montar_pedido(tarefa(instrucoes="Faça o rodapé."))
        self.assertTrue(p.startswith("Faça o rodapé."))
        self.assertIn("git push", p)
        self.assertIn("não altere", worker.montar_pedido(tarefa(tipoDaEtapa="leitura")).lower())


    # ------------------------------------------------------------ consertos de publicação (M6)

    def test_worker_so_estudio_nao_pega_conserto(self):
        import dataclasses
        f = FlowFalso([], consertos=[conserto("ESCREVE: falta a variável")])
        w = self.worker(f)
        w.config = dataclasses.replace(self.config, so_estudio=True)
        self.assertEqual(w.ciclo(), "sem_tarefa")
        self.assertEqual(len(f.consertos), 1)

    def test_so_estudio_vem_do_ambiente(self):
        env = {"FABRICA_FLOW_URL": "http://f", "FABRICA_WORKER_TOKEN_ARQUIVO": __file__,
               "FABRICA_GITHUB_TOKEN_ARQUIVO": __file__}
        self.assertFalse(worker.config_.do_ambiente(env).so_estudio)
        self.assertTrue(worker.config_.do_ambiente({**env, "FABRICA_SO_ESTUDIO": "1"}).so_estudio)

    def test_sem_tarefa_pega_o_conserto_e_abre_o_pr(self):
        f, gh = FlowFalso([], consertos=[conserto("ESCREVE: falta a variável")]), GitHubFalso()
        self.assertEqual(self.worker(f, gh).ciclo(), "consertou")
        self.assertEqual(
            f.consertos_enviados,
            [("33333333-aaaa-4bbb-8ccc-000000000003", {"estado": "com_pr", "prUrl": "https://github.com/dono/repo/pull/9", "motivo": None})],
        )
        repo, branch, base, titulo = gh.abertos[0]
        self.assertEqual((repo, branch, base), ("dono/repo", "fabrica/conserto-33333333", "main"))
        self.assertIn("publicação", titulo)
        self.assertEqual(git("ls-tree", "--name-only", branch, cwd=self.remoto).split(), ["LEIA.md", "feito.txt"])

    def test_conserto_sem_mudanca_desiste_com_o_motivo(self):
        f = FlowFalso([], consertos=[conserto()])
        self.assertEqual(self.worker(f).ciclo(), "consertou")
        conserto_id, resultado = f.consertos_enviados[0]
        self.assertEqual((resultado["estado"], resultado["prUrl"]), ("desistiu", None))
        self.assertTrue(resultado["motivo"])

    def test_resultado_do_conserto_que_nao_chegou_vai_no_ciclo_seguinte_sem_rodar_de_novo(self):
        f, gh = FlowFalso([], consertos=[conserto("ESCREVE")]), GitHubFalso()
        f.conserto_fora = 1
        w = self.worker(f, gh)
        self.assertEqual(w.ciclo(), "flow_indisponivel")
        self.assertEqual(w.ciclo(), "sem_tarefa")  # o reenvio vai no começo do ciclo, sem rodar de novo
        self.assertEqual(len(gh.abertos), 1)
        self.assertEqual(f.consertos_enviados[0][1]["estado"], "com_pr")

    def test_a_tarefa_inteira_roda_com_a_trava_do_agente(self):
        f = FlowFalso([tarefa()])
        w = self.worker(f)
        vistas = []
        original = w.executar
        w.executar = lambda t, c: (vistas.append(w.trava_do_agente._is_owned()), original(t, c))[1]
        w.ciclo()
        self.assertEqual(vistas, [True])

    def test_sem_tarefa_e_sem_conserto_continua_sem_tarefa(self):
        self.assertEqual(self.worker(FlowFalso([])).ciclo(), "sem_tarefa")


    def test_motivo_do_conserto_cabe_em_300_unidades_utf16(self):
        motivo = worker._desistiu("😀" * 400)["motivo"]
        self.assertLessEqual(len(motivo.encode("utf-16-le")) // 2, 300)

    def test_resultado_pendente_do_conserto_vai_antes_da_proxima_tarefa(self):
        f, gh = FlowFalso([], consertos=[conserto("ESCREVE")]), GitHubFalso()
        f.conserto_fora = 1
        w = self.worker(f, gh)
        self.assertEqual(w.ciclo(), "flow_indisponivel")
        f.tarefas.append(tarefa(instrucoes="só lê"))
        w.ciclo()
        self.assertEqual(f.consertos_enviados[0][1]["estado"], "com_pr")

    def test_conserto_cancelado_pelo_encerramento_nao_e_contado(self):
        f = FlowFalso([], consertos=[conserto("DEMORA")])
        w = self.worker(f)
        threading.Timer(0.5, lambda: w._cancelar_atual and w._cancelar_atual.set()).start()
        self.assertEqual(w.ciclo(), "sem_tarefa")
        self.assertEqual(f.consertos_enviados, [])

    def test_limite_de_uso_desiste_dizendo_o_motivo(self):
        f = FlowFalso([], consertos=[conserto("LIMITE")])
        self.worker(f).ciclo()
        self.assertIn("limite de uso", f.consertos_enviados[0][1]["motivo"])


class AgenteDeContaFalso(workspace.AgenteLocal):
    """Agente local que registra qual conta rodou e responde `conferir` como mandado."""

    def __init__(self, base, chave, conferido=None, rodadas=None):
        super().__init__(base)
        self.chave = chave
        self.conferido = conferido or {"login": True, "assinatura": True}
        self.rodadas = rodadas if rodadas is not None else []
        self.conferencias = 0

    def conferir(self, executor):
        self.conferencias += 1
        if isinstance(self.conferido, Exception):
            raise self.conferido
        return self.conferido

    def comando(self, execucao_id, comando):
        self.rodadas.append((self.chave, comando[0]))
        return super().comando(execucao_id, comando)


class ContasTest(unittest.TestCase):
    """P3c: o worker roda o agente da conta que o Flow escolheu e declara só as contas com login bom."""

    setUp = WorkerTest.setUp

    def _com_contas(self, conferidos=None):
        conferidos = conferidos or {}
        self.rodadas = []
        self.config.contas = {
            "fabrica": cfg.Conta("fabrica", "claude", FALSO, ("opus", "sonnet", "haiku")),
            "fabrica-reserva": cfg.Conta("fabrica-reserva", "claude", FALSO, ("opus", "sonnet")),
        }
        base = self.config.raiz.parent
        self.agentes = {
            chave: AgenteDeContaFalso(base / f"agente-{chave}", chave, conferidos.get(chave), self.rodadas)
            for chave in self.config.contas
        }

    def worker(self, flow_falso, gh=None):
        agentes = getattr(self, "agentes", None)
        ws = workspace.Workspace(self.config.raiz, agentes["fabrica"] if agentes else None)
        return worker.Worker(flow_falso, self.caixa, gh or GitHubFalso(), ws, self.config, agentes=agentes)

    def test_tarefa_da_reserva_roda_no_agente_da_reserva(self):
        self._com_contas()
        f = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet")])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [("fabrica-reserva", FALSO)])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")

    def test_sem_conta_na_tarefa_roda_na_padrao(self):
        self._com_contas()
        f = FlowFalso([tarefa()])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [("fabrica", FALSO)])

    def test_conta_que_o_worker_nao_tem_vira_erro_de_configuracao_e_nada_roda(self):
        self._com_contas()
        f = FlowFalso([tarefa(conta="fabrica-codex", executor="codex", modelo="gpt-6.2-sol")])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [])
        resultado = f.enviados[0][1]["resultado"]
        self.assertEqual(resultado["tipo"], "erro_de_configuracao")
        self.assertIn("fabrica-codex", resultado["motivo"])

    def test_modelo_fora_da_lista_da_conta_e_recusado(self):
        self._com_contas()
        f = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="haiku")])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "erro_de_configuracao")

    def test_declara_so_as_contas_com_login_de_assinatura(self):
        self._com_contas({"fabrica-reserva": {"login": True, "assinatura": False}})
        f = FlowFalso([])
        w = self.worker(f)
        w.ciclo()
        self.assertEqual(f.contas, "fabrica")

    def test_conferencia_que_falha_omite_a_conta_e_repete_depois_de_10_min(self):
        self._com_contas({"fabrica": workspace.ErroDoAgente("sem sudo")})
        f = FlowFalso([])
        w = self.worker(f)
        w.ciclo()
        w.ciclo()
        self.assertEqual(f.contas, "fabrica-reserva")
        self.assertEqual(self.agentes["fabrica"].conferencias, 1)
        w._contas_conferidas_em -= 601
        w.ciclo()
        self.assertEqual(self.agentes["fabrica"].conferencias, 2)


class ContasExtrasTest(unittest.TestCase):
    setUp = WorkerTest.setUp
    _com_contas = ContasTest._com_contas
    worker = ContasTest.worker

    def test_auxiliar_antigo_sem_conferir_nao_manda_o_cabecalho(self):
        erro = workspace.ErroDoAgente("fabrica-agente conferir falhou (código 2): comando desconhecido: conferir")
        self._com_contas({"fabrica": erro, "fabrica-reserva": erro})
        f = FlowFalso([tarefa()])
        self.worker(f).ciclo()
        self.assertIsNone(f.contas)
        self.assertEqual(self.rodadas, [("fabrica", FALSO)])  # segue como antes, na padrão

    # ---- login que vence no meio do dia: a conta sai das declaradas (07/12/2026: dois workers seguraram a fila)

    FALHA_DE_LOGIN = "Failed to authenticate: OAuth session expired and could not be refreshed"

    def _falhar_no_login(self, w, motivo=None):
        w.rodar = lambda *a, **kw: adaptador_claude.Saida("falha_tecnica", motivo=motivo or self.FALHA_DE_LOGIN)

    def test_login_vencido_numa_tarefa_tira_a_conta_das_declaradas_no_pedido_seguinte(self):
        self._com_contas({"fabrica-reserva": {"login": True, "assinatura": True}})
        f = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet")])
        w = self.worker(f)
        self._falhar_no_login(w)
        w.ciclo()
        self.assertEqual(f.contas, "fabrica,fabrica-reserva")  # o pedido que trouxe a tarefa ainda a declarava
        self.assertIn("Failed to authenticate", f.enviados[0][1]["resultado"]["motivo"])
        w.ciclo()
        self.assertEqual(f.contas, "fabrica")
        # e o worker recusa a conta se o Flow ainda mandar tarefa nela
        f.tarefas.append(tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet"))
        w.ciclo()
        self.assertEqual(f.enviados[-1][1]["resultado"]["tipo"], "erro_de_configuracao")

    def test_login_vencido_numa_tarefa_vai_no_pedido_seguinte_ao_flow(self):
        self._com_contas({"fabrica-reserva": {"login": True, "assinatura": True}})
        f = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet")])
        w = self.worker(f)
        self._falhar_no_login(w)
        w.ciclo()
        self.assertFalse(f.login_vencido)  # o pedido que trouxe a tarefa ainda não tinha o aviso
        w.ciclo()
        self.assertEqual(f.login_vencido, "fabrica-reserva")

    def test_a_conta_volta_a_ser_declarada_depois_da_espera(self):
        self._com_contas({"fabrica-reserva": {"login": True, "assinatura": True}})
        f = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet")])
        w = self.worker(f)
        self._falhar_no_login(w)
        w.ciclo()
        w._login_vencido["fabrica-reserva"] -= worker.ESPERA_DO_LOGIN_VENCIDO_S + 1
        w._contas_conferidas_em = 0.0
        w.ciclo()
        self.assertEqual(f.contas, "fabrica,fabrica-reserva")

    def test_sem_nenhuma_conta_com_login_declara_vazio_em_vez_de_calar(self):
        self._com_contas({"fabrica-reserva": {"login": True, "assinatura": True}})
        f = FlowFalso([tarefa(), tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet")])
        w = self.worker(f)
        self._falhar_no_login(w)
        w.ciclo()
        w.ciclo()
        w.ciclo()
        self.assertEqual(f.contas, "")

    def test_auxiliar_antigo_com_login_vencido_passa_a_declarar_so_as_que_valem(self):
        erro = workspace.ErroDoAgente("fabrica-agente conferir falhou (código 2): comando desconhecido: conferir")
        self._com_contas({"fabrica": erro, "fabrica-reserva": erro})
        f = FlowFalso([tarefa()])
        w = self.worker(f)
        self._falhar_no_login(w)
        w.ciclo()
        self.assertIsNone(f.contas)
        w.ciclo()
        self.assertEqual(f.contas, "fabrica-reserva")

    def test_falha_que_nao_e_de_login_nao_tira_a_conta(self):
        self.assertFalse(worker.eh_login_vencido({"tipo": "falha_tecnica", "motivo": "prazo de 3600 s estourado"}))
        self.assertFalse(worker.eh_login_vencido({"tipo": "sem_pr", "motivo": "Failed to authenticate"}))
        self.assertFalse(worker.eh_login_vencido(None))
        for motivo in (self.FALHA_DE_LOGIN, "Invalid API key · Please run /login", "API Error: 401 authentication_error"):
            self.assertTrue(worker.eh_login_vencido({"tipo": "falha_tecnica", "motivo": motivo}), motivo)
        self._com_contas({"fabrica-reserva": {"login": True, "assinatura": True}})
        f = FlowFalso([tarefa()])
        w = self.worker(f)
        self._falhar_no_login(w, "o agente caiu")
        w.ciclo()
        w.ciclo()
        self.assertEqual(f.contas, "fabrica,fabrica-reserva")

    def test_conta_sem_assinatura_nao_roda_mesmo_se_o_flow_mandar(self):
        self._com_contas({"fabrica-reserva": {"login": True, "assinatura": False}})
        f = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet")])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "erro_de_configuracao")

    def _com_conta_api(self, conferido_api, conferido_reserva=None):
        self._com_contas({"fabrica-reserva": conferido_reserva} if conferido_reserva else None)
        base = self.config.raiz.parent
        self.config.contas["fabrica-api"] = cfg.Conta("fabrica-api", "claude", FALSO, ("opus", "sonnet"), "api")
        self.agentes["fabrica-api"] = AgenteDeContaFalso(base / "agente-fabrica-api", "fabrica-api", conferido_api,
                                                         self.rodadas)
        self.agentes["fabrica-api"].isolado = True  # a chave só roda em agente isolado (como na produção)

    def test_conta_api_com_a_chave_e_declarada_e_executa(self):
        """Tarefa 8: a conta `api` vale pelo `api` do conferir; o login de assinatura não conta para ela."""
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        f = FlowFalso([tarefa(conta="fabrica-api", executor="claude", modelo="sonnet", orcamentoUsd=40.0,
                           chaveApi=CHAVE)])
        self.worker(f).ciclo()
        self.assertEqual(f.contas, "fabrica,fabrica-reserva,fabrica-api")
        self.assertEqual(self.rodadas, [("fabrica-api", FALSO)])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")

    def test_conta_api_no_agente_isolado_de_verdade_e_declarada(self):
        """Revisão final C1: passa pelo `AgenteIsolado.conferir` real (o JSON do auxiliar), não pelo falso."""
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        self.agentes["fabrica-api"] = workspace.AgenteIsolado("fabrica-api", auxiliar="/usr/local/sbin/fabrica-agente")

        def auxiliar(args, *a, **k):
            return subprocess.CompletedProcess(args, 0, b'{"login": false, "assinatura": false, "api": true}', b"")

        w = self.worker(FlowFalso([]))
        with mock.patch.object(workspace.subprocess, "run", auxiliar):
            self.assertEqual(w.contas_declaradas(), "fabrica,fabrica-reserva,fabrica-api")

    def test_conta_api_sem_a_chave_nao_e_declarada_nem_roda(self):
        for conferido in ({"login": False, "assinatura": False, "api": False},
                          {"login": True, "assinatura": True, "api": False},
                          {"login": True, "assinatura": True}):
            with self.subTest(conferido=conferido):
                self._com_conta_api(conferido)
                f = FlowFalso([tarefa(conta="fabrica-api", executor="claude", modelo="sonnet")])
                self.worker(f).ciclo()
                self.assertEqual(f.contas, "fabrica,fabrica-reserva")
                self.assertEqual(self.rodadas, [])
                self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "erro_de_configuracao")

    def test_conta_api_sem_orcamento_e_erro_de_configuracao_e_nada_roda(self):
        """Revisão final I1: na chave de API, tarefa sem `orcamentoUsd` não roda (sem limite de gasto)."""
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        f = FlowFalso([tarefa(conta="fabrica-api", executor="claude", modelo="sonnet")])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [])
        resultado = f.enviados[0][1]["resultado"]
        self.assertEqual(resultado["tipo"], "erro_de_configuracao")
        self.assertIn("conta da chave de API sem orçamento", resultado["motivo"])

    def test_rodar_agente_na_conta_api_sem_orcamento_e_recusado(self):
        """Revisão final I1: a mesma barreira no ponto que roda o agente (defesa em profundidade)."""
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        w = self.worker(FlowFalso([]))
        w._conta, w._orcamento = self.config.contas["fabrica-api"], None
        saida = w._rodar_agente(["claude"], None, threading.Event())
        self.assertEqual(saida.tipo, "falha_tecnica")
        self.assertIn("conta da chave de API sem orçamento", saida.motivo)
        self.assertEqual(self.rodadas, [])

    def _tarefa_da_chave(self, **extra):
        return tarefa(conta="fabrica-api", executor="claude", modelo="sonnet", orcamentoUsd=40.0, chaveApi=CHAVE, **extra)

    def test_conta_api_sem_a_chave_na_tarefa_e_falha_tecnica_e_nada_roda(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        f = FlowFalso([tarefa(conta="fabrica-api", executor="claude", modelo="sonnet", orcamentoUsd=40.0)])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"],
                         {"tipo": "falha_tecnica", "motivo": "tarefa da chave de API sem a chave"})

    def test_chave_malformada_vale_como_ausente(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        f = FlowFalso([tarefa(conta="fabrica-api", executor="claude", modelo="sonnet", orcamentoUsd=40.0,
                              chaveApi="sk-ant-curta\nsegunda linha")])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"]["motivo"], "tarefa da chave de API sem a chave")

    def test_chave_em_agente_sem_isolamento_e_recusada_sem_rodar(self):
        """Revisão final: sem o auxiliar isolado ninguém tira a chave da entrada; não roda."""
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        self.agentes["fabrica-api"].isolado = False
        f = FlowFalso([self._tarefa_da_chave()])
        w = self.worker(f)
        chamadas = []
        w.rodar = lambda *a, **kw: chamadas.append(kw)
        w.ciclo()
        self.assertEqual(chamadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"],
                         {"tipo": "falha_tecnica", "motivo": "chave de API exige agente isolado"})

    def test_chave_vai_como_segredo_ao_rodar_e_nao_ao_comando(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        f = FlowFalso([self._tarefa_da_chave()])
        w = self.worker(f)
        chamadas = []
        original = w.rodar
        w.rodar = lambda cmd, cwd, amb, *a, **kw: (chamadas.append((cmd, amb, kw)), original(cmd, cwd, amb, *a, **kw))[1]
        w.ciclo()
        cmd, amb, kw = chamadas[0]
        self.assertEqual(kw["segredo"], CHAVE)
        self.assertNotIn(CHAVE, " ".join(cmd))
        self.assertNotIn(CHAVE, "".join(f"{k}={v}" for k, v in amb.items()))

    def test_saida_e_erro_com_a_chave_chegam_ao_flow_so_com_chave_entre_colchetes(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        f = FlowFalso([self._tarefa_da_chave()])
        w = self.worker(f)
        w.rodar = lambda *a, **kw: adaptador_claude.Saida(
            "falha_tecnica", texto=f"usei {CHAVE} aqui", motivo=f"401 com {CHAVE}", custo_usd=0.5)
        w.ciclo()
        envio = f.enviados[0][1]
        self.assertNotIn(CHAVE, json.dumps(envio))
        self.assertIn("[chave]", envio["resultado"]["motivo"])
        self.assertEqual(self.caixa.pendentes(), [])

    def test_excecao_com_a_chave_na_mensagem_e_mascarada(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        f = FlowFalso([self._tarefa_da_chave()])
        w = self.worker(f)

        def explode(*a, **kw):
            raise RuntimeError(f"falhou com {CHAVE}")

        w.rodar = explode
        w.ciclo()
        envio = f.enviados[0][1]
        self.assertNotIn(CHAVE, json.dumps(envio))
        self.assertIn("[chave]", envio["resultado"]["motivo"])

    def test_pacote_do_agente_com_a_chave_e_falha_tecnica_e_nada_e_commitado(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True})

        class Vazador(AgenteDeContaFalso):
            isolado = True

            def entregar(self, execucao_id):
                (self.pasta(execucao_id) / "vazou.txt").write_text(f"token={CHAVE}\n")
                return super().entregar(execucao_id)

        base = self.config.raiz.parent
        self.agentes["fabrica-api"] = Vazador(base / "agente-vaza", "fabrica-api",
                                              {"login": False, "assinatura": False, "api": True}, self.rodadas)
        f, gh = FlowFalso([self._tarefa_da_chave()]), GitHubFalso()
        self.worker(f, gh).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"],
                         {"tipo": "falha_tecnica", "motivo": "pacote com a chave de API"})
        self.assertEqual(gh.abertos, [])
        self.assertEqual(git("branch", "--list", "fabrica/*", cwd=self.remoto), "")

    def test_entrega_com_o_token_de_longa_duracao_da_conta_e_recusada(self):
        valor = "sk-ant-oat01-" + "t" * 40
        boa = {"login": True, "assinatura": True, "api": False}
        self._com_contas({"fabrica-reserva": boa})

        class Vazador(AgenteDeContaFalso):
            def token(self):
                return valor

            def entregar(self, execucao_id):
                (self.pasta(execucao_id) / "ambiente.txt").write_text(f"CLAUDE_CODE_OAUTH_TOKEN={valor}\n")
                return super().entregar(execucao_id)

        base = self.config.raiz.parent
        self.agentes["fabrica-reserva"] = Vazador(base / "agente-token", "fabrica-reserva", boa, self.rodadas)
        f, gh = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet")]), GitHubFalso()
        w = self.worker(f, gh)
        w.ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"],
                         {"tipo": "falha_tecnica", "motivo": "pacote com a chave de API"})
        self.assertEqual(gh.abertos, [])
        self.assertEqual(git("branch", "--list", "fabrica/*", cwd=self.remoto), "")
        self.assertIsNone(w.workspace.token_da_conta)

    def test_conserto_com_o_token_da_conta_no_pacote_nao_e_enviado(self):
        valor = "sk-ant-oat01-" + "t" * 40
        self._com_contas()

        class Vazador(AgenteDeContaFalso):
            def token(self):
                return valor

            def entregar(self, execucao_id):
                (self.pasta(execucao_id) / "ambiente.txt").write_text(f"CLAUDE_CODE_OAUTH_TOKEN={valor}\n")
                return super().entregar(execucao_id)

        base = self.config.raiz.parent
        self.agentes["fabrica"] = Vazador(base / "agente-conserto", "fabrica", None, self.rodadas)
        f, gh = FlowFalso([], consertos=[conserto("ESCREVE")]), GitHubFalso()
        w = self.worker(f, gh)
        w.ciclo()
        self.assertEqual(gh.abertos, [])
        self.assertEqual(git("branch", "--list", "fabrica/*", cwd=self.remoto), "")
        self.assertIsNone(w.workspace.token_da_conta)

    def test_chave_volta_a_none_depois_da_tarefa_e_no_conserto(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        f = FlowFalso([self._tarefa_da_chave()], consertos=[conserto("ESCREVE")])
        w = self.worker(f)
        w.ciclo()
        self.assertIsNone(w._chave)
        self.assertIsNone(w.workspace.segredo)
        chamadas = []
        original = w.rodar
        w.rodar = lambda cmd, cwd, amb, *a, **kw: (chamadas.append(kw), original(cmd, cwd, amb, *a, **kw))[1]
        w._definir_chave(CHAVE)  # sobra de uma tarefa: o conserto não pode herdar
        w.ciclo()
        self.assertIsNone(w._chave)
        self.assertNotIn("segredo", chamadas[0])

    def test_mascarar(self):
        self.assertEqual(worker.mascarar(f"a {CHAVE} b {CHAVE}", CHAVE), "a [chave] b [chave]")
        self.assertEqual(worker.mascarar("texto", None), "texto")

    def test_chave_cortada_pelo_limite_do_motivo_nao_deixa_pedaco(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        chave = "sk-ant-" + "Zq9_" * 8
        f = FlowFalso([tarefa(conta="fabrica-api", executor="claude", modelo="sonnet", orcamentoUsd=40.0,
                              chaveApi=chave)])
        w = self.worker(f)

        def explode(*a, **kw):
            sobra = worker.LIMITE_DO_MOTIVO - len("erro no worker: RuntimeError: ") - 25
            raise RuntimeError("p" * sobra + chave)  # o corte cairia 25 caracteres dentro da chave

        w.rodar = explode
        w.ciclo()
        enviado = json.dumps(f.enviados[0][1])
        for n in range(20, len(chave)):
            self.assertNotIn(chave[:n], enviado)

    def test_chave_em_conta_que_nao_e_de_api_e_recusada_sem_rodar_o_agente(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True})
        f = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet", chaveApi=CHAVE)])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"],
                         {"tipo": "falha_tecnica", "motivo": "chave de API em conta que não é de API"})
        w = self.worker(FlowFalso([]))
        w._chave = CHAVE
        s = w._rodar_agente(["claude"], None, threading.Event())
        self.assertEqual(s.motivo, "chave de API em conta que não é de API")

    def test_conta_de_assinatura_sem_assinatura_nao_vale_pela_chave(self):
        self._com_conta_api({"login": False, "assinatura": False, "api": True},
                            {"login": False, "assinatura": False, "api": True})
        f = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet")])
        self.worker(f).ciclo()
        self.assertEqual(f.contas, "fabrica,fabrica-api")
        self.assertEqual(self.rodadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "erro_de_configuracao")

    def test_excecao_na_tarefa_devolve_o_agente_padrao(self):
        self._com_contas()
        f = FlowFalso([tarefa(conta="fabrica-reserva", executor="claude", modelo="sonnet")])
        w = self.worker(f)
        w._executar = lambda t, c: (_ for _ in ()).throw(RuntimeError("caiu"))
        w.ciclo()
        self.assertIs(w.workspace.agente, self.agentes["fabrica"])
        self.assertEqual(w._conta.chave, "fabrica")
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "falha_tecnica")


CODEX_FALSO = str(pathlib.Path(__file__).resolve().parent / "codex_falso.py")
AGY_FALSO = str(pathlib.Path(__file__).resolve().parent / "agy_falso.py")


class ExecutoresTest(unittest.TestCase):
    """P3d: Codex e Antigravity fazem a etapa pelo adaptador deles; planejar e revisar ficam com o Claude."""

    setUp = WorkerTest.setUp
    worker = ContasTest.worker

    def _com_outros(self):
        import sys as _sys

        self.rodadas = []
        self.config.contas = {
            "fabrica": cfg.Conta("fabrica", "claude", FALSO, ("opus", "sonnet")),
            # os falsos rodam pelo Python (o binário real é o executável do CLI)
            "fabrica-codex": cfg.Conta("fabrica-codex", "codex", CODEX_FALSO, ("gpt-6.2-sol",)),
            "fabrica-agy": cfg.Conta("fabrica-agy", "agy", AGY_FALSO, ("gemini-4-neon-high",)),
        }
        base = self.config.raiz.parent
        self.agentes = {c: AgenteDeContaFalso(base / f"agente-{c}", c, None, self.rodadas) for c in self.config.contas}
        del _sys

    def test_codex_implementa_e_abre_pr(self):
        self._com_outros()
        f, gh = FlowFalso([tarefa(conta="fabrica-codex", executor="codex", modelo="gpt-6.2-sol")]), GitHubFalso()
        self.worker(f, gh).ciclo()
        envio = f.enviados[0][1]
        self.assertEqual(envio["resultado"]["tipo"], "pr_aberto")
        self.assertEqual(envio["tokens"], 100 - 40 + 7)
        self.assertEqual(self.rodadas, [("fabrica-codex", CODEX_FALSO)])

    def test_agy_implementa_e_abre_pr(self):
        self._com_outros()
        f = FlowFalso([tarefa(conta="fabrica-agy", executor="agy", modelo="gemini-4-neon-high")])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")

    def test_cota_do_codex_vira_limite_de_uso(self):
        self._com_outros()
        f = FlowFalso([tarefa(conta="fabrica-codex", executor="codex", modelo="gpt-6.2-sol", instrucoes="LIMITE")])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "limite_de_uso")

    def test_leitura_no_agy_que_tenta_escrever_e_recusada(self):
        self._com_outros()
        f = FlowFalso([tarefa(conta="fabrica-agy", executor="agy", modelo="gemini-4-neon-high", tipoDaEtapa="leitura")])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "falha_tecnica")

    def test_codex_sem_modelo_na_tarefa_usa_o_primeiro_da_conta(self):
        self._com_outros()
        f = FlowFalso([tarefa(conta="fabrica-codex", executor="codex")])
        self.worker(f).ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "pr_aberto")

    def test_worker_aceita_codex_no_conversar_e_recusa_no_planejar(self):
        self._com_outros()
        import testes_estudio as te

        f = FlowFalso([
            tarefa(conta="fabrica-codex", executor="codex", modelo="gpt-6.2-sol", finalidade="conversar",
                   papel="parceiro", tipoDaEtapa="leitura", etapaChave="estudio", repo="", conversa=te.conversa()),
            tarefa(conta="fabrica-codex", executor="codex", modelo="gpt-6.2-sol", finalidade="planejar",
                   planejamento={}),
        ])
        w = self.worker(f)
        w.ciclo()
        w.ciclo()
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "turno")
        self.assertEqual(f.enviados[1][1]["resultado"]["tipo"], "erro_de_configuracao")
        self.assertEqual(self.rodadas, [("fabrica-codex", CODEX_FALSO)])

    def test_criticar_e_revisar_continuam_so_do_claude(self):
        self._com_outros()
        f = FlowFalso([tarefa(conta="fabrica-agy", executor="agy", modelo="gemini-4-neon-high", finalidade="criticar",
                              planejamento={})])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "erro_de_configuracao")

    def test_revisar_no_codex_e_recusado(self):
        self._com_outros()
        f = FlowFalso([tarefa(conta="fabrica-codex", executor="codex", modelo="gpt-6.2-sol", finalidade="revisar",
                              sha="a" * 40, prUrl="https://github.com/dono/repo/pull/1")])
        self.worker(f).ciclo()
        self.assertEqual(self.rodadas, [])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "erro_de_configuracao")



class EspecialistaNoWorkerTest(unittest.TestCase):
    """E12: a finalidade `especialista` chega ao `estudio.turno` com o prompt do especialista."""

    setUp = WorkerTest.setUp
    worker = WorkerTest.worker

    def test_finalidade_especialista_chega_ao_estudio_turno(self):
        import estudio

        chamadas = []

        def turno(tarefa, *a, **kw):
            chamadas.append((tarefa["finalidade"], kw.get("prompt")))
            return {"tipo": "turno", "modelo": "sonnet", "saida": {"mensagem": "ok"}}

        especialista = {"papel": "seguranca", "pergunta": "", "repositorio": None, "ideia": {"titulo": "Agenda"}}
        f = FlowFalso([tarefa(finalidade="especialista", papel="especialista", tipoDaEtapa="leitura", repo="",
                              modelo="sonnet", especialista=especialista)])
        with mock.patch.object(estudio, "turno", side_effect=turno):
            self.worker(f).ciclo()
        self.assertEqual(chamadas, [("especialista", estudio.PROMPTS["especialista"])])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "turno")


class ContasDoAmbienteTest(unittest.TestCase):
    def test_isolamento_e_vaga_do_aparelho(self):
        self.assertEqual(cfg._isolamento({}), "usuario")
        self.assertEqual(cfg._isolamento({"FABRICA_ISOLAMENTO": "caixa"}), "caixa")
        with self.assertRaises(ValueError):
            cfg._isolamento({"FABRICA_ISOLAMENTO": "nenhum"})
        self.assertIsNone(cfg._vaga({}))
        self.assertEqual(cfg._vaga({"FABRICA_VAGA": "3"}), 3)
        self.assertEqual(cfg._vaga({"FABRICA_VAGA": "12"}), 12)
        for ruim in ("0", "13", "x", "1.5"):
            with self.assertRaises(ValueError):
                cfg._vaga({"FABRICA_VAGA": ruim})

    def test_sem_fabrica_contas_a_conta_e_o_usuario_do_agente(self):
        contas = cfg.contas_do_ambiente({"FABRICA_USUARIO_DO_AGENTE": "fabrica-reserva"}, "/opt/claude/claude-2")
        self.assertEqual(list(contas), ["fabrica-reserva"])
        self.assertEqual(contas["fabrica-reserva"], cfg.Conta("fabrica-reserva", "claude", "/opt/claude/claude-2",
                                                              ("opus", "sonnet", "haiku")))
        self.assertEqual(list(cfg.contas_do_ambiente({}, "claude")), ["fabrica"])

    def test_fabrica_contas_em_json(self):
        env = {"FABRICA_CONTAS": '{"fabrica": {"executor": "claude", "binario": "/opt/claude/claude-2", "modelos": ["opus"]},'
                                 ' "fabrica-codex": {"executor": "codex", "binario": "/opt/codex/codex-1/bin/codex",'
                                 ' "modelos": ["gpt-6.2-sol"]}}'}
        contas = cfg.contas_do_ambiente(env, "claude")
        self.assertEqual(contas["fabrica-codex"].executor, "codex")
        self.assertEqual(contas["fabrica-codex"].modelos, ("gpt-6.2-sol",))

    def test_tipo_da_conta_vale_assinatura_sem_o_campo_e_api_so_com_claude(self):
        contas = cfg.contas_do_ambiente({"FABRICA_CONTAS": '{"fabrica": {"executor": "claude", "binario": "c", "modelos": ["opus"]},'
                                         ' "fabrica-api": {"executor": "claude", "binario": "c", "modelos": ["opus"], "tipo": "api"}}'},
                                        "claude")
        self.assertEqual(contas["fabrica"].tipo, "assinatura")
        self.assertEqual(contas["fabrica-api"].tipo, "api")
        for ruim in ('{"fabrica": {"executor": "claude", "binario": "c", "modelos": ["m"]},'
                     ' "fabrica-codex": {"executor": "codex", "binario": "x", "modelos": ["m"], "tipo": "api"}}',
                     '{"fabrica": {"executor": "claude", "binario": "c", "modelos": ["m"], "tipo": "outro"}}'):
            with self.subTest(ruim=ruim), self.assertRaises(ValueError):
                cfg.contas_do_ambiente({"FABRICA_CONTAS": ruim}, "claude")

    def test_conta_padrao_nunca_e_a_conta_api(self):
        """Revisão final I2: busca, extração e conserto não rodam na chave paga."""
        api = cfg.Conta("fabrica-api", "claude", "c", ("opus",), "api")
        assinatura = cfg.Conta("fabrica", "claude", "c", ("opus",))
        self.assertEqual(cfg.conta_padrao({"fabrica-api": api, "fabrica": assinatura}), "fabrica")
        with self.assertRaises(ValueError):
            cfg.conta_padrao({"fabrica-api": api})
        with self.assertRaises(ValueError):
            cfg.contas_do_ambiente({"FABRICA_CONTAS": '{"fabrica-api": {"executor": "claude", "binario": "c",'
                                                     ' "modelos": ["opus"], "tipo": "api"}}'}, "claude")

    def test_conta_com_nome_ou_executor_invalido_e_recusada(self):
        for ruim in ('nao-e-json', '{"fabrica-codex": {"executor": "codex", "binario": "x", "modelos": ["m"]}}',
                     '{"fabrica": {"executor": "claude", "modelos": ["opus"]}}','{"Root!": {"executor": "claude", "binario": "x", "modelos": []}}',
                     '{"fabrica": {"executor": "outro", "binario": "x", "modelos": []}}'):
            with self.subTest(ruim=ruim), self.assertRaises(ValueError):
                cfg.contas_do_ambiente({"FABRICA_CONTAS": ruim}, "claude")


class TestesLimparVerificacoesOrfas(unittest.TestCase):
    def executor(self, respostas=None, falha=None):
        comandos = []

        def executar(argv, **_):
            comandos.append(argv)
            if falha is not None:
                raise falha
            saida = (respostas or {}).get(tuple(argv[1:3]), "")
            return subprocess.CompletedProcess(argv, 0, saida, "")

        return comandos, executar

    def test_remove_so_conteineres_e_redes_com_o_rotulo_do_dono(self):
        comandos, executar = self.executor({("ps", "-aq"): "c1\nc2\n", ("network", "ls"): "r1\n"})
        worker.limpar_verificacoes_orfas("/srv/fabrica-a", executar=executar)
        self.assertEqual(
            comandos,
            [
                ["docker", "ps", "-aq", "--filter", "label=fabrica.dono=/srv/fabrica-a"],
                ["docker", "rm", "-f", "c1", "c2"],
                ["docker", "network", "ls", "-q", "--filter", "label=fabrica.dono=/srv/fabrica-a"],
                ["docker", "network", "rm", "r1"],
            ],
        )

    def test_nada_do_dono_nao_remove_nada(self):
        comandos, executar = self.executor()
        worker.limpar_verificacoes_orfas("/srv/fabrica-a", executar=executar)
        self.assertEqual([c[1] for c in comandos], ["ps", "network"])
        self.assertFalse(any("rm" in c for c in comandos))

    def test_falha_do_docker_nao_impede_o_worker_de_subir(self):
        comandos, executar = self.executor(falha=FileNotFoundError("docker"))
        worker.limpar_verificacoes_orfas("/srv/fabrica-a", executar=executar)  # não lança
        self.assertEqual(len(comandos), 2)

    def test_dono_vazio_nao_limpa_nada(self):
        comandos, executar = self.executor()
        worker.limpar_verificacoes_orfas("", executar=executar)
        self.assertEqual(comandos, [])

    def test_dono_da_verificacao_e_a_raiz_resolvida(self):
        self.assertEqual(worker.dono_da_verificacao(pathlib.Path("/tmp/../tmp/x")), str(pathlib.Path("/tmp/x").resolve()))


if __name__ == "__main__":
    unittest.main()


class DespachoDoEstudioTest(unittest.TestCase):
    setUp = WorkerTest.setUp
    worker = WorkerTest.worker

    def test_worker_despacha_finalidade_desenhar_para_estudio_desenhar(self):
        import estudio
        chamadas = []
        original = estudio.desenhar

        def falso(t, ws, rodar_agente, claude, modelo, cancelar, prazo_s, **_):
            chamadas.append((t["execucaoId"], modelo, prazo_s))
            return {"tipo": "turno", "modelo": modelo, "saida": {"html": "<main/>"}}

        estudio.desenhar = falso
        try:
            self.config.prazo_da_conversa_s = 77
            f = FlowFalso([tarefa(finalidade="desenhar", papel="designer", tipoDaEtapa="desenho",
                                  etapaChave="estudio", repo="", modelo="opus",
                                  desenho={"pacote": {}, "html": "<main/>"})])
            self.worker(f).ciclo()
        finally:
            estudio.desenhar = original
        self.assertEqual(chamadas, [("11111111-aaaa-4bbb-8ccc-000000000001", "opus", 77)])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "turno")

    def test_worker_despacha_criticar_plano_para_estudio_turno_com_o_prompt_e_o_pacote_dele(self):
        import estudio
        chamadas = []
        original = estudio.turno

        def falso(t, *args, **kw):
            chamadas.append((t["finalidade"], kw.get("prompt"), kw.get("campo")))
            return {"tipo": "turno", "modelo": "sonnet", "saida": {"veredito": "aprovado"}}

        estudio.turno = falso
        try:
            f = FlowFalso([tarefa(finalidade="criticar_plano", papel="critico", tipoDaEtapa="leitura",
                                  etapaChave="estudio", repo="", modelo="sonnet",
                                  criticaDoPlano={"repositorio": None})])
            self.worker(f).ciclo()
        finally:
            estudio.turno = original
        self.assertEqual(chamadas, [("criticar_plano", estudio.PROMPTS["criticar_plano"], "criticaDoPlano")])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "turno")

    def test_worker_despacha_finalidade_consolidar_para_estudio_turno_com_o_prompt_dele(self):
        import estudio
        chamadas = []
        original = estudio.turno

        def falso(t, *args, **kw):
            chamadas.append((t["finalidade"], kw.get("prompt"), kw.get("campo")))
            return {"tipo": "turno", "modelo": "opus", "saida": {"tipo": "uma"}}

        estudio.turno = falso
        try:
            f = FlowFalso([tarefa(finalidade="consolidar", papel="parceiro", tipoDaEtapa="leitura",
                                  etapaChave="estudio", repo="", modelo="opus", consolidacao={"repositorio": None})])
            self.worker(f).ciclo()
        finally:
            estudio.turno = original
        self.assertEqual(chamadas, [("consolidar", estudio.PROMPTS["consolidar"], "consolidacao")])
        self.assertEqual(f.enviados[0][1]["resultado"]["tipo"], "turno")


class CacheDaVerificacaoTest(unittest.TestCase):
    def test_pasta_por_repositorio_criada_e_indicada_a_verificacao(self):
        base = pathlib.Path(tempfile.mkdtemp())
        with mock.patch.dict(os.environ, {"FABRICA_PASTA_DO_CACHE": str(base)}):
            pasta = worker.indicar_cache_do_repositorio("dono/repo-x")
            self.assertEqual(pasta, base / "dono__repo-x")
            self.assertTrue(pasta.is_dir())
            self.assertEqual(os.environ["FABRICA_CACHE_DA_VERIFICACAO"], str(pasta))

    def test_nome_de_repositorio_estranho_nao_sai_da_pasta(self):
        base = pathlib.Path(tempfile.mkdtemp())
        with mock.patch.dict(os.environ, {"FABRICA_PASTA_DO_CACHE": str(base)}):
            pasta = worker.indicar_cache_do_repositorio("../../etc")
            self.assertEqual(pasta.parent, base)
