# Family Guide · 生活顾问

I built this mobile web app for my parents. They can ask an everyday question in Chinese and open the book entries behind the answer. Retrieval runs inside a Cloudflare Pages Function. Only the answer step calls DeepSeek.

[Explore 156 searches](https://codex-guide-demo.family-guide.pages.dev/lab/?lang=en) · [Mobile walkthrough](docs/demo.md) · [Run locally](#try-retrieval-locally) · [中文使用与部署](#中文使用与部署)

The demo replays synthetic questions without a login or an API key. Try **Housework** for a ranking improvement and **Deadlines** for a regression. [Build an offline copy](docs/demo.md#build-a-single-offline-file).

## How one word changes the ranking

> 我每回都跟老板说三天能做完，结果一周还交不了，下次怎么报**时间**？

The speaker keeps promising three days for a task that takes more than a week. Entry **4-4** explains how to estimate a task using similar past projects. It ranks 22nd with keyword search, outside the 12 entries the answer model can see. Combining keywords and embeddings moves it to **7th**.

| Last word in the question | Entries containing it | BM25 rank | Hybrid rank |
| --- | ---: | ---: | ---: |
| 时间 (“time”) | 279 of 785 | 22 | 7 |
| 工期 (“project duration”) | 2 of 785 | 1 | 1 |

On **20 held-out conversational questions**, the intended entry reached the top three **8 times** with hybrid retrieval, up from **3** with BM25. It reached the top 12 in **9 cases**, up from **8**. Most of the gain came from reordering results. These are synthetic retrieval tests with one target per question. [See the misses, direct questions and evaluation method](docs/retrieval.md).

## Can a second model recover a missed passage?

I tested a cross-encoder on **30 new Chinese paraphrases** from 13 sections outside the earlier benchmark. The target reached the first 12 results for **20** questions with BM25, **22** with hybrid search, **23** with a larger search alone and **28** after local BGE reranking. The two remaining targets never made the shortlist.

The model also pushed two earlier examples out of the top 12, including the project estimate above. I kept it optional. [Inspect those failures and replay the experiment](docs/reranking.md) with Node.js and the saved scores.

## From a question to a source

![The weekly build creates matched indexes. An authenticated question runs through BM25 and local embeddings, rank fusion and up to 12 passages for the answer model.](docs/architecture.svg)

1. **Index the guide.** A [weekly refresh](.github/workflows/update-book.yml) turns the book into entries and builds two indexes. Each index carries a fingerprint of the book it belongs to.
2. **Search twice.** [BM25](lib/bm25.mjs) scores Chinese character pairs, words and numbers across seven fields. [Model2Vec](lib/embeddings.mjs) encodes the question locally and compares it with every entry by cosine similarity. Both searches use the last user question to retain context.
3. **Merge the rankings.** [Weighted reciprocal rank fusion](lib/retrieval.mjs) combines up to 24 candidates from each list. A full title match takes priority. If the vector files are missing, damaged or stale, keyword retrieval still works.
4. **Answer and check.** The [Pages Function](functions/api/ask.js) sends up to 12 entries to DeepSeek and streams the answer to the [mobile page](public/index.html). The source list shows retrieved candidates. Check the original text before relying on an answer.

## Do 785 entries need a vector database?

I measured the local scan against SQLite using the same 120 synthetic questions. Both were close to 0.2 ms per warm vector lookup on my machine. One near-tie changed the last neighbor until I fetched a few extra candidates and rescored them locally. The app keeps the in-memory scan by default. [Experiment, failure case and optional Vectorize backend](docs/vector-store.md).

## Does the answer cite the right passage?

In [36 simulated conversations](docs/evaluation.md), adding one turn of history brought follow-up retrieval from **2/10** to **10/10** in the top 12. On a topic change, history sometimes buried the new question. A small local model also missed citations even when retrieval succeeded. The [citation audit](eval/answers.mjs) separates these failures and replays checks on 132 responses without an API key.

## Try retrieval locally

With Node.js 22 or newer, run these commands from a clone. The first two work offline with the included book and indexes. No npm install, family access code or API key is needed.

```sh
node scripts/search.mjs "租房押金怎么退"
node --test
node docs/check-retrieval.mjs --snapshot
```

The last command downloads the pinned public book snapshot to [reproduce the comparison](docs/retrieval.md#reproduce-the-check). A weekly refresh may change entry IDs in the live book.

## 中文使用与部署

[查看 156 道检索样例](https://codex-guide-demo.family-guide.pages.dev/lab/) · [手机界面与原文核对](docs/demo.md)。演示页不需要口令，使用固定测试结果，不会读取家庭对话。

这是我给爸妈写的中文问答网页。遇到拿不准的事，可以用平常说话的方式提问。回答下方能展开本次检索到的条目，点开章节链接就能回到原书核对。家庭服务需要口令，公开示例只使用虚构问题。

### 在本地运行

安装 Git 和 Node.js 22 或更高版本。仓库已包含条目库，第一次运行不用重新生成。

```sh
git clone https://github.com/DongyuanZhai/family-guide.git
cd family-guide
```

输入 `node scripts/search.mjs "租房押金怎么退"` 可以在本地查看每条结果的关键词排名、向量排名和最终排名。用 `RETRIEVAL_MODE=bm25 node scripts/search.mjs "租房押金怎么退"` 对照原来的检索方式。复现实验用 `node docs/check-retrieval.mjs --snapshot`，它只下载固定版本的公开条目库，不调用回答模型。

要体验完整问答，请在项目根目录创建 `.dev.vars`，填入你自己的 [DeepSeek API 密钥](https://platform.deepseek.com/) 和单独设置的访问口令。

```dotenv
DEEPSEEK_API_KEY="替换为自己的 API 密钥"
ACCESS_CODE="替换为自己的访问口令"
```

`.dev.vars` 已列入 [忽略清单](.gitignore)，请勿提交。运行 `npx wrangler pages dev public`，打开终端给出的本地网址，输入口令后提问。完整问答会使用你的模型额度。详见 [Cloudflare 本地开发说明](https://developers.cloudflare.com/pages/functions/local-development/)。

### 部署自己的家庭版本

1. 将项目复制到你自己的 GitHub 仓库。在 [Cloudflare Pages](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/) 中导入该仓库，选择主分支。静态文件目录填写 `public`，无需前端构建步骤。
2. 在项目的 [Variables and Secrets](https://developers.cloudflare.com/pages/functions/bindings/#secrets) 中将 `DEEPSEEK_API_KEY` 和 `ACCESS_CODE` 设为 Secret，保存并重新部署。可选变量 `MODEL` 和 `UPSTREAM_URL` 用于更换兼容的模型和接口。
3. 用手机打开分配的网址，输入口令。可以从 Safari 的分享菜单或安卓浏览器的菜单添加到主屏幕。更换口令后请重新部署，家人下次提问时需重新输入口令。

### 可选的重排序

默认不调用额外模型。如需实验，先阅读[评测和回退策略](docs/reranking.md)，在预览环境中将 Workers AI 绑定为 `AI`，并设置 `RERANKER=bge`。这会把当前问题、最多一条历史提问和候选摘要发给 Workers AI，可能产生额外费用。移除变量即可关闭。响应头 `X-Reranker` 显示本次实际用到的方式。

### 检索配置

默认开启混合检索。中文向量模型和两份索引随项目部署，服务器在本地计算向量。无需新密钥、向量数据库或手机端模型下载。模型只处理汉字，英文、数字和缩写由 BM25 匹配。需要切回纯关键词检索时，将 `RETRIEVAL_MODE` 设为 `bm25` 并重新部署。

成功提问后，可在 `/api/ask` 的响应头查看 `X-Retrieval-Mode`。值为 `hybrid` 表示两路检索已合并，值为 `bm25` 时可查看 `X-Retrieval-Fallback` 区分手动关闭、资源不可用或问题无法生成有效向量。网页的口令、参考条目和流式回答用法不变。

默认在内存里检索向量。需要云索引时可按[向量库对比与部署说明](docs/vector-store.md)配置。线上请求的 `X-Vector-Backend` 会显示实际使用的后端。云索引版本不匹配或查询失败时，应用会保留本地混合检索。

### 离线评测

在仓库根目录运行 `node eval/dialogues.mjs`，查看追问、换话题、多条原文和书外问题。运行 `node eval/answers.mjs` 回放引用检查，或用 `node eval/benchmark.mjs` 对比检索耗时。这些命令不调用线上模型。书更新后需提供原快照，详见[实验设计与限制](docs/evaluation.md)。

### 维护和使用范围

- [更新任务](.github/workflows/update-book.yml)计划在北京时间每周一凌晨运行。检查自己的仓库是否启用了工作流并允许写回数据。也可以在 Actions 里手动运行 **Update book entries**。
- 在本地运行 `node scripts/build-entries.mjs` 会拉取原书并重建 `public/entries.json`。已有原书仓库时，可运行 `node scripts/build-entries.mjs /path/to/HowToLiveBetter`。两条命令都会同步生成检索索引。
- 如果手动更新了 `public/entries.json`，请运行 `node scripts/build-index.mjs`，再用 `node scripts/build-index.mjs --check` 核对。将条目库、`public/bm25.bin` 和 `public/entry-vectors.bin` 一起提交。
- 模型会收到当前问题、部分对话历史和检索内容。请勿输入敏感个人信息。引用可能有误，重要事项请核对原文并咨询相关专业人士。

## Sources · 内容来源

The book and its evidence labels come from [eternity4719/HowToLiveBetter](https://github.com/eternity4719/HowToLiveBetter) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The answer instructions adapt the author's [life-decision-guide](https://github.com/eternity4719/HowToLiveBetter/tree/main/skills/life-decision-guide) for older readers. This project converts the book into searchable records and adds the retrieval, mobile interface and streaming integration.

The [local embedding table](public/zh-model.LICENSE.txt) is a quantized Han-character subset of [Jarbas/m2v-256-bge-large-zh-v1.5](https://huggingface.co/Jarbas/m2v-256-bge-large-zh-v1.5), a static Model2Vec distillation of BAAI/bge-large-zh-v1.5. [Conversion and checksums](docs/retrieval.md#rebuild-the-assets).
