# Did the model see the passage it cited?

In one [recorded local test](evaluation.md), the model cited **23-17** after the user changed topics. None of the 12 passages in its prompt had that ID. A list of search results below the answer could easily hide the mistake.

| Open a matching passage | Spot an unseen reference |
| --- | --- |
| <img src="citation-passage.jpg" width="270" alt="An estimate question with entry 4-4 expanded, showing its plain-language text and evidence grade"> | <img src="citation-warning.jpg" width="270" alt="A warning explains that 23-17 was missing from the three search results for this turn"> |

These are two scripted mobile examples at 390 × 844 pixels. The second recreates the failure with three candidates for clarity. Neither screenshot contains a family conversation or a live model response.

## What the check can tell you

The [interface](../public/sources.mjs) and [offline evaluator](../eval/answer-checks.mjs) share a parser for references such as `第 4 节第 4 条`. It normalizes full-width digits and spacing and keeps the first mention of each ID. It ignores bare numbers and references that use a different format.

- **The ID appears in the prompt.** Tap it to read the book's plain-language passage, evidence grade and notes. Disputed or unverified material keeps the book's warning labels. A real passage can still be misquoted.
- **The ID is missing from this turn.** A warning names it. The page never substitutes an entry that happens to exist elsewhere in the book.
- **No recognized ID appears.** Results remain available in a separate list. Some answers intentionally abstain.
- **The source list is unreadable.** The answer remains visible and the page explains that it cannot verify the references.

The book is a public asset. Opening a passage for the first time fetches `/entries.json` (2.66 MB uncompressed in this snapshot) and shares the read across the page. No question, chat history or family access code is added to that request. The version, ID and title must match. Chapter links point to the book revision used to answer the question. A mismatched link is hidden.

## Replay the failure

From the repository root, run the following with Node.js 22 or newer. After a book refresh, pass `--snapshot` to the second command to use the pinned public book.

```sh
node --test test/sources.test.mjs
node eval/answers.mjs
```

On 33 matched synthetic questions across four retrieval settings, **43** responses contained at least one retrieved reference, **88** had no recognized ID and **one** cited a missing ID (`bge/switch-9`, `23-17`). Of the 88 without a recognized ID, 35 opened with the requested abstention phrase. The saved audit contains extracted IDs and hashes. Replaying it checks membership without regenerating answers. This small Qwen3-0.6B run does not measure DeepSeek or establish that the advice is correct.

The screenshots reproduce passages and titles from [HowToLiveBetter by eternity4719 and contributors](https://github.com/eternity4719/HowToLiveBetter/tree/9c131a544024b9b9592e4ab87d51cc0b8b5a054a), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app reformats the entries and adds the reference checks.
