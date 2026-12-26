# How wording changes retrieval

[Family Guide](../README.md) · [Comparison table](../README.md#how-one-word-changes-the-ranking) · [Reproduction script](check-retrieval.mjs)

How much does a user's phrasing matter when looking up the same entry? The script tests ten everyday topics using two Chinese questions per topic. One question uses terms from the book. The other describes a situation in everyday language. Each pair has one preselected target entry.

## A one-word change

> 我每回都跟老板说三天能做完，结果一周还交不了，下次怎么报**时间**？  
> “I keep telling my boss it'll take three days and still haven't delivered after a week. What **time** should I give next time?”

The target is entry **4-4**, about estimating a task from the actual duration of similar past work. With 时间 (“time”) the entry misses the top 12. Replace only 时间 with 工期 (“project duration”) and the entry ranks first. The index contains 时间 in **279 entries** and 工期 in just **2**. BM25 gives the rarer term more weight, and 工期 also appears in the target title, a field weighted three times as heavily as the notes. This extra wording check is separate from the counts below.

## Results

A hit means the target appears in the first K results. The app passes at most 12 entries to the language model, so Hit@12 measures whether the target can enter that context. Hit@3 measures how soon a reader could find it near the top of the list.

| Retrieval settings | Questions | Hit@1 | Hit@3 | Hit@12 |
| --- | --- | ---: | ---: | ---: |
| App weights | Direct | 9/10 | 10/10 | 10/10 |
| App weights | Conversational | 2/10 | 4/10 | 7/10 |
| Equal weights | Direct | 9/10 | 10/10 | 10/10 |
| Equal weights | Conversational | 2/10 | 5/10 | 7/10 |

Changing the field weights moved a few entries within the list but did not change the number of targets found in the first 12. For the conversational question about batching email, **none** of the query tokens appear in the target's indexed fields. Increasing a field weight cannot fix a missing token match.

### Ranks with the app's field weights

Each number is the position of the target. A dash means the target fell outside the first 12. The exact questions are in [the script](check-retrieval.mjs).

| Target | Topic | Direct | Conversational |
| --- | --- | ---: | ---: |
| 3-1 | Phone notifications | 1 | 4 |
| 3-5 | Batching email | 1 | — |
| 4-4 | Project estimates | 2 | — |
| 4-5 | Meeting agendas | 1 | — |
| 4-15 | Short videos | 1 | 6 |
| 4-18 | Commuting time | 1 | 5 |
| 5-1 | Subscription renewals | 1 | 1 |
| 5-4 | Phone plans | 1 | 2 |
| 5-11 | Extended warranties | 1 | 2 |
| 23-17 | Mixing practice problems | 1 | 1 |

## Reproduce the check

From the repository root, use Node.js 18 or newer. No packages or model credentials are needed.

```sh
node docs/check-retrieval.mjs --snapshot
```

The script fetches the [fixed JSON snapshot](https://github.com/DongyuanZhai/family-guide/blob/dff19db00353fefaff023827119a9349575f686f/public/entries.json) from GitHub and verifies its Git blob ID. That snapshot contains 785 entries across 35 sections, built on 2026-12-20 from book revision `9c131a5`. The weekly refresh can change entry numbers, so the script rejects a different snapshot.

To run offline in a clone that includes the snapshot commit, use Git to read the original file without changing your working tree.

```sh
snapshot=$(mktemp)
git show dff19db00353fefaff023827119a9349575f686f:public/entries.json > "$snapshot"
node docs/check-retrieval.mjs "$snapshot" --json
```

The script freezes the [retrieval code at that commit](https://github.com/DongyuanZhai/family-guide/blob/dff19db00353fefaff023827119a9349575f686f/functions/api/ask.js#L12-L65) and adds an equal-weight comparison. For all 20 questions, the top result and target rank were checked against the original functions. Both settings use the same Chinese character pairs, seven fields and BM25 parameters. Each question runs without conversation history.

## Limits

These are synthetic development examples selected from the book. They contain no family conversations. Some rewrites leave out details, and another entry may also answer the question. The small sample cannot establish which weighting scheme is better. The check stops at retrieval and measures neither model accuracy nor citation quality.
