# Follow one question from wording to evidence

[English replay](https://family-guide.pages.dev/lab/?lang=en) · [中文回放](https://family-guide.pages.dev/lab/)

A question about cooking and washing dishes may not use the phrase *unpaid work*. The [housework example](https://family-guide.pages.dev/lab/?lang=en&case=paraphrase-10-9) shows how that matters. Pick Everyday or Direct. Each highlighted block marks the target’s position in the twelve passages available for a reply. Select a method and expand its list to check the titles. Three short BM25 searches returned fewer than twelve titles. The empty places are dashed.

- **Deadlines.** Full BGE loses an estimate that Hybrid found in seventh place. The candidate keeps it tenth.
- **Privacy.** The right passage is missing from the initial 64. No second pass over that pool can recover it.
- **Follow-up and topic shift.** Compare Hybrid and Fresh start to see what happens when the last user question is removed.
- **Outside the book.** A full list of matches cannot supply tomorrow’s weather. The ten cases without a labeled passage stay out of hit counts.

The example selector and the group chart are independent. The chart compares whole groups at a cutoff of 1, 3 or 12. A two-target case counts only when both passages are present. Select a gain or loss to inspect the exact questions. Search by English or Chinese wording, title or a number such as `4-4`. The URL fragment preserves the selected example, method, language, group and cutoff. It never contains the search text.

## What the page measures

The recording uses 785 public entries. All **284** questions are synthetic. English wording and target titles are summaries for readers. Chinese text was used for retrieval. Open **Chinese passage and notes** for the book’s explanation and caveats in the original wording. These excerpts describe a fixed edition and may be out of date. The result lists link to the guide’s chapters at the tested revision.

The 120 direct and conversational questions and 36 dialogue cases informed the design. The other 128 are 64 pairs with separate target entries. These labels test passage retrieval. They cannot establish whether a generated answer is correct. The model scores were computed locally with quantized BGE. The public replay never asks a hosted model to score a query.

## Reproduce or share

Use Node.js 22 or newer. The checked-in snapshot has everything needed to verify the page or produce one downloadable HTML file.

```sh
node scripts/build-lab.mjs --check
node --test test/lab.test.mjs
node scripts/build-lab.mjs --offline > family-guide-lab.html
```

The [page](../public/lab/) and the portable file have no access to chat, browser storage or inference APIs. The standalone file embeds the scripts, styles, rankings and excerpts. It works without a network. Following a link to GitHub or the license opens an external site.

## Check against the original ranking run

The [reranking branch at d830a92](https://github.com/DongyuanZhai/family-guide/tree/d830a9248ee862f39f250d82ba1034a3c57926a3/eval/rerank) supplied the recording. Its input digests cover the candidate order, question and clipped passages. The UI has no runtime dependency on the branch. The following commands use a full clone containing that commit.

```sh
git worktree add --detach ../family-guide-replay d830a9248ee862f39f250d82ba1034a3c57926a3
node ../family-guide-replay/eval/rerank/check.mjs --lab > replay.json
node scripts/build-lab.mjs --from replay.json --check
```

To intentionally update a reviewed recording on a new branch, omit `--check` from the last command. The builder checks the edition, coverage, ordering, bilingual labels and candidate positions before writing. Ordinary weekly updates leave the experiment pinned. Use `node --test test/lab.test.mjs` to compare the stored source text to the book while it is current.

The guide’s titles, explanations and notes come from [HowToLiveBetter by eternity4719 and contributors](https://github.com/eternity4719/HowToLiveBetter/tree/9c131a544024b9b9592e4ab87d51cc0b8b5a054a), used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This replay selects passages, reorders titles and adds synthetic questions, English summaries and analysis.
