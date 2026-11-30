# Fábrica 2.0 — P3: aceite na oficina (30/11/2026)

Plano: `docs/superpowers/plans/2026-11-30-fabrica-2-0-p3-contas-e-modelos.md`. PRs: #347 (P3a), #349 (P3b), #351 e
#352 (P3c), #354 (P3d), #359 (P3e). Tudo feito no projeto "Fábrica 2.0 — testes" (`PauloRhyanK/fabrica-teste`),
com o OK do dono para desligar a principal por alguns minutos, ligar Codex e Antigravity e aprovar os dois planos.

## Estado na oficina

| Worker | Contas declaradas (`X-Fabrica-Contas`) |
|---|---|
| oficina-1 | `fabrica`, `fabrica-codex`, `fabrica-agy` (`FABRICA_CONTAS` no `worker.env`) |
| oficina-2 | `fabrica-reserva` |
| oficina-3 | `fabrica-3` (mesma assinatura da principal) |

Contas ligadas no Flow depois do aceite: as cinco (decisão do dono: Codex e Antigravity ficam ligados, valendo a D1).

## AC-P3-1 — conta reserva (passou)

Principal desligada (`fabrica` e `fabrica-3`), demanda `[Teste P3] Linha da conta reserva no LEIA-ME`:

| Passo | Conta | Prevista | Resultado |
|---|---|---|---|
| planejar (Opus) | fabrica-reserva | fabrica | turno |
| criticar (Sonnet) | fabrica-reserva | fabrica | turno |
| executar (Sonnet) | fabrica-reserva | fabrica | PR aberto |
| verificar | contêiner (oficina-3) | — | verde |
| revisar (Opus) | fabrica-reserva | fabrica | aprovado |

A troca ficou registrada (`contaPrevista` ≠ `conta`). Religada a principal, os turnos seguintes rodaram em `fabrica` e
`fabrica-3` com `contaPrevista` igual à conta (sem troca), como pede a D6.

## AC-P3-2 — Codex e Antigravity (passou)

| Demanda | Planejar/criticar | Executar | Verificar | Revisar | PR |
|---|---|---|---|---|---|
| Linha do Codex | Claude (`fabrica`) | `fabrica-codex` · gpt-6.2-sol | verde | Claude Opus (`fabrica-reserva`) aprovou | fabrica-teste#5, mergeado |
| Linha do Antigravity | Claude (`fabrica-3`) | `fabrica-agy` · gemini-4-neon-high (2×: a 1ª verificação falhou, a correção passou) | verde na 2ª | Claude Opus aprovou | fabrica-teste#6, mergeado |

O painel de Desempenho mostra `gpt-6.2-sol` e `gemini-4-neon-high` em linhas próprias.

## Pontos abertos

- Os dois planos com "Vai sozinho" esperaram a aprovação do dono (a regra de aprovação automática não liberou;
  não tem relação com o P3). O dono autorizou aprovar em seu nome.
- Desempenho mostra o nome técnico dos modelos do Codex e do Antigravity (sem rótulo amigável).
- Mensagem de cota esgotada do Codex ainda não vista ao vivo; o adaptador entende "in …" e "try again at …".
- P3f (tela "Contas e cotas" e faixa de aviso na Operação) fica para depois; hoje ligar e desligar conta é pelo banco.
