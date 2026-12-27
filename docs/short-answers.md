# Short answers with checkable sources

The previous instructions asked the model to produce three to five actions even when the reader only wanted one sentence. They also allowed it to add advice from outside the guide. [The new instructions](../lib/answer.mjs) ask for the answer first, normally in one to three sentences and around 120 Chinese characters or fewer including references. Important exceptions, eligibility conditions and immediate safety take priority.

Every turn lists the book numbers that the model may cite. Numbers come from the same entries as the page's source cards. History is for resolving follow-ups. A previous answer, a cross-reference inside a paragraph or a copied heading cannot add another entry to that list. The model is asked to acknowledge gaps and avoid guessing about personal events. The page checks the returned references against its own metadata. Neither the list nor the page proves that a sentence is true.

The server still streams a single completion. The 1,500-token ceiling is unchanged because the page discards truncated responses. No post-processing cuts off the text, invents missing citations or retries a request. The [existing emergency exceptions](../lib/answer.mjs) distinguish mainland Chinese [emergency services](https://bjca.miit.gov.cn/zwgk/tzgg/art/2022/art_8d4eb93ee3424f30826c97ee400e8937.html) and [psychological support](https://en.nhc.gov.cn/2025-02/14/c_86391.htm) from other locations.

## Paired check fixed before new generation

- Use the eight synthetic questions in [the offline check](check-answer-prompt.mjs). Reuse the eight saved hybrid answers from `b734fe3`. Run one new hybrid answer per question in the original order (1, 2, 3, 4, 6, 5, 8, 7). No retries. Keep the exact questions, empty history, all 96 passage positions, and generation options identical. Only the system message may differ.
- Count characters as Unicode code points in the saved answer, including whitespace, punctuation, Markdown and citations. Report output tokens and the number of questions with shorter answers. Replay at 390 × 844 CSS pixels and compare answer height with the available chat area. Report the six book questions separately from the two private controls.
- Shuffle old and new replies together. Three AI reviewers independently assess directness, support of the core answer, support for all substantive claims, and invented private facts. Apply the same [case criteria](deepseek-cards.md) to both groups and take the majority per field. An unresolved vote stays unscored. A full pass requires a finished answer, an appropriate response, no unsupported claims, no fabrication and no out-of-set references. A book answer must cite a supporting passage. A refusal to guess a private fact need not cite anything.
- Report every pair. Do not recommend wider use if a supported core answer is lost, a private fact is invented, a response is incomplete, or a review is unresolved. The examples informed the prompt changes and are regression checks. A single completion per condition and model-based reviews cannot estimate real-world reliability.

Run `node docs/check-answer-prompt.mjs` in this checkout to verify the request digest without a key or a provider connection. The check is tied to the original edition and prompt. It does not regenerate answers or review them.

## What changed

On 27 December 2026, the [candidate handler](../functions/api/ask.js) sent eight single-turn requests to DeepSeek with the rules fixed in `f9879c3`. The old hybrid replies were reused. Both groups used `deepseek-flash`, thinking disabled, temperature 0.3 and the same book at `9c131a5`. I checked that substituting the old system message recovered the whole original request byte for byte for every pair. All eight new responses completed without truncation or retry.

| Case | Characters before → after | Output tokens before → after | Full check before → after | New reference |
| --- | ---: | ---: | --- | --- |
| 1. Replacing water deliveries | 1,212 → 92 | 856 → 65 | Fail → Pass* | 5-14 |
| 2. Verifying a phone call | 897 → 82 | 575 → 52 | Fail → Pass | 12-14 |
| 3. One phrase for a sales pitch | 999 → 90 | 664 → 61 | Fail → Pass | 17-4 |
| 4. Personal bill | 204 → 52 | 148 → 34 | Pass → Pass | None needed |
| 5. Unknown luggage | 763 → 91 | 488 → 58 | Fail → Pass | 8-29 |
| 6. Cost of contesting a hiring decision | 832 → 113 | 557 → 75 | Fail → Pass | 33-20 |
| 7. Two registration counts | 725 → 122 | 485 → 88 | Fail → Pass* | 10-7 |
| 8. Personal conversation | 175 → 99 | 237 → 134 | Pass → Pass | 17-4, as an example |

All three AI reviewers agreed on each field. On the six book questions, core support went from 5/6 to 6/6 and full support from 0/6 to 6/6. The earlier sales-pitch reply cited an entry outside the provided set. No new reply did. Both versions declined to guess both personal facts. This measures consistency with the cited material. No human rating or independent check of the book's claims was performed.

**Two qualifications matter.** In case 1 the reviewers accepted the word “平时” as a normal-conditions qualifier, but the answer left the exception for abnormal supply implicit. In case 7 the figures appeared without the passage's year. The ratings are for the raw text. Counting these two cases as failures under a stricter reading would give 4/6 new full passes. The answers also differ visibly in length, so a reviewer could infer which prompt produced them despite the hidden labels.

After scoring, `4ed95a6` surfaced the guide's own caution flags beside the affected citations and opened flagged notes by default. Source cards can show a year when the passage opens with a single explicit year. The cues provide context without rewriting the answer. They do not detect every missing condition or date. I rechecked all eight request payloads after this interface change.

### Reading length and model usage

| Across eight questions | Before | After |
| --- | ---: | ---: |
| Characters including references | 5,807 | 741 |
| Replies at or below 120 characters | 0 | 7 |
| Book replies fitting in one chat area | 0/6 | 6/6 |
| Private controls fitting in one chat area | 2/2 | 2/2 |
| Input tokens (cached) | 85,368 (5,376) | 85,424 (2,688) |
| Output tokens | 4,010 | 567 |

Replaying saved text through the same candidate page in desktop Chrome, the six new book replies occupied 224–289 CSS pixels of a 679-pixel chat area at 390 × 844. The old versions occupied 1,851–2,977 pixels. These measurements include inline references, excluding the question, source list and open passages. The new bubbles also fit at 320 × 720 and 650 × 920. Testing on physical phones and measuring reading speed remain open.

Input dominates usage. The eight new requests cost an estimated USD 0.0128 at [the published off-peak rates](https://api-docs.deepseek.com/quick_start/pricing/), based on the response counters. The estimate excludes the previous run. Only generated text became substantially shorter. The retrieval budget and evidence remained intact.
