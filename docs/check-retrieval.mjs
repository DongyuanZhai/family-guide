#!/usr/bin/env node
// Node 22+ · uses the same tokenizer, cosine search and fusion as POST /api/ask.
// No generation requests, credentials, or family conversations.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { buildIndex, search } from "../lib/bm25.mjs";
import { denseIndex, encodeEntries } from "../lib/embeddings.mjs";
import { checkedModel } from "../lib/assets.mjs";
import { retrieve, TOP_K } from "../lib/retrieval.mjs";

const revision = 'dff19db00353fefaff023827119a9349575f686f';
const blob = 'ce6336e345fb8e2685f3a9ac81ce27139ac50209';
const url = `https://raw.githubusercontent.com/DongyuanZhai/family-guide/${revision}/public/entries.json`;

// Provisional single-entry labels from the book. Two synthetic phrasings per topic.
// These are development examples, not independent test cases or generated answers.
const pairs = [
  ["3-1","写报告时手机通知总打断我，该怎么设置？","干活时桌上的屏幕一亮我就走神，怎么办？"],
  ["3-5","每天查几次邮件比较合适？","每封信一来我就点开看，能不能攒到一起再回？"],
  ["4-4","项目工期总是估短了，怎么估更准？","我每回都跟老板说三天能做完，结果一周还交不了，下次怎么报时间？"],
  ["4-5","开会前要不要发议程？","大家坐下来才开始想今天要聊啥，怎么提前避免？"],
  ["4-15","怎么限制自己刷短视频的时间？","本来只想在抖音看五分钟，一抬头两小时过去了，咋办？"],
  ["4-18","选住处时通勤时间有多重要？","新房子便宜些，可我每天上下班得多坐一小时地铁，值得搬吗？"],
  ["5-1","怎么关掉不用的自动续费？","视频会员早就不看了，怎么每个月还从我卡里划钱？"],
  ["5-4","手机和宽带套餐多久检查一次？","我每月话费一百多，流量总用不完，有办法少交点吗？"],
  ["5-11","买电子产品要不要加钱买延长保修？","买冰箱时店员劝我多掏几百块，坏了多管两年，划算吗？"],
  ["23-17","不同题型是混着练还是分开练？","复习数学时，要把一种题做完二十道再换下一种吗？"],
];

function rank(list, id) {
  return list.slice(0, TOP_K).findIndex(entry => entry.id === id) + 1 || null;
}

function evaluate(cases, store, uniform) {
  const docs = new Map(store.entries.map(e => [e.id, e]));
  const rows = [];
  for (const [id, direct, paraphrase] of cases) {
    if (!docs.has(id)) throw new Error("Missing target " + id);
    for (const [style, query] of [["direct", direct], ["paraphrase", paraphrase]]) {
      const { lexical, dense, hits } = retrieve(store, query);
      rows.push({
        id, style, query, target: docs.get(id).title, top1: lexical[0]?.id || "-",
        rank: rank(lexical, id), uniform: rank(search(uniform, store.entries, query, TOP_K), id),
        dense: rank(dense, id), hybrid: rank(hits, id), hybridTop1: hits[0]?.id || "-",
      });
    }
  }
  const metrics = [];
  for (const [model, field] of [["BM25", "rank"], ["uniform BM25", "uniform"], ["Model2Vec", "dense"], ["Hybrid", "hybrid"]]) {
    for (const group of ["direct", "paraphrase", "all"]) {
      const items = rows.filter(r => group === "all" || group === r.style);
      const hit = k => items.filter(r => r[field] && r[field] <= k).length;
      const mrr = items.reduce((sum, r) => sum + (r[field] ? 1 / r[field] : 0), 0) / items.length;
      metrics.push({ model, group, n: items.length, "hit@1": hit(1), "hit@3": hit(3), "hit@12": hit(12),
        "MRR@12": Number(mrr.toFixed(4)) });
    }
  }
  return { metrics, rows };
}

async function run() {
  const path = process.argv.slice(2).find(arg => arg !== "--json") || "public/entries.json";
  let data;
  if (path === "--snapshot") {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Snapshot request failed with HTTP " + response.status);
    data = Buffer.from(await response.arrayBuffer());
  } else {
    data = await readFile(path);
  }
  const actual = createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex");
  if (actual !== blob) throw new Error("Different snapshot. Review target IDs before scoring. Use --snapshot for the original data.");
  const { entries, commit, builtAt } = JSON.parse(data);
  const model = await checkedModel(await readFile(new URL("../public/zh-model.bin", import.meta.url)));
  const index = buildIndex(entries);
  const uniform = buildIndex(entries, true);
  const store = { entries, index, vectors: denseIndex(model, encodeEntries(model, entries), entries.length) };
  const development = evaluate(pairs, store, uniform);
  const extra = JSON.parse(await readFile(new URL("holdout.json", import.meta.url)));
  const holdout = evaluate(extra, store, uniform);
  // A one-word probe, never added to either set of counts.
  const original = pairs.find(([id]) => id === "4-4")[2];
  const probes = [original, original.replace("报时间", "报工期")].map(query => {
    const { lexical, dense, hits } = retrieve(store, query);
    const bm25Rank = search(index, entries, query, entries.length).findIndex(e => e.id === "4-4") + 1 || null;
    return { id: "4-4", query, bm25Rank, rank: rank(lexical, "4-4"), dense: rank(dense, "4-4"), hybrid: rank(hits, "4-4") };
  });
  const documentFrequency = Object.fromEntries(["时间", "工期"].map(term => [term, index.lookup(term).length / 2]));
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ revision, commit, builtAt, ...development, probes, documentFrequency, holdout }, null, 2));
    return;
  }
  console.log("Family Guide ·", builtAt, "· book", commit, "·", entries.length, "entries");
  for (const [label, result] of [["Development", development], ["Held-out topics", holdout]]) {
    console.log(label, "· counts, then ranks (– means outside the top 12)");
    console.table(result.metrics);
    console.table(result.rows.map(({ id, style, query, rank, dense, hybrid }) =>
      ({ id, style, query, BM25: rank ?? "–", Model2Vec: dense ?? "–", Hybrid: hybrid ?? "–" })));
  }
  console.log("Additional wording check · not included in the counts", documentFrequency);
  console.table(probes);
  console.log("Synthetic questions with one target each. No answer or citation grading.");
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
