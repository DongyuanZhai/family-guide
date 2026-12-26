# A question on a phone

[Explore the recorded searches in English](https://codex-guide-demo.family-guide.pages.dev/lab/?lang=en) · [中文回放](https://codex-guide-demo.family-guide.pages.dev/lab/)

I built this for family members who want a short answer and a way to check it. This example asks how to estimate a deadline after repeatedly underestimating similar tasks.

| Ask in everyday Chinese | Read a short response | Open the retrieved passages |
| --- | --- | --- |
| <img src="mobile-welcome.jpg" width="245" alt="Family Guide welcome screen with example questions and a text box"> | <img src="mobile-example.jpg" width="245" alt="A question about estimating time and a scripted answer citing entry 4-4"> | <img src="mobile-sources.jpg" width="245" alt="Expanded list of twelve retrieved entries, including 4-4 at position seven"> |

These screenshots show the app at a 390 × 844 CSS pixel viewport. They use a synthetic question, the actual hybrid retrieval handler and a scripted local response. No family conversation or live DeepSeek completion appears here.

## What to look for

1. **Housework.** A question about cooking and cleaning maps to an entry on unpaid labor. That entry was 41st in the enlarged pool and first after reranking.
2. **Deadlines.** Toggle the phrasing. The conversational version puts entry 4-4 seventh with hybrid search. Reranking drops it out of the top 12.
3. **App privacy.** The target misses the 64-candidate pool. A second-stage model cannot recover it.
4. **Follow-up and topic shift.** The same previous turn can clarify a pronoun or distract from a new topic.
5. **No answer.** A guide cannot supply tomorrow's weather forecast. Even a full result list can be irrelevant.

The top chart always refers to the **30 new paraphrases**. Use Top 1, 3 or 12 to change its cutoff. The case browser includes those 30 questions, their 30 direct versions, 60 earlier questions and 36 conversation scenarios. Search for `4-4` to find the four questions labeled with that entry. Choose a method to see the actual ordered source list. Each link opens the original chapter at the tested book revision.

## Build a single offline file

From a clone with Node.js 22 or newer, run the following commands. The generated file contains the questions, rankings, titles, styles and JavaScript. Opening a linked source chapter requires internet access.

```sh
node scripts/build-lab.mjs --check
node scripts/build-lab.mjs --offline > family-guide-lab.html
```

The default input must match the original 785-entry snapshot. After the book refreshes, add `--snapshot` to both commands or pass `--book /path/to/pinned-entries.json`. To regenerate the checked-in [cases](../public/lab/cases.js), omit `--check` and `--offline`. Rebuilding verifies the saved model input digests. It never invokes a language model.

The [replay page](../public/lab/) uses its own static bundle. It neither calls the family chat endpoint nor reads browser storage. The app at the site root still requires the family access code. The public replay is hosted on the demo branch preview while the change is under review.

Original guide by [eternity4719 and contributors](https://github.com/eternity4719/HowToLiveBetter/tree/9c131a544024b9b9592e4ab87d51cc0b8b5a054a), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The replay uses selected titles and reorganizes them into ranked lists with synthetic questions.
