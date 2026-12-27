# Can a reranker recover a missed source without displacing a useful one?

## Decision before the reader replay

The [first experiment](https://github.com/DongyuanZhai/family-guide/pull/4) missed two passages that hybrid retrieval found, including a question about estimating deadlines. I compared prefix lengths from one to four, and orders that reserve an early place for the first hybrid result, on 120 single turns and 36 dialogue cases. All 156 now count as development data.

The candidate takes the top **three** passages from a BGE ranking of up to 64 candidates, then fills the remaining places in original hybrid order, skipping duplicates. It keeps at most twelve passages and guarantees the original first nine stay available. It can still lose a useful result in positions 10–12. The model sees the question, up to one earlier user question and clipped public passages. It never sees target IDs or assistant turns.

Before scoring the [64 existing reader pairs](reader-cases.json) with this policy, I fixed the following comparison.

- Use all 64 casual and 64 short questions on edition `9c131a5`. Their target entries are disjoint from the development cases. The existing hybrid results are known. These are synthetic reader questions, not a new user study.
- Compare hybrid, full BGE and the three-passage prefix on identical inputs. Count hits at 1, 3 and 12, with gains and losses against hybrid. Use all cases even when the target is missing from the 64 candidates. Check the first nine hybrid passages on every request.
- The primary measure is casual questions with the target among twelve sources. For a broader trial, require a net gain there, no net loss on short questions at twelve, and no net loss at three in either group. Report individual losses even if totals improve. Keep hosted reranking off pending evidence about answer quality, latency and cost.

Model scores come from the local quantized [Xenova BGE checkpoint](https://huggingface.co/Xenova/bge-reranker-base/tree/280bcc27a84e0b898c251e06fddb25171bd9b101). Hosted scores may differ. Every result here concerns passage retrieval.

## Results on the separate reader set

The rule was committed in `0ef98f7` before scoring these 128 queries. I kept the three-place limit. On the reader questions the candidate found three more target passages at twelve, from **119/128 to 122/128**. Full BGE found **124/128**.

| Reader questions | Method | First | First three | First twelve | Gained / lost at twelve vs hybrid |
| --- | --- | ---: | ---: | ---: | ---: |
| 64 casual | Hybrid | 39 | 48 | 57 | 0 / 0 |
| | Full BGE | 52 | 58 | 61 | 4 / 0 |
| | Keep nine | 52 | 58 | 59 | 2 / 0 |
| 64 short | Hybrid | 43 | 56 | 62 | 0 / 0 |
| | Full BGE | 54 | 61 | 63 | 1 / 0 |
| | Keep nine | 54 | 61 | 63 | 1 / 0 |

The test met the stated criteria. At three, the candidate gained 18 reader hits and lost three. The lost targets were `casual-29-13` (2nd to 5th), `short-13-11` (2nd to 5th) and `short-17-5` (2nd to 4th). At twelve, full BGE placed both `casual-32-5` and `casual-10-12` fifth. Those two remain missing with the candidate. The sample is small and the two questions per target are related.

## Why keep nine?

In development, hybrid retrieved every target on 125 of 146 labeled questions. Full BGE found 135, gaining 12 and losing two. The three-place rule also found 135, gaining ten and losing none. Ten additional questions had no answer in the guide. They still exercised the API and were excluded from hit counts.

| Everyday question | Hybrid rank | Full BGE rank | Keep nine rank |
| --- | ---: | ---: | ---: |
| Deciding who will cook and clean, 10-9 | Miss | 1 | 1 |
| Estimating a project deadline, 4-4 | 7 | Miss | 10 |
| Limiting time spent on short videos, 4-15 | 8 | Miss | 10 |
| A weather app requesting personal data, 11-15 | Miss | Miss | Miss |

Here “Miss” means outside the final twelve. Passage 11-15 never made the 64 candidates. Changing their order cannot recover it.

The candidate lost no existing top-twelve hits across these two samples, but that is an observation on these questions. Only the first nine places are protected. A first-place target can still move down. This is why the hosted option stays **off by default**.

Across 284 questions the mean serialized messages changed from 43,381 to 42,963 bytes. The separate scorer request averaged 26,286 bytes. These sizes describe JSON payloads, not tokens or billable units. The [offline report](../eval/rerank/check.mjs) uses 18,105 local scores. It exercises each question with and without reranking, including 568 mock answer requests, and never calls a provider.

## What runs on a request

The ordinary [chat endpoint](../functions/api/ask.js) still calls local BM25 and Model2Vec. The [source reader](../functions/api/search.js) always stays local. When the optional trial is enabled, chat widens each route from 24 to 48 entries in the same scan. The first twelve still come from the original 24-per-route fusion. The remaining candidates come from the wider fusion, up to 64 in total.

The [reranker](../lib/rerank.mjs) sends at most 160 Unicode code points of the current question, 80 of the last user question, and 220 per public title and explanation combined. The binding gets no family access code, API key, assistant messages, other history, or book notes. The app keeps the scored response within the request. The question and last turn may still contain personal information.

There is no extra request for a full title, an exact book reference, an unavailable vector index or a missing binding. A call that fails, exceeds 2.5 seconds or returns missing, duplicate, out-of-range or invalid scores leaves the hybrid results intact. The timeout caps the wait and requests cancellation. It does not guarantee that a provider stops billing. There is no retry. A client abort received during scoring prevents the answer request from starting.

### Optional preview configuration

1. Leave the default settings alone for local retrieval. To try the hosted model in a separate preview, review the [Workers AI model](https://developers.cloudflare.com/workers-ai/models/bge-reranker-base/) and [binding](https://developers.cloudflare.com/workers-ai/configuration/bindings/) first. Sending data to the service may incur charges.
2. Only in that preview, provide a Workers AI binding named `AI` and set `RERANKER=bge-guarded`. Both are required. Old experiment settings such as `bge` do nothing. An HTTP client cannot switch providers.
3. With the flag set, a successful chat includes `X-Reranker: bge-guarded` or `X-Reranker: off`. In the latter case `X-Reranker-Fallback` gives a fixed reason without provider error text. Remove the flag to disable reranking. `RETRIEVAL_MODE=bm25` also skips it.

## Verify the results without keys

With Node.js 22 or newer, run the following commands from the repository root.

```sh
node --test test/rerank*.test.mjs
node eval/rerank/check.mjs
node eval/rerank/check.mjs --lab > replay.json
```

After a weekly book update, use the original edition from a full clone. The same `--book` option works with `--lab` and `--inputs`.

```sh
git show 636051b703f7bfb30b33fc589061948393db16b5:public/entries.json > pinned-entries.json
node eval/rerank/check.mjs --book pinned-entries.json
```

The replay regenerates both indexes, matches the book checksum and checks every ordered list of IDs, clipped model input and model name against its recorded digest. It runs the real handler twice per question with in-memory providers. It compares the allowed citation numbers to the prompt and response metadata, and checks each guarded ranking against the frozen rule.

For fresh local inference, use Python 3.12 and [the pinned packages](../eval/rerank/requirements.txt). Place the checkpoint’s `tokenizer.json` and `onnx/model_quantized.onnx` together under `model/` as `tokenizer.json` and `model_quantized.onnx`. The [CPU scorer](../eval/rerank/score.py) checks both files before use. It uses one CPU thread. The optional low-power setting adds pauses between questions. No model is downloaded by the script.

```sh
mkdir -p replay-scores
for split in development reader
do
  node eval/rerank/check.mjs --inputs "$split" |
    python3 eval/rerank/score.py --model-dir model --low-power > "replay-scores/$split.jsonl"
done
node eval/rerank/check.mjs --scores replay-scores
```

The development scores come from [the first 120 cases](https://github.com/DongyuanZhai/family-guide/pull/4) and [36 dialogue scenarios](https://github.com/DongyuanZhai/family-guide/pull/6). The reader scores were computed separately. The inputs, excerpts and notes use [HowToLiveBetter, 9c131a5](https://github.com/eternity4719/HowToLiveBetter/tree/9c131a544024b9b9592e4ab87d51cc0b8b5a054a) by eternity4719 and contributors under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Questions are synthetic and excerpts retain the guide’s wording.
