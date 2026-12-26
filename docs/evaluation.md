# What reaches the answer model?

The question **“那它应该放哪儿？”** means “Where should I put it?” The previous turn says phone alerts keep interrupting work. With no history, hybrid retrieval misses the intended phone entry. Restoring that turn brings it to first place.

History can also hurt. When a question about math exercises is followed by a new question about meeting agendas, the agenda entry falls from first to fourth. Both still reach the answer model when the context limit is 12.

## Test design

I wrote [36 synthetic cases](../eval/dialogues.json) against the same 785-entry [book snapshot](retrieval.md#reproduce-the-check) before scoring them. No personal conversations are included. Ten follow-ups and ten changes of topic share the same ten opening questions. Six more questions require two different entries. Ten ask for information outside the guide. This small diagnostic set overlaps earlier topics and cannot estimate accuracy on real traffic.

The [runner](../eval/scenarios.mjs) uses the app's retrieval path. It replays [recorded local BGE scores](../eval/dialogue-scores.jsonl) only after checking the exact input and candidate order. Each answer prompt uses the [same formatter](../lib/messages.mjs) as the Pages Function. Every method sees the same prior user message during generation. I varied only the retrieval step and supplied no prior assistant answers.

## Retrieval

| Method | Follow-up top 1 / 10 | Topic change top 1 / 10 | Both sources in top 12 / 6 | All targets in top 12 / 26 |
| --- | ---: | ---: | ---: | ---: |
| BM25 with history | 9 | 8 | 5 | 25 |
| Hybrid, current question only | 0 | 9 | 6 | 18 |
| Hybrid with history | 8 | 5 | 6 | 26 |
| Hybrid with history and BGE | 9 | 8 | 6 | 26 |

All four methods returned some context on all ten out-of-book questions. A result list alone cannot tell us whether the model acknowledged the gap.

### Context budget

I serialized the actual `messages` arrays and counted UTF-8 bytes across all 36 questions. Smaller prompts lose supporting evidence on some cases. The production limit stays at 12.

| Retrieval | Passage cap | Total message bytes | All required targets / 26 |
| --- | ---: | ---: | ---: |
| Hybrid | 12 | 1,372,380 | 26 |
| Hybrid | 3 | 374,541 | 24 |
| BGE | 12 | 1,224,389 | 26 |
| BGE | 3 | 337,973 | 25 |

The three-passage variant cut hybrid message bytes by **72.7%**. These are payload sizes. They do not measure billable tokens, latency or answer quality. Only the original 12-passage methods generated answers in the study below.

## Citation audit

For a local smoke test I used [Qwen3-0.6B, MLX 4-bit](https://huggingface.co/mlx-community/Qwen3-0.6B-4bit/tree/73e3e38d981303bc594367cd910ea6eb48349da8) with thinking disabled, greedy decoding and a 384-token limit. The app uses DeepSeek. The small model's behavior does **not** predict DeepSeek performance.

The run stopped after 134 of 144 answers. I retained all 33 complete four-way comparisons, giving **132 responses**. Two unpaired responses were excluded. The only missing comparisons are the last three out-of-book scenarios. The [audit file](../eval/answer-audit.jsonl) contains extracted IDs, a phrase flag, hashes and timing metadata. No raw generated advice is published.

| Retrieval | Any citation / 26 | Cites every target / 26 | Cites a missing ID / 26 | Exact opening on out-of-book prompts / 7 |
| --- | ---: | ---: | ---: | ---: |
| BM25 with history | 11 | 6 | 0 | 2 |
| Hybrid, current question only | 9 | 1 | 0 | 1 |
| Hybrid with history | 10 | 3 | 0 | 1 |
| Hybrid with history and BGE | 10 | 3 | 1 | 1 |

The first three columns count responses to answerable questions. The [checker](../eval/answer-checks.mjs) recognizes numeric citations like **第 4 节第 4 条**. Every required ID must appear in both the prompt and response for the second column. The third flags any cited number outside the supplied context. A response can include a matching citation and still be factually wrong.

The final column checks whether a response begins with **书里没有写这个**. It is deliberately narrow. For the weather question, some responses acknowledged insufficient data in other words. Those responses fail the phrase check. The column measures format compliance, not the overall refusal rate.

**Failure to investigate.** Hybrid retrieval found both entries for every two-source question. The local model never cited both. For the phone follow-up, one response identified where to put the phone but omitted the source. A reader should be able to distinguish a retrieved passage from a citation the answer actually used.

## Latency and cost

These are separate measurements on an Apple M4 Max. The retrieval benchmark used Node.js 24.24.0 with warm in-memory indexes, ten warmups per path and five interleaved passes over the [120 single-turn questions](reranking.md). Timings include query encoding where applicable. They exclude asset loading, network and generation.

| Stage | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| BM25 | 600 | 0.065 ms | 0.097 ms |
| Hybrid | 600 | 0.293 ms | 0.339 ms |
| Wider 64-candidate pool | 600 | 0.306 ms | 0.357 ms |
| Local ONNX reranking alone | 119 | 1,354 ms | 1,499 ms |

The last row reuses the [original scoring run](reranking.md) after one warmup. The following table measures the local generator on the 33 matched cases per method. The clock starts before applying the chat template and stops at the first visible text or final token. It excludes model loading, retrieval and reranking. The methods produce different prompt lengths and answer lengths. These figures do not describe production response time.

| Inputs selected by | Median input / output tokens | Median first text | Median completion | p95 completion |
| --- | ---: | ---: | ---: | ---: |
| BM25 | 10,974 / 64 | 2.08 s | 2.43 s | 4.62 s |
| Current only | 10,471 / 33 | 2.07 s | 2.38 s | 3.67 s |
| Hybrid | 10,538 / 51 | 2.01 s | 2.35 s | 3.73 s |
| BGE | 9,076 / 50 | 1.58 s | 1.89 s | 3.42 s |

**No external inference charges were incurred.** Local BM25 and hybrid search require no per-query model API. Streaming production answers still uses a model API. As a scale illustration, the reranker processed 954,064 non-padding tokens in 120 queries. At the [published BGE rate](https://developers.cloudflare.com/workers-ai/models/bge-reranker-base/) of $0.00311 per million input tokens on 2026-12-26, the same token count would be about $0.003 before allowances. The hosted service may count tokens differently.

For [DeepSeek Flash](https://api-docs.deepseek.com/quick_start/pricing/), the [calculator](../eval/cost.mjs) requires the actual [usage fields](https://api-docs.deepseek.com/api/create-chat-completion/) and rate period. It applies a 2026-12-26 rate snapshot separately to cache hits, misses and completions. Update those rates before using estimates for a different pricing period. Never substitute local Qwen token counts.

## Reproduce

Run the following offline from the repo root with Node.js 22+ while the included book matches the fixture. After a refresh, pass `--snapshot` to each command to fetch the pinned public revision, or use `--book path/to/original-entries.json`. Add `--json` to inspect per-case results.

```sh
node eval/dialogues.mjs
node eval/answers.mjs
node eval/benchmark.mjs
node --test
```

To rerun BGE scoring, follow the [local setup](reranking.md#reproduce-offline) with `node eval/dialogues.mjs --inputs`. Supply regenerated scores to either dialogue or answer evaluation with `--scores path.jsonl`. Prompt digests will reject results generated with a different source order.

### Bring your own answers

Export prompts with `node eval/dialogues.mjs --prompts hybrid`. Other options are `bm25`, `current`, `bge`, `hybrid3`, `bge3`, `all` (six methods × 36 questions), or `recorded` (four methods × 33 questions). Only the export contains the model messages. It contains no reference labels or API credentials. The evaluator never calls an API.

Write one JSON line per exported prompt. Preserve its `key` and `digest` and add `model` and the generated string `answer`. Run `node eval/answers.mjs --answers path.jsonl`. Add `--recorded` only for the 132-row matched sample. Add `--audit` to export extracted citation and timing data instead of raw responses. Missing cases, duplicate keys, mixed models and stale prompts are rejected.

For a separate price estimate, give `node eval/benchmark.mjs --usage path.jsonl` a file with only `model`, `period` and `usage`. The model must be `deepseek-flash`, the period `peak` or `offPeak`, and usage must include `prompt_tokens`, `prompt_cache_hit_tokens`, `prompt_cache_miss_tokens` and `completion_tokens`. Keep credentials and chat text out of that file.

### Optional local generation

The Node commands above replay the audit without running an LLM. Regenerating it uses substantial compute and requires Apple silicon for this MLX setup. I used Python 3.12, MLX 0.33.0, MLX-LM 0.32.2 and Transformers 5.27.1. Run in an isolated environment with the pinned model revision downloaded locally. Model outputs can differ between platforms or versions.

```sh
work=$(mktemp -d)
python3 -m venv "$work/venv"
"$work/venv/bin/python" -m pip install mlx==0.33.0 mlx-lm==0.32.2 transformers==5.27.1
"$work/venv/bin/hf" download mlx-community/Qwen3-0.6B-4bit \
  --revision 73e3e38d981303bc594367cd910ea6eb48349da8 --local-dir "$work/model"
node eval/dialogues.mjs --prompts recorded > "$work/prompts.jsonl"
"$work/venv/bin/python" eval/local_answers.py --model-dir "$work/model" \
  < "$work/prompts.jsonl" > "$work/answers.jsonl"
node eval/answers.mjs --answers "$work/answers.jsonl" --recorded
```
