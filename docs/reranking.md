# Can a reranker recover a missed source without displacing a useful one?

## Decision before the reader replay

The [first experiment](https://github.com/DongyuanZhai/family-guide/pull/4) missed two passages that hybrid retrieval found, including a question about estimating deadlines. I compared prefix lengths from one to four, and orders that reserve an early place for the first hybrid result, on 120 single turns and 36 dialogue cases. All 156 now count as development data.

The candidate takes the top **three** passages from a BGE ranking of up to 64 candidates, then fills the remaining places in original hybrid order, skipping duplicates. It keeps at most twelve passages and guarantees the original first nine stay available. It can still lose a useful result in positions 10–12. The model sees the question, up to one earlier user question and clipped public passages. It never sees target IDs or assistant turns.

Before scoring the [64 existing reader pairs](reader-cases.json) with this policy, I fixed the following comparison.

- Use all 64 casual and 64 short questions on edition `9c131a5`. Their target entries are disjoint from the development cases. The existing hybrid results are known. These are synthetic reader questions, not a new user study.
- Compare hybrid, full BGE and the three-passage prefix on identical inputs. Count hits at 1, 3 and 12, with gains and losses against hybrid. Use all cases even when the target is missing from the 64 candidates. Check the first nine hybrid passages on every request.
- The primary measure is casual questions with the target among twelve sources. For a broader trial, require a net gain there, no net loss on short questions at twelve, and no net loss at three in either group. Report individual losses even if totals improve. Keep hosted reranking off pending evidence about answer quality, latency and cost.

Model scores come from the local quantized [Xenova BGE checkpoint](https://huggingface.co/Xenova/bge-reranker-base/tree/280bcc27a84e0b898c251e06fddb25171bd9b101). Hosted scores may differ. Every result here concerns passage retrieval.
