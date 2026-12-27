# Family Guide · 生活顾问

I built this mobile app for my parents. They can ask a question in Chinese, tap a citation to check the original passage or search the book directly with **查原文**. A Cloudflare Pages Function combines BM25 and Chinese embeddings. Only the answer step calls DeepSeek.

[Retrieval results](docs/retrieval.md) · [Short answers](docs/short-answers.md) · [Offline checks](eval/README.md) · [Try your own question](#try-retrieval-locally) · [中文使用与部署](#中文使用与部署)

**[Try the retrieval demo](https://family-guide.pages.dev/lab/?lang=en)** · **[中文回放](https://family-guide.pages.dev/lab/)** · [Run it offline](docs/lab.md)

Ask who should do the dishes and a passage about *unpaid work* is easy to miss. In the [recorded search](https://family-guide.pages.dev/lab/?lang=en&case=paraphrase-10-9), that passage moves from 41st in the candidate list to first after reranking. Switch to [project deadlines](https://family-guide.pages.dev/lab/?lang=en&case=paraphrase-4-4) to see the opposite problem. The demo uses synthetic questions, works without a family code and makes no model calls.

## Can my parents read the answer on one screen?

My first prompt asked for three to five actions, even when someone wanted a single phrase. The [current prompt](lib/answer.mjs) asks for the answer first, a nearby citation and any conditions that change the advice. Readers can open the original wording and notes. A disputed passage is marked on the citation itself.

In an [eight-question regression check](docs/short-answers.md#what-changed), I kept all 96 passage positions fixed and changed only the system message. The eight replies went from 5,807 to 741 characters in total. Two short replies left an important detail unclear.

I [retested just those two questions](docs/short-answers.md#two-question-follow-up) with the current prompt. One reply now names the conditions that change the advice. The other dates the example to 2024. Both grew past the 120-character target but still fit in one chat viewport at 390 × 844. The page can also quote a missing condition or dated example directly below the answer. These cases helped shape the rules, so they only measure regressions on the examples tested.

## How one word changes the ranking

> 我每回都跟老板说三天能做完，结果一周还交不了，下次怎么报**时间**？

The speaker keeps promising three days for a task that takes more than a week. Entry **4-4** explains how to estimate a task using similar past projects. It ranks 22nd with keyword search, outside the 12 entries the answer model can see. Combining keywords and embeddings moves it to **7th**.

| Last word in the question | Entries containing it | BM25 rank | Hybrid rank |
| --- | ---: | ---: | ---: |
| 时间 (“time”) | 279 of 785 | 22 | 7 |
| 工期 (“project duration”) | 2 of 785 | 1 | 1 |

[See the same sample reply with each retrieval mode](docs/retrieval.md#when-a-citation-is-missing)

## Change the subject without losing the conversation

After a complete reply, tap **换个话题** above the question box. The next question goes to search and generation without the previous conversation. Earlier answers and their citations stay on screen. Once the new reply finishes, follow-ups refer to the new topic. **取消换题** cancels a pending switch, including after a failed request.

## Check a citation on a phone

Tap a blue number in a finished answer to read the passage. **返回回答** returns to the same citation and keeps the next draft. The screens below use a scripted answer and the real book search. The panel on the right shows the original wording, evidence grade and link to the chapter.

![Left, two references to entry 4-4 in a sample Chinese reply. Right, the same passage open over the conversation.](docs/checking-a-passage.png)

The [page](public/citations.mjs) only links numbers found in that turn’s retrieval results. It flags missing numbers and checks the edition, label, title and chapter URL before displaying a passage. A match tells you **which passage to inspect**. You still need to check whether it supports the claim.

Opening a passage used to fetch the whole book (2,660,204 bytes). The [reader](public/cited-reader.mjs) now asks the site for one entry and shares up to 12 recent passages between the buttons and the source cards. The median response across all 785 entries was **1,247 bytes**. These are uncompressed response bodies from a local check, excluding headers and requests. Network speed and provider costs were not measured.

### Open a book number directly

If you already have the reference, open **查原文** and type `4-4` or paste `第 4 节第 4 条`. The reader opens that entry directly from the book, even when the search indexes are unavailable. It checks the whole input so a question that mentions a number still goes through search.

I tried copying the printed label of every entry in the original edition. The previous text search ranked **2 of 785** entries first. The [direct lookup](public/reference.mjs) opened **785 of 785** matching passages. Run `node docs/check-references.mjs` to check seven formats. This measures whether a reference can be reopened, separately from the relevance tests below.

## Does the app find the right passage?

I tested the [book search endpoint](functions/api/search.js) on **64 entries** from 26 chapters. Two AI writers each covered half the entries, writing a conversational question and a short query for each one. The rows below use the same targets. Each cell counts how often the intended passage appeared at the stated rank or higher.

| Query style | Search | First | Top 3 | Top 12 |
| --- | --- | ---: | ---: | ---: |
| Conversational | BM25 | 38 | 45 | 52 |
| Conversational | BM25 + Model2Vec | 39 | 48 | **57** |
| Short | BM25 | **46** | 55 | 59 |
| Short | BM25 + Model2Vec | 43 | 56 | **62** |

Hybrid search brought five more conversational targets and three more short-query targets into the top 12, with no losses at that cutoff. For short queries, hybrid search moved four first-place targets down to second or third and moved one up to first. Readers can switch to **关键词匹配** to see the strongest three keyword matches in their original order.

The [synthetic examples](docs/reader-cases.json) draw on titles and descriptions from [book revision 9c131a5](https://github.com/eternity4719/HowToLiveBetter/tree/9c131a544024b9b9592e4ab87d51cc0b8b5a054a). I sampled across chapters from the 112 entries left after earlier evaluations and exclusions. Each query has one assigned target. Other passages may also be useful. The check measures retrieval only. [Earlier 20-question check and misses](docs/retrieval.md).

## From a question to a source

1. **Index the guide.** A [weekly refresh](.github/workflows/update-book.yml) turns the book into entries and builds two indexes. Each index carries a fingerprint of the book it belongs to.
2. **Search twice.** [BM25](lib/bm25.mjs) scores Chinese character pairs, words and numbers across seven fields. [Model2Vec](lib/embeddings.mjs) encodes the question locally and compares it with every entry by cosine similarity. Both searches include the previous question within the same topic. The answer model sees up to three completed exchanges from that topic.
3. **Merge the rankings.** [Weighted reciprocal rank fusion](lib/retrieval.mjs) combines up to 24 candidates from each list. A full title match takes priority. If the vector files are missing, damaged or stale, keyword retrieval still works.
4. **Answer and check.** The [Pages Function](functions/api/ask.js) sends up to 12 entries to DeepSeek and streams the answer to the [mobile page](public/index.html). The reader opens passages from the same edition and flags numbers missing from the search results. A matching number alone cannot establish that a passage supports the answer.
5. **Recover from an interruption.** If the reply breaks off or stalls for two minutes, the page keeps the draft and leaves the incomplete reply out of chat history. Readers can look up the question without retrying the answer.

## Try retrieval locally

With Node.js 22 or newer, run these commands in this branch. They work offline with the included book and indexes. No npm install, family access code or API key is needed.

```sh
node scripts/search.mjs "租房押金怎么退"
node scripts/search.mjs "4-4"
node --test
node eval/check.mjs
node docs/check-answer-prompt.mjs
node docs/check-answer-notes.mjs
node docs/check-references.mjs
node docs/check-passages.mjs
node docs/check-reader.mjs
```

`check-references` tries seven number formats. `check-passages` runs the page reader against the local handler, checks each response against the book and repeats every read to verify caching. Add `--json` to the last command to inspect both ordered lists for each question. It checks the book fingerprint because weekly refreshes can change entry IDs. Use this revision and its matching indexes to reproduce the table. The [earlier check](docs/retrieval.md#reproduce-the-check) downloads a separate snapshot.

## 中文使用与部署

这是我给爸妈写的中文问答网页。遇到拿不准的事，可以用平常说话的方式提问。回答结束后，点蓝色编号就能对照书里怎么说。点「返回回答」可以接着看，刚写的草稿也会保留。家庭服务需要口令，上图使用预写的演示回答。

### 公开演示

[检索回放](https://family-guide.pages.dev/lab/)可以直接打开，不需要家庭口令。试试切换「口语问法」和「直接问法」，点选一行看入选的原文。题目来自模拟数据，英文只用于阅读。演示不会访问家庭对话或调用模型。[离线版说明](docs/lab.md)

### 追问和换话题

接着问同一件事，直接输入就好。要问别的事，点输入框上方的「换个话题」再发送。新问题不会带上之前的问答，往上翻仍能看旧回答和原文。等回答完整显示后，再追问就会接着新话题。

如果发送失败，可以重试，或点「取消换题」接着原来的话题问。右上角的「清空对话」会先请你确认。点「确认清空」才会清除本页所有问答和未发送的草稿，点「取消」会保留原来的内容。

### 回答有多长

普通问题尽量用一到三句话答清楚，保留例外和适用条件。书摘不足时直接说明缺了什么。原书标为「有争议」或「待核实」的编号会显示提醒，点开后可直接阅读备注。部分以年份开头的条目会在来源卡片标出原文提到的年份。

涉及统计时，优先交代数据所属年份。建议有例外时，优先说明何时要停或改用其他做法。如果回答只引用一条可核对的原文，网页有时会在回答内用竖线标出遗漏的条件、算例年份或统计原句。补充只取自这次引用的版本，不会写进后续对话，也不会多调用一次模型。没有补充仍可能有遗漏。

[八道模拟题的新旧回答对照](docs/short-answers.md#what-changed)记录了变化和仍需核对的地方。运行 `node docs/check-answer-prompt.mjs` 可以离线检查发送给模型的提问、书摘和提示词是否与这次测试一致。

### 只想查原文

有编号时，在「查原文」里输入 `4-4` 或粘贴「第 4 节第 4 条」，会直接展开对应条目。繁体和全角数字也可用。只输入「第 4 条」时，页面会提醒补上节号。书里没有这个编号时，页面会提示核对。

单独输入 `4-4` 会按编号查找。要查日期，请写「4 月 4 日」或 `04-04`。带单位的范围、多个编号和完整问句仍按普通搜索处理。条目编号随书库更新可能变化，核对旧回答请使用当时的章节链接。

想搜关键词或一句话时，点右上角的「查原文」。已有聊天草稿时，页面会把它带入查书框，方便修改。打开窗口不会发送内容。点「查找」或一道例题才会搜索。模型回答中断时，也可以直接点「用这个问题查原文」。

「全部结果」先列出最多 12 条检索结果，再补上尚未出现的关键词前 3 条。「关键词匹配」只看这 3 条以内的结果。点开条目可看正文、原书备注和证据等级。查书不会改变聊天草稿、历史或发给回答模型的条目。

网站查书需要连接本站并输入家庭口令。[查书接口](functions/api/search.js)只接收当前搜索词和口令，使用随网站部署的书库和索引，不调用外部模型。打开原书章节链接会访问 GitHub。

### 离线评测

运行 `node eval/check.mjs` 可以用 262 个模拟场景检查实际问答接口。每次都核对送给模型的条目和页面收到的来源。80 个场景还会去掉历史再测一次，看上文对追问和换题的影响。运行 `node docs/check-answer-notes.mjs` 检查 26 段模拟回答中的条件、年份和误补情况。两项都不调用模型。

拉取请求和主分支推送会自动生成[评测报告](eval/README.md)。周更时也会检查，如果书库内容变化导致原有题目需要复核，报告会提醒维护者，书库仍按原流程更新。

### 在本地运行

下载当前分支的源码，进入包含 `public`、`functions` 和 `scripts` 的项目根目录。安装 Node.js 22 或更高版本。条目库和检索索引已随项目提供。

输入 `node scripts/search.mjs "租房押金怎么退"` 可以在本地查看每条结果的关键词排名、向量排名和最终排名。用 `RETRIEVAL_MODE=bm25 node scripts/search.mjs "租房押金怎么退"` 对照原来的检索方式。要复现上表的 64 组题目，可运行 `node docs/check-reader.mjs`，该命令使用本地书库，不调用回答模型。

请在项目根目录创建 `.dev.vars`。只查原文时填入自己设置的 `ACCESS_CODE` 即可。要体验完整问答，再添加 [DeepSeek API 密钥](https://platform.deepseek.com/)。

```dotenv
ACCESS_CODE="替换为自己的访问口令"
# 仅问答需要
# DEEPSEEK_API_KEY="替换为自己的 API 密钥"
```

`.dev.vars` 已列入 [忽略清单](.gitignore)，请勿提交。运行 `npx wrangler pages dev public`，打开终端给出的本地网址，输入口令后提问。完整问答会使用你的模型额度。详见 [Cloudflare 本地开发说明](https://developers.cloudflare.com/pages/functions/local-development/)。

### 部署自己的家庭版本

1. 将项目复制到你自己的 GitHub 仓库。在 [Cloudflare Pages](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/) 中导入该仓库，选择含有上述代码的分支。静态文件目录填写 `public`，无需前端构建步骤。
2. 在项目的 [Variables and Secrets](https://developers.cloudflare.com/pages/functions/bindings/#secrets) 中将 `ACCESS_CODE` 设为 Secret。要启用问答，再将 `DEEPSEEK_API_KEY` 设为 Secret。保存后重新部署。使用官方接口且未指定模型时，代码默认请求 `deepseek-flash` 并关闭思考模式。可用 `MODEL` 和 `UPSTREAM_URL` 显式选择模型和兼容接口。
3. 用手机打开分配的网址，输入口令。可以从 Safari 的分享菜单或安卓浏览器的菜单添加到主屏幕。更换口令后请重新部署，家人下次提问时需重新输入口令。

### 检索配置

默认开启混合检索。中文向量模型和两份索引随项目部署，服务器在本地计算向量。无需新密钥、向量数据库或手机端模型下载。模型只处理汉字，英文、数字和缩写由 BM25 匹配。需要切回纯关键词检索时，将 `RETRIEVAL_MODE` 设为 `bm25` 并重新部署。

成功提问后，可在 `/api/ask` 的响应头查看 `X-Retrieval-Mode`。值为 `hybrid` 表示两路检索已合并，值为 `bm25` 时可查看 `X-Retrieval-Fallback` 区分手动关闭、资源不可用或问题无法生成有效向量。网页的口令、参考条目和流式回答用法不变。

### 核对回答

蓝色编号表示这次确实查到了对应条目。请对照原文，判断回答有没有准确转述。回答下方也能展开来源卡。提到的编号未出现在本次检索中时，页面会单独提醒。

打开原文只向本站发送条目编号和家庭口令。正文和来源卡共用最多 12 条缓存。若书库已更新，页面不会把新版同号条目当作旧回答的出处。可以点「打开原书章节」查看回答当时的版本。

若回答中断或两分钟没有进展，页面会保留已输入的新草稿，并把不完整的回答排除在后续对话之外。重新发送问题前，请留意再次调用模型可能产生费用。

### 维护和使用范围

- [更新任务](.github/workflows/update-book.yml)计划在北京时间每周一凌晨运行。检查自己的仓库是否启用了工作流并允许写回数据。也可以在 Actions 里手动运行 **Update book entries**。
- 在本地运行 `node scripts/build-entries.mjs` 拉取原书。已有原书仓库时，可运行 `node scripts/build-entries.mjs /path/to/HowToLiveBetter`。如果提取的条目和索引均未变化，保留上次版本和日期。有缺失或损坏的索引时会重新生成。[更新检查与复现](docs/retrieval.md#weekly-refresh)。
- 如果手动更新了 `public/entries.json`，请运行 `node scripts/build-index.mjs`，再用 `node scripts/build-index.mjs --check` 核对。将条目库、`public/bm25.bin` 和 `public/entry-vectors.bin` 一起提交。
- 模型会收到当前问题、部分对话历史和检索内容。请勿输入敏感个人信息。引用可能有误，重要事项请核对原文并咨询相关专业人士。

## Sources · 内容来源

The book and its evidence labels come from [eternity4719/HowToLiveBetter](https://github.com/eternity4719/HowToLiveBetter) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The answer instructions adapt the author's [life-decision-guide](https://github.com/eternity4719/HowToLiveBetter/tree/main/skills/life-decision-guide) for older readers. This project converts the book into searchable records and adds the retrieval, mobile interface and streaming integration.

The [local embedding table](public/zh-model.LICENSE.txt) is a quantized Han-character subset of [Jarbas/m2v-256-bge-large-zh-v1.5](https://huggingface.co/Jarbas/m2v-256-bge-large-zh-v1.5), a static Model2Vec distillation of BAAI/bge-large-zh-v1.5. [Conversion and checksums](docs/retrieval.md#rebuild-the-assets).
