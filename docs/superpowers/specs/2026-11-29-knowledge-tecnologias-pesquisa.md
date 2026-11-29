# Knowledge — pesquisa de tecnologias (oficina: 4 núcleos, ~7 GB RAM, sem GPU)

Data da pesquisa e de acesso a todas as fontes: **29/11/2026**. Números marcados como _estimativa_ não vêm de benchmark publicado no hardware da oficina; medir antes de decidir.

## 1. Busca textual e vetorial no Postgres

**Full-text em português**
- A config embutida `portuguese` (stemmer Snowball) atende. Para ignorar acentos: `CREATE EXTENSION unaccent` (extensão _trusted_, não exige superusuário), copiar a config e mapear `hword, hword_part, word` para `unaccent, portuguese_stem`.
- `unaccent()` não é `IMMUTABLE`; para índice GIN usar wrapper imutável com dicionário explícito (ou coluna `tsvector` gerada/atualizada pelo serviço). Ranking: `ts_rank_cd` + `websearch_to_tsquery`.
- Fonte: https://www.postgresql.org/docs/16/unaccent.html

**pgvector**
- Versão atual: **0.8.7** (README do repositório). 0.8.2 (25/02/2026) corrigiu CVE-2026-3172 (overflow em build paralelo de HNSW) — não usar < 0.8.2.
- Imagens oficiais: `pgvector/pgvector:pg16` (também `0.8.7-pg16`, variantes `-bookworm`/`-trixie`) — base **Debian**, não Alpine.
- Na `postgres:16-alpine`: o `apk add postgresql-pgvector` do README é para o Postgres empacotado pelo Alpine; a imagem oficial compila o Postgres em `/usr/local`, então o caminho seguro é **compilar o pgvector num Dockerfile derivado** (`make && make install` com `build-base`/`clang`/`llvm`) ou trocar para `pgvector/pgvector:pg16`. Atenção na troca: Alpine (musl) → Debian (glibc) muda collation; fazer `REINDEX` dos índices de texto (ou dump/restore).
- Limites: `vector` indexa até 2.000 dims; `halfvec` até 4.000 e ocupa `2·d+8` bytes. Build HNSW é rápido quando o grafo cabe em `maintenance_work_mem`; em Docker, `--shm-size` ≥ esse valor para build paralelo.
- Memória para **100k vetores** (_estimativa_: dados `4·d+8` bytes + ~30–40% de vizinhos HNSW com m=16):

  | dims | tabela (float32) | índice HNSW | com `halfvec` (índice) |
  |---|---|---|---|
  | 384 | ~155 MB | ~200 MB | ~110 MB |
  | 768 | ~310 MB | ~400 MB | ~210 MB |
  | 1024 | ~410 MB | ~530 MB | ~280 MB |

  Conclusão: 100k × 384/768 cabe com folga; `maintenance_work_mem` de 512 MB–1 GB só durante o build.
- Fontes: https://github.com/pgvector/pgvector · https://www.postgresql.org/about/news/pgvector-082-released-3245 · https://pgxn.org/dist/vector/CHANGELOG.html

## 2. Embeddings locais para português (CPU)

| Modelo | Params / dims | Disco | Licença | Qualidade PT |
|---|---|---|---|---|
| `multilingual-e5-small` | 118M / 384 | ~0,5 GB | MIT | boa base; inferior aos maiores |
| `multilingual-e5-base` | 278M / 768 | ~1,1 GB | MIT | boa |
| `paraphrase-multilingual-MiniLM-L12-v2` | 118M / 384 | ~0,5 GB | Apache-2.0 | mais antigo, abaixo do e5 |
| `bge-m3` | 568M / 1024 (8k ctx) | ~2,2 GB | MIT | MTEB-BR **0,6157** |
| `multilingual-e5-large-instruct` | 560M / 1024 | ~2,2 GB | MIT | MTEB-BR **0,6409** |
| `embeddinggemma-300m` | 300M / 768 (MRL 512/256/128), 2k ctx | 622 MB (Ollama ≥ 0.11.10) | Gemma Terms of Use | MTEB-BR **0,6490** |
| `nomic-embed-text-v2-moe` | 475M (305M ativos) / 768 | ~1 GB | Apache-2.0 | multilíngue; sem número PT confirmado |
| `colibri-embed-ptbr` (derivado do EmbeddingGemma) | 157M / 768 | ~300 MB fp16; GGUF Q8 ~229 MB RAM | Gemma | MTEB-BR **0,6501** (autodeclarado) |

- MTEB-BR (22 tarefas nativas pt-BR, 93 modelos): ranking global multilíngue prevê mal o ranking em PT (Spearman 0,75); um modelo aberto e auto-hospedável chega ao primeiro patamar.
- Throughput em 4 núcleos (_estimativa_, trechos de ~256 tokens, ONNX/llama.cpp): small ~50–100 trechos/s; 300M (e5-base/embeddinggemma) ~15–40/s; bge-m3 ~5–15/s. 100k trechos com modelo 300M ≈ 1–2 h, uma vez; incremental depois é desprezível. RAM em uso: ~0,5–1 GB (300M).
- **Recomendação:** `embeddinggemma-300m` via **Ollama** (`/api/embed`), guardando 768 dims em `halfvec` (ou truncando para 384/256 via MRL). Alternativa se a licença Gemma for problema: `multilingual-e5-base` (MIT, prefixos `query:`/`passage:`). Avaliar `colibri-embed-ptbr` num teste com consultas reais antes de adotar (números autodeclarados).
- Fontes: https://ollama.com/library/embeddinggemma · https://huggingface.co/tardellirs/colibri-embed-ptbr · https://arxiv.org/abs/2607.04581 · https://huggingface.co/papers/2607.04071.md · https://arxiv.org/pdf/2509.20354

## 3. Transcrição de reuniões (CPU, 4 núcleos)

- **faster-whisper** (MIT, CTranslate2): int8, VAD Silero embutido (`vad_filter=True`), `BatchedInferencePipeline`, suporta `turbo`. Benchmark oficial (i7-12700K, 8 threads, 13 min, modelo small): int8 **1m42s / 1,5 GB**; batch=8 int8 51s / 3,6 GB; whisper.cpp fp32 2m05s / 1,0 GB.
- **whisper.cpp** (MIT): menor RAM (small ~852 MB, medium ~2,1 GB, large ~3,9 GB; turbo q5_0 = 547 MiB em disco), quantização Q5/Q8, `--vad` com Silero.
- Qualidade PT (zero-shot, large-v3): FLEURS **3,90% WER**, Common Voice **7,17%** (tabela do paper Voxtral). Turbo = large-v3 com 4 camadas de decoder, "perda mínima" segundo a OpenAI; não há WER PT publicado para turbo. Small/medium são visivelmente piores em áudio de reunião (sotaque, ruído).
- Tempo para **1 h de áudio pt-BR** na oficina (_estimativa_ escalando o benchmark acima para 4 núcleos mais lentos e sem batch, para não sufocar o servidor):
  - small int8: ~15–25 min, ~1–1,5 GB
  - large-v3-turbo int8: **~50–90 min**, ~2–2,5 GB
  - medium: similar ou mais lento que turbo, com qualidade menor → não usar.
- **Recomendação:** faster-whisper + `large-v3-turbo` int8, `cpu_threads=3`, VAD ligado, `language="pt"`, na fila do worker em horário ocioso (1 reunião por vez). Rodar `small` só se precisar de rascunho rápido. Diarização (pyannote) fica para depois — pesada em CPU. Medir RTF real com 10 min de áudio antes de fechar.
- Fontes: https://github.com/SYSTRAN/faster-whisper · https://github.com/ggml-org/whisper.cpp · https://arxiv.org/pdf/2507.13264 · https://github.com/SYSTRAN/faster-whisper/issues/1030

## 4. Grafo temporal

**Graphiti (getzep)** — Apache-2.0
- Versão atual **graphiti-core v0.32.1** (24/11/2026); MCP server mcp-v1.1.5. Thoughtworks Radar: _Trial_ (abr/2026).
- Backends: **Neo4j 5.26**, **FalkorDB** (padrão do MCP server; há FalkorDB Lite embutido), Amazon Neptune, **Relate** (embutido, novo na 0.32.1). **Kuzu removido** na v0.32.0. Não suporta Postgres/AGE.
- LLM/embedder: padrão OpenAI; aceita endpoints OpenAI-compatíveis (Ollama, vLLM, llama.cpp, LM Studio) via `OpenAIGenericClient`; embedder Ollama (ex.: `nomic-embed-text`). Cliente Anthropic exige **API key** (pago) — não pode usar o login da assinatura.
- Custo: cada episódio dispara ~**6–10 chamadas de LLM** (extração de entidades, dedupe, fatos, invalidação de arestas, resumos; fonte: espelho da documentação, não oficial); conteúdo denso é fatiado (`CHUNK_TOKEN_SIZE` 3000).
- Modelos pequenos: o README avisa que "very small models frequently emit JSON that doesn't match the requested schema", causando falhas de ingestão; recomenda o modelo mais capaz possível e `SEMAPHORE_LIMIT` baixo.

**Bancos de grafo**
- Neo4j Community: GPLv3; manual atual cita **8 GB** de RAM mínima recomendada (JVM heap + page cache) — inviável junto do resto na oficina.
- FalkorDB: **SSPLv1** (uso interno permitido; não é OSI), módulo Redis em memória; sem número oficial de RAM (pequeno para grafos pequenos, mas é mais um serviço).
- Apache AGE (Postgres nativo): última versão com PG16 é **1.6.0** (set/2025); 1.7.x exige PG17/18, 1.8.0 (ago/2026) só PG18. Na imagem alpine exigiria compilação; Graphiti não usa.

**Vale a pena?** Na escala de um painel de uma pessoa (milhares a dezenas de milhares de entidades), **não**. Uma tabela `relacao(origem, tipo, destino, valido_de, valido_ate, fonte_id)` no Postgres + `WITH RECURSIVE` (2–3 saltos) cobre navegação e histórico temporal, com transação, backup e autorização já existentes. Reavaliar grafo dedicado só se surgirem consultas de caminho profundas/frequentes.

- Fontes: https://github.com/getzep/graphiti · https://github.com/getzep/graphiti/releases · https://mintlify.com/getzep/graphiti/guides/adding-episodes · https://www.thoughtworks.com/en-us/radar/platforms/graphiti · https://neo4j.com/docs/operations-manual/current/installation/requirements · https://github.com/neo4j/neo4j · https://docs.falkordb.com/license.html · https://age.apache.org/release-notes · https://www.enterprisedb.com/docs/pg_extensions/apache_age/rel_notes/apache_age_1.8.0_rel_notes/

## 5. Claude Code (assinatura) como extrator

- `claude -p` é o modo não interativo oficial do próprio Claude Code; `--output-format json --json-schema '<schema>'` devolve o resultado em `structured_output` (checar presença do campo).
- `--bare` **não** usa o login da assinatura ("In bare mode, Claude Code never reads OAuth credentials") — exige `ANTHROPIC_API_KEY`. Portanto, com assinatura: `claude -p` **sem** `--bare`, com `--allowedTools` mínimo (ou nenhum) e `--permission-prompts none`.
- Termos: OAuth é para "ordinary use of Claude Code and other native Anthropic applications"; limites de Pro/Max/Ultra "assume ordinary, individual usage of Claude Code and the Agent SDK"; terceiros não podem rotear pedidos por credenciais de plano nem coletar tokens. Logo: chamar o binário oficial `claude -p` logado com a própria conta é permitido; **extrair o token OAuth para Graphiti/SDKs de terceiros não é**.
- Cobrança: artigo de suporte (atualizado 07/10/2026) — a mudança anunciada para créditos separados foi **pausada**; `claude -p` e Agent SDK logados no plano **consomem o limite da assinatura**.
- Ressalvas: (a) volume alto e automático pode fugir de "uso ordinário individual" — manter extração disparada pelo dono, em lotes pequenos; (b) enviar conteúdo de clientes à Anthropic é envio a terceiro — exige autorização do dono (e, por cliente, quando o contrato pedir).
- Caminho MCP: expor o Knowledge como **servidor MCP** do Flow (buscar, ler, registrar fato/relação) e deixar as sessões normais do Claude Code consultarem e alimentarem a base. Mantém o humano no circuito, não cria pipeline automático e não reutiliza credencial.
- Fontes: https://code.claude.com/docs/en/headless · https://code.claude.com/docs/en/legal-and-compliance · https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-plan

## 6. LLM local pequeno para extração

- Gargalo é banda de memória (DDR4 dual-channel ~40–80 GB/s). Referências: Llama 3.1 8B Q4_K_M em EPYC com 4 threads 7,1 tok/s; desktops 8 núcleos ~3–6 tok/s para 8B Q4.
- Oficina (_estimativa_): qwen3 8B Q4 (~5 GB RAM) **2–5 tok/s** — não cabe junto de web+worker+Postgres+Playwright+sessões Claude em 7 GB. 4B Q4 (~2,5–3 GB) ~5–8 tok/s; 1–2B ~10–20 tok/s, mas com JSON pouco confiável (aviso do Graphiti).
- Episódio Graphiti com 6–10 chamadas e alguns milhares de tokens de prompt + saída → **10–30 min por episódio** num 4B; inviável como pipeline contínuo.
- Fontes: https://markaicode.com/benchmarks/tool-cpu-benchmark/ · https://itsfoss.com/testing-local-llms-without-gpu · https://www.promptquorum.com/prompt-bites/best-ollama-models-cpu-only

## Recomendação — pilha mínima para a oficina

1. **Agora:** catálogo + FTS (`portuguese` + `unaccent`, GIN) no Postgres atual. Custo zero.
2. **Em seguida:** pgvector ≥ 0.8.2 (Dockerfile alpine compilado ou troca para `pgvector/pgvector:pg16` com REINDEX) + `embeddinggemma-300m` no Ollama, `halfvec`, HNSW; busca híbrida (FTS + vetor, RRF). ~1 GB RAM extra.
3. **Transcrição:** faster-whisper `large-v3-turbo` int8 na fila do worker, fora do horário, 1 job por vez (~1 h de CPU por 1 h de áudio, ~2,5 GB no pico).
4. **Relações:** tabela temporal no Postgres + CTE recursiva; extração de entidades feita **sob demanda pelo dono** via servidor MCP do Flow nas sessões Claude Code (ou `claude -p --json-schema` em lote pequeno, com autorização para dados de clientes).

**Adiar:** Graphiti, Neo4j/FalkorDB/AGE, LLM local para extração, diarização, reranker. Reavaliar se houver GPU/mais RAM ou volume que a tabela de relações não atenda.
