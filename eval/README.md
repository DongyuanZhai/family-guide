# Does the previous question help?

When the previous turn is about phone notifications, “那它应该放哪儿？” needs that context. A question about renting an apartment may be better off without it. The [offline runner](replay.mjs) sends synthetic conversations through the actual [Pages handler](../functions/api/ask.js). The provider call is intercepted in memory. No key, model, installation or network is needed.

Run from the repository root with Node.js 22 or newer.

```sh
node eval/check.mjs
node docs/check-answer-notes.mjs
node eval/check.mjs --json
```

## What changes with history

These are paired counts on the 785-entry edition `9c131a5`. A hit requires **every** labeled passage at or above the cutoff.

| Question | With history, first | Without history, first | With history, top 12 | Without history, top 12 |
| --- | ---: | ---: | ---: | ---: |
| 30 follow-ups | 25 | 8 | 30 | 17 |
| 30 changes of subject | 13 | 23 | 27 | 29 |

Dropping history recovered two passages when the subject changed. Doing that for every turn would have lost 13 follow-ups. A higher rank does not establish that an answer is correct.

The [cases](cases.json) and [reader questions](../docs/reader-cases.json) give 262 scenarios and 342 local requests.

- 36 dialogue cases from [the conversation study](https://github.com/DongyuanZhai/family-guide/pull/6) cover 10 follow-ups, 10 explicit switches, six two-source questions and 10 questions outside the book.
- Another 30 targets each have a follow-up and a self-contained question. The self-contained question follows both a related and an unrelated turn, giving 90 scenarios. For zero-based row i, the distractor comes from row i + 1 for even rows and i + 13 for odd rows, wrapping at 30.
- 64 reader targets each have a casual and a short query, giving 128 cases.
- Eight questions from the [answer comparison](../docs/short-answers.md) include two personal questions with no labeled passage.
- The 80 additional runs marked **Fresh** omit the previous exchange for the 20 initial and 60 paired follow-up and switch cases. The same-topic questions would duplicate the fresh switch requests. Each regular history uses the prior question and a fixed placeholder reply.

Unlabeled rows exercise the request path but never count as hits. A list of results cannot establish that a model would decline to answer. The examples are synthetic and overlap across studies. Scores describe this test set.

## Reading a failure

The [workflow](../.github/workflows/rag-checks.yml) checks pull requests to main and pushes to main. Its job summary lists hits, serialized UTF-8 message bytes and any changes. The [weekly book refresh](../.github/workflows/update-book.yml) reports evaluation failures separately so a renamed entry does not block an otherwise valid import.

- **Missing evidence.** The runner checks the active edition, all twelve source cards, the system message’s allowed IDs and the passage headings in order. It rejects a silent fallback to keyword search. A lost top-12 hit fails the check even when another case improves. A fall out of first place or the top three within those twelve is a warning.
- **Edition changes.** [Original numbers](titles.json) resolve by unique full title in the installed edition. A missing or ambiguous title requires manual review. Inspect the new passage and question together before revising a label. In [the baseline](baseline.json) each rank is the last required target’s position, zero means at least one was missing, and null means no assigned target. Keep case order stable and inspect individual changes with `--json`.
- **Prompt size.** A group exceeding its baseline message bytes by more than 10% fails for review. This is a local regression threshold. Bytes do not determine tokens or charges. If an intentional change revises the baseline, include the before and after counts and the reason in the PR.
- **Display checks.** The [26 scripted fragments](../docs/check-answer-notes.mjs) exercise omitted conditions, dates, tariff years and cases where the page should stay silent. A matching number alone cannot establish that the passage supports a claim.

## Inspect saved replies locally

For a completed reply from a matching request, pipe a JSON array into the runner. Keep the file outside the repository. Do not put personal conversations, keys or request headers into this workflow.

```sh
node eval/check.mjs --answers --json < /path/to/private-synthetic-replies.json
```

Each record needs a case `name` such as `answer-7`, a `digest` captured with the original request, and its raw reply in `text`. The digest is SHA-256 of the exact serialized upstream JSON body. Compare with `requests[].digest` in the JSON report. An optional `usage` object can include the provider’s `prompt_tokens` and `completion_tokens`. The runner rejects stale or repeated case records. It never sends replies anywhere.

The report lists Unicode character counts, the soft 120-character limit, cited IDs absent from the prompt, required targets not cited and separate display-note categories. Missing token counts stay null. The flags need [human review](../docs/deepseek-cards.md), especially for paraphrases, disputed passages and questions outside the book. No saved answer text is printed or used in CI.
