# How wording changes retrieval

[Family Guide](../README.md) · [Comparison table](../README.md#how-one-word-changes-the-ranking) · [Evaluation script](check-retrieval.mjs) · [Held-out questions](holdout.json)

A family member may describe a situation without knowing the words the book uses. I tested whether adding a second, vector-based search could bring the right entry into the 12 passages available to the answer model.

## A one-word change

> 我每回都跟老板说三天能做完，结果一周还交不了，下次怎么报**时间**？

I keep promising three days for a task that takes more than a week. How much time should I quote next time?

The target is **entry 4-4**, about estimating tasks from past projects. 时间 occurs in 279 of the 785 indexed entries. With that wording, BM25 puts the target at **22**, the vector search at **9** and hybrid retrieval at **7**. Changing 时间 to 工期 moves the target to **1** for both BM25 and hybrid retrieval. Only two entries contain 工期 and it appears in the target's title.

The original question counts once in the development set. The extra wording probe adds no cases to the totals.

## When a citation is missing

I sent the question ending in 时间 through the local app twice. Both runs used the real search indexes, answer handler and browser UI. I supplied the same scripted response mentioning **4-4** to both runs, including the one where retrieval missed the passage. This isolates what happens when an answer gives a number the model did not receive.

**Left, BM25.** The target ranked 22nd. The app warns that the citation is absent from the 12 results and leaves it as plain text. **Right, hybrid.** The target ranked 7th. Both mentions open the same passage. The 11 other results are grouped below it.

![The same scripted reply under BM25 and hybrid search. An orange warning on the left and two blue links to entry 4-4 on the right.](citation-comparison.png)

This check covers the connection between search results and the page. It does not measure how often a model would generate an unsupported citation. You can inspect the ranks for this book snapshot with `node scripts/search.mjs "我每回都跟老板说三天能做完，结果一周还交不了，下次怎么报时间？"`.

## Results

Each topic has a direct question and a conversational rewrite, with one preselected target. I used the original 10 pairs to choose the fields, weights and fusion settings. I then scored [20 more pairs from different sections](holdout.json) separately. All questions are synthetic, contain no family conversations and run without chat history.

Hit@K counts questions where the target is in the first K entries. MRR@12 averages the reciprocal of its rank, with a zero for misses outside the first 12. A higher number means the target usually appears earlier.

### Held-out topics

| Search | Wording | Hit@1 | Hit@3 | Hit@12 | MRR@12 |
| --- | --- | ---: | ---: | ---: | ---: |
| BM25 | Direct | 18/20 | 20/20 | 20/20 | 0.9500 |
| Model2Vec | Direct | 15/20 | 18/20 | 20/20 | 0.8412 |
| Hybrid | Direct | 18/20 | 20/20 | 20/20 | 0.9500 |
| BM25 | Conversational | 2/20 | 3/20 | 8/20 | 0.1767 |
| Model2Vec | Conversational | 3/20 | 5/20 | 9/20 | 0.2214 |
| Hybrid | Conversational | 7/20 | 8/20 | 9/20 | 0.3821 |

The clearest gain was **earlier placement**. For example, the question about a child spending every afternoon on mobile games put entry 30-14 at rank 53 with BM25. It ranked first with vectors and seventh after fusion. That brought it into the answer context.

Hybrid retrieval still missed **11 of the 20 conversational targets**. The question about working in a café while studying abroad put entry 32-3 at rank 11 with vectors alone. BM25 ranked it below the 24-candidate cutoff, so fusion pushed it outside the final 12. The direct version also slipped from first to second. The sample is small, other entries may be helpful, and no generated answers or citations were graded.

### Development topics

| Search | Wording | Hit@1 | Hit@3 | Hit@12 | MRR@12 |
| --- | --- | ---: | ---: | ---: | ---: |
| BM25 | Direct | 9/10 | 10/10 | 10/10 | 0.9500 |
| Model2Vec | Direct | 5/10 | 8/10 | 10/10 | 0.6533 |
| Hybrid | Direct | 10/10 | 10/10 | 10/10 | 1.0000 |
| BM25 | Conversational | 2/10 | 4/10 | 7/10 | 0.3617 |
| Model2Vec | Conversational | 0/10 | 1/10 | 6/10 | 0.1261 |
| Hybrid | Conversational | 4/10 | 6/10 | 8/10 | 0.5101 |

Each cell below shows the target's **BM25 → hybrid** rank. A dash means outside the first 12.

| Entry | Topic | Direct | Conversational |
| --- | --- | ---: | ---: |
| 3-1 | Phone notifications | 1 → 1 | 4 → 3 |
| 3-5 | Batching email | 1 → 1 | — → — |
| 4-4 | Project estimates | 2 → 1 | — → 7 |
| 4-5 | Meeting agendas | 1 → 1 | — → — |
| 4-15 | Short videos | 1 → 1 | 6 → 8 |
| 4-18 | Commuting time | 1 → 1 | 5 → 1 |
| 5-1 | Subscription renewals | 1 → 1 | 1 → 1 |
| 5-4 | Phone plans | 1 → 1 | 2 → 1 |
| 5-11 | Extended warranties | 1 → 1 | 2 → 2 |
| 23-17 | Mixing practice problems | 1 → 1 | 1 → 1 |

The email rewrite shares no BM25 token with the intended entry. The static encoder also missed it. Pooling character vectors loses word order and can confuse meanings. The script retains the equal-field-weight BM25 control and shows the rank for each individual question.

## How the two searches work

- [BM25](../lib/bm25.mjs) uses the original overlapping Chinese character pairs and Latin/number runs. It scores the title (3), section name (2), section hint (1.5), plain explanation (2), benefit (1), notes (1) and cost (0.5). The parameters are k1 = 1.2 and b = 0.75.
- [Model2Vec](../lib/embeddings.mjs) uses a 256-dimensional static encoder distilled from BGE-large-zh. The worker looks up vectors for known Han characters. It weights each character by `sqrt(log((N+1)/(df+1)))` based on the three embedded fields. It normalizes each field separately, combines the plain explanation, title and benefit with weights 4, 1 and 1, and quantizes the result to signed bytes. Queries use the same character weights. Cosine similarity is computed against every entry, so a candidate can enter even with no shared bigram.
- [Fusion](../lib/retrieval.mjs) takes the top 24 from each list and adds `1/(10 + BM25 rank)` and `0.7/(10 + vector rank)` for each entry ID. Ranks start at one. A missing rank contributes zero. If the entire trimmed query matches a candidate title, that candidate comes first. Otherwise ties follow BM25 order first, then vector order. The first 12 unique entries are passed to the model, in the order shown in the source list.
- [Serving](../lib/store.mjs) loads the checked-in assets on the server after authorization. The worker caches public indexes only. If the vector assets are missing, stale, invalid or slow, it serves BM25 and retries the assets after 60 seconds. If the packed BM25 index is unavailable, it rebuilds the keyword index from the book. Fewer than two distinct known Han characters or a zero vector also give keyword-only results.

## Reproduce the check

Run from the repository root with Node.js 22 or newer. No packages or credentials are needed.

```sh
node --test
node scripts/build-index.mjs --check
node docs/check-retrieval.mjs --snapshot
node docs/check-retrieval.mjs --snapshot --json
```

The script verifies the Git blob ID of the [fixed snapshot](https://github.com/DongyuanZhai/family-guide/blob/dff19db00353fefaff023827119a9349575f686f/public/entries.json) and rebuilds its indexes in memory. The snapshot contains 785 entries across 35 sections, built on 2026-12-20 from book revision `9c131a5`. The evaluation rejects a different book because entry numbers can change.

For an offline run in a clone that includes the snapshot commit, read the file without changing the working tree.

```sh
snapshot=$(mktemp)
git show dff19db00353fefaff023827119a9349575f686f:public/entries.json > "$snapshot"
node docs/check-retrieval.mjs "$snapshot" --json
```

For an arbitrary question against the current book, run `node scripts/search.mjs "租房押金怎么退"`. The command loads the same packed assets and ranking code as the Pages Function. Set `RETRIEVAL_MODE=bm25` for a keyword-only comparison.

## Rebuild the assets

The weekly book refresh uses [the index builder](../scripts/build-index.mjs) when the contents or indexes change. It needs no network model or embedding key. To rebuild after editing the local book, run `node scripts/build-index.mjs`. Commit the book and both indexes together. The loader verifies the exact book bytes, retrieval format, model and payload checksums before using row positions.

The [pinned Model2Vec weights](https://huggingface.co/Jarbas/m2v-256-bge-large-zh-v1.5/tree/d6077ad77a6beec8b500f1112e9a68c21020fca0) are only needed to reproduce the 1.83 MiB model file. Download `tokenizer.json` and `model.safetensors` from that revision into a **separate** directory. With Node.js 24 or newer, run the converter below. It checks both input SHA-256 digests and retains 7,321 single-character vectors with per-row int8 quantization. The [license](../public/zh-model.LICENSE.txt) travels with the table.

```sh
node scripts/pack-model.mjs /path/to/downloaded-files
node scripts/build-index.mjs --check
```

The generated model SHA-256 is `56037842e97208f5860de4d30cf8096caafb2569d82ae7590cc6444768c568a5`. A different model requires a new checksum and a complete rebuild of the document vectors.

## Weekly refresh

A date-only change to `entries.json` used to invalidate both indexes. The [importer](../scripts/build-entries.mjs) now compares all parsed fields in order, including chapter paths and hints. When they match, it preserves the previous file byte for byte, even across an upstream change to unrelated pages. The displayed revision and date identify the edition serving the reader. A missing or damaged index still triggers a rebuild.

The importer checks the guide's published count, chapter list, entry IDs, required fields and scoring rules before writing. It reads the three upstream scoring expressions as text and uses a [local table](../scripts/book-rules.mjs) for the calculation. If the original format changes, review the upstream diff and update the parser or rules and their [fixtures](../test/book-refresh.test.mjs) together. The upstream code excerpts carry the [original MIT notice](book-code-license.txt).

To check a refresh offline, use a clean local checkout of the guide and a disposable working copy of this project. Run the second command twice. The first run may update the book. The second should leave all three files unchanged.

```sh
node --test test/book-refresh.test.mjs
node scripts/build-entries.mjs /path/to/HowToLiveBetter
node scripts/build-index.mjs --check
```

Checked on the [785-entry edition](https://github.com/eternity4719/HowToLiveBetter/tree/9c131a544024b9b9592e4ab87d51cc0b8b5a054a) and the [786-entry edition](https://github.com/eternity4719/HowToLiveBetter/tree/f47ddcde08955b6d89d22a3723bab213d01a6082). All 1,571 pairs of cost scores and ratings matched the previous importer. A repeat import preserved the corresponding book and both packed indexes.
