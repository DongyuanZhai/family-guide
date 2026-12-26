# Family Guide · 生活顾问

I built this app for my parents. They can ask an everyday question in Chinese on a phone, read a short answer and open the relevant section of the original guide.

[Compare two phrasings](#how-one-word-changes-the-ranking) · [Reproduce the retrieval check](docs/retrieval.md#reproduce-the-check) · [中文使用与部署](#中文使用与部署)

## From a question to a source

> 视频会员早就不看了，怎么每个月还从我卡里划钱？  
> “I stopped watching ages ago. Why does my card still get charged every month?”

In the [December 2026 retrieval check](docs/retrieval.md), the top match for this example was **Section 5, entry 1**, about turning off unused subscriptions. The question never says “automatic renewal.” You can try the retrieval check without an API key or access to my family's deployment.

1. **Build the knowledge base.** A [Node.js script](scripts/build-entries.mjs) parses the book's Markdown into entries with section numbers, explanations, sources and evidence labels. [GitHub Actions](.github/workflows/update-book.yml) refreshes the data weekly.
2. **Retrieve the context.** A [Cloudflare Pages Function](functions/api/ask.js) splits Chinese text into overlapping pairs of characters and scores seven fields with BM25. It caches the index within a running instance and includes the previous question when searching for a follow-up.
3. **Generate and check.** The function sends up to 12 matches to DeepSeek and streams the answer to the [mobile page](public/index.html). Readers can expand the source list and check the book. The list shows retrieved candidates. It does not verify every claim in the answer.

### How one word changes the ranking

> 我每回都跟老板说三天能做完，结果一周还交不了，下次怎么报**时间**？

The speaker keeps promising three days for a task that takes more than a week. Entry **4-4** explains how to estimate the time a task will take based on similar projects. I changed only the last word of the question and checked where that entry ranked in the December 2026 snapshot.

| Last word | Entries containing the term | Rank of entry 4-4 |
| --- | ---: | ---: |
| 时间 (“time”) | 279 of 785 | Outside the top 12 |
| 工期 (“project duration”) | 2 of 785 | 1st |

BM25 gives the rarer term more weight, and 工期 also appears in the entry title. Only the first 12 matches can reach the model. [See the retrieval details](docs/retrieval.md#a-one-word-change).

Across ten synthetic question pairs, the target appeared in the top three for **10 of 10 direct questions** and **4 of 10 conversational rewrites**. The follow-up wording check above adds no extra cases to these counts. [See all 10 pairs and limitations](docs/retrieval.md).

## 中文使用与部署

这是我给爸妈写的中文问答网页。遇到拿不准的事，可以用平常说话的方式提问。回答下方能展开本次检索到的条目，点开章节链接就能回到原书核对。家庭服务需要口令，公开示例只使用虚构问题。

### 在本地运行

安装 Git 和当前受支持的 Node.js LTS 版本。仓库已包含条目库，第一次运行不用重新生成。

```sh
git clone https://github.com/DongyuanZhai/family-guide.git
cd family-guide
```

只看检索效果可以直接运行 `node docs/check-retrieval.mjs --snapshot`。它只下载固定版本的公开条目库，不调用模型。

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

### 维护和使用范围

- [更新任务](.github/workflows/update-book.yml)计划在北京时间每周一凌晨运行。检查自己的仓库是否启用了工作流并允许写回数据。也可以在 Actions 里手动运行 **Update book entries**。
- 在本地运行 `node scripts/build-entries.mjs` 会拉取原书并重建 `public/entries.json`。已有原书仓库时，可运行 `node scripts/build-entries.mjs /path/to/HowToLiveBetter`。
- 模型会收到当前问题、部分对话历史和检索内容。请勿输入敏感个人信息。引用可能有误，重要事项请核对原文并咨询相关专业人士。

## Sources · 内容来源

The book and its evidence labels come from [eternity4719/HowToLiveBetter](https://github.com/eternity4719/HowToLiveBetter) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The answer instructions adapt the author's [life-decision-guide](https://github.com/eternity4719/HowToLiveBetter/tree/main/skills/life-decision-guide) for older readers. This project converts the book into searchable records and adds the retrieval, mobile interface and streaming integration.
