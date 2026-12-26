# Can reranking fix a missed passage?

A user asks who should cook and clean after getting married. The guide covers this under **unpaid labor**. The first retrieval pass misses entry 10-9 in its top 12. Expanding the shortlist places it 41st. Once a cross-encoder reads the question alongside each passage, it moves to first.

This experiment used **120 synthetic questions** against 785 public entries at book revision `9c131a5`. I ran [quantized BGE](https://huggingface.co/Xenova/bge-reranker-base/tree/280bcc27a84e0b898c251e06fddb25171bd9b101) locally on all 7,680 question–passage pairs. No personal chat logs, answer model or hosted inference were involved.

## New questions

I fixed [30 pairs of questions](../eval/rerank-cases.json) before scoring. The 13 sections they cover do not occur in either earlier set. Each pair has one direct question and one conversational paraphrase with the same target. A hit means the specified entry is present. Other entries may also be relevant.

| Method on the 30 paraphrases | Hit@1 | Hit@3 | Hit@12 | MRR@12 |
| --- | ---: | ---: | ---: | ---: |
| BM25 | 13 | 19 | 20 | .518 |
| Hybrid, 24 per route | 14 | 18 | 22 | .563 |
| Hybrid, 48 per route | 13 | 19 | 23 | .557 |
| 64 candidates reranked by BGE | **20** | **26** | **28** | **.772** |

MRR averages reciprocal rank, with zero for misses beyond 12. Each method kept all 30 direct targets in the top 12. BGE ranked all 30 first. These small paired tests describe retrieval on this snapshot. They cannot estimate answer quality or traffic-wide accuracy.

The larger search alone recovered one more top-12 target. For BGE I kept the original 12 in the candidate pool and filled it to 64 from the larger fusion. BGE recovered all 28 targets available in that pool. Two questions still missed, about documenting a parent's contribution to a home purchase (10-11) and a weather app asking for contacts (11-15). A reranker cannot score a passage it never receives.

## The earlier examples tell a different story

| Paraphrases | BM25 Hit@12 | Hybrid | Wider | BGE |
| --- | ---: | ---: | ---: | ---: |
| Development, 10 | 7 | 8 | 8 | 6 |
| Previous evaluation, 20 | 8 | 9 | 10 | 15 |

The development set lost **4-4** (estimating project duration) and **4-15** (short-video limits). Both were in the original top 12. For 4-4, BGE favored a passage about setting deadlines. The [earlier evaluation](retrieval.md) was already known by this stage, so I report both sets separately.

## Reproduce offline

Run from the repository root with Node.js 22 or later. The first command recomputes search, verifies a digest of the model name, candidate IDs, order and text for every query, then replays the [recorded scores](../eval/bge-scores.jsonl). Use `--json` for per-query ranks and IDs. After a book update, add `--snapshot` to download and verify the original public corpus, or pass a local copy with `--book path`.

```sh
node eval/rerank.mjs
node --test
```

To score again with Python 3.12, download the model once into a separate directory. The [scorer](../eval/score.py) checks SHA-256 for both files. Omit `--download` for subsequent offline runs. Add `--snapshot` to both Node invocations if necessary.

```sh
work=$(mktemp -d)
python3 -m venv "$work/venv"
"$work/venv/bin/python" -m pip install -r eval/requirements.txt
node eval/rerank.mjs --inputs > "$work/pairs.jsonl"
"$work/venv/bin/python" eval/score.py --model-dir "$work/bge" --download \
  < "$work/pairs.jsonl" > "$work/scores.jsonl"
node eval/rerank.mjs --scores "$work/scores.jsonl"
```

On an Apple M4 Max with ONNX Runtime 1.23.2, four CPU threads and batches of eight, scoring 64 passages took **1.35 s median** and **1.50 s p95** over 119 queries after one warmup. This includes tokenization and model inference, excluding retrieval, loading and generation. The full run used 954,064 non-padding tokenizer tokens. Timings and quantized logits can vary by hardware and batch shape. Hosted latency, token accounting and scores may differ.

## Deployment decision

**Off by default.** The [Pages Function](../functions/api/ask.js) uses local hybrid search without an extra inference call. To try [Workers AI](https://developers.cloudflare.com/workers-ai/models/bge-reranker-base/) in a preview, [bind it as AI](https://developers.cloudflare.com/pages/functions/bindings/#workers-ai), set `RERANKER=bge` and redeploy. This may incur usage charges. Remove that variable to turn it off.

- The [adapter](../lib/rerank.mjs) sends at most 160 characters from the current question, 80 from one previous user question and 220 per title and summary combined. No previous answer, access code or DeepSeek key goes to BGE.
- Exact full-query title matches and BM25-only searches bypass it. A missing binding, timeout after 2.5 seconds, service failure or invalid score list leaves the original ranking intact. A timeout bounds how long the app waits and does not guarantee cancellation of provider-side billing.
- Check `X-Reranker` and `X-Reranker-Fallback` on the streaming response. Only the final 12 entries go into the answer prompt and the source list, in the same order.
