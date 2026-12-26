#!/usr/bin/env node
// Family Guide | small retrieval diagnostic, Node.js 18+
// Offline: node docs/check-retrieval.mjs path/to/public/entries.json
// Online:  node docs/check-retrieval.mjs --snapshot  (downloads only the pinned JSON)
// No model calls, no credentials, no access to private questions.
// Source: https://github.com/DongyuanZhai/family-guide/blob/dff19db00353fefaff023827119a9349575f686f/functions/api/ask.js#L12-L65
// The baseline below uses the original tokenizer, field weights, scoring and cutoff.
// An optional control assigns all indexed fields a weight of 1.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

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

const TOP_K = 12;

// ---------- 检索：字符二元组 + BM25 ----------
// 中文没有空格分词，把每两个相邻汉字当一个词（"养老金" -> "养老","老金"），足够应付关键词匹配。

function tokenize(s) {
  const out = [];
  for (const run of s.toLowerCase().match(/[一-鿿]+|[a-z0-9]+/g) || []) {
    if (/^[a-z0-9]/.test(run)) out.push(run);
    else if (run.length === 1) out.push(run);
    else for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2));
  }
  return out;
}

function buildIndex(entries, uniform = false) {
  const FIELDS = [
    ["title", 3], ["secTitle", 2], ["secHint", 1.5], ["human", 2], ["gain", 1], ["note", 1], ["cost", 0.5],
  ];
  const docs = entries.map((e) => {
    const tf = new Map();
    let len = 0;
    for (const [f, weight] of FIELDS) {
      const w = uniform ? 1 : weight;
      for (const t of tokenize(e[f] || "")) {
        tf.set(t, (tf.get(t) || 0) + w);
        len += w;
      }
    }
    return { tf, len };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length;
  return { docs, df, avgLen, N: docs.length };
}

function search(index, entries, query, k) {
  const k1 = 1.2, b = 0.75;
  const q = [...new Set(tokenize(query))];
  const scores = index.docs.map((d, i) => {
    let s = 0;
    for (const t of q) {
      const f = d.tf.get(t);
      if (!f) continue;
      const n = index.df.get(t);
      const idf = Math.log(1 + (index.N - n + 0.5) / (n + 0.5));
      s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / index.avgLen));
    }
    return [s, i];
  });
  return scores.filter(([s]) => s > 0).sort((a, b2) => b2[0] - a[0]).slice(0, k).map(([, i]) => entries[i]);
}

async function run() {
  const path = process.argv.slice(2).find(arg => arg !== '--json') || 'public/entries.json';
  let data;
  if (path === '--snapshot') {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Snapshot request failed with HTTP ' + response.status);
    data = Buffer.from(await response.arrayBuffer());
  } else {
    data = await readFile(path);
  }
  const actual = createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
  if (actual !== blob) throw new Error('Different snapshot. Review target IDs before scoring. Use --snapshot for the original data.');
  const { entries, commit, builtAt } = JSON.parse(data);
  if (!process.argv.includes('--json')) console.log('Family Guide ·', builtAt, '· book', commit, '·', entries.length, 'entries');
  const docs = new Map(entries.map(e => [e.id, e]));
  const baseline = buildIndex(entries);
  const uniform = buildIndex(entries, true);
  const rows = [];
  function rank(index, query, id) {
    const hits = search(index, entries, query, TOP_K);
    const i = hits.findIndex(e => e.id === id);
    return i < 0 ? null : i + 1;
  }
  for (const [id, direct, paraphrase] of pairs) {
    if (!docs.has(id)) throw new Error('Missing target ' + id);
    for (const [style, query] of [['direct', direct], ['paraphrase', paraphrase]]) {
      const results = search(baseline, entries, query, TOP_K);
      rows.push({ id, style, query, rank: rank(baseline, query, id), uniform: rank(uniform, query, id),
        top1: results[0]?.id || '-', target: docs.get(id).title });
    }
  }
  const metrics = [];
  for (const [model, field] of [['current BM25', 'rank'], ['uniform BM25', 'uniform']]) {
    for (const group of ['direct', 'paraphrase', 'all']) {
      const items = rows.filter(r => group === 'all' || group === r.style);
      const hit = k => items.filter(r => r[field] !== null && r[field] <= k).length;
      metrics.push({ model, group, n: items.length, 'hit@1': hit(1), 'hit@3': hit(3), 'hit@12': hit(12) });
    }
  }
  // Post-hoc wording check. Exclude these two probes from the reported counts.
  const original = pairs.find(([id]) => id === '4-4')[2];
  const probes = [original, original.replace('报时间', '报工期')].map(query => ({
    id: '4-4', query, rank: rank(baseline, query, '4-4')
  }));
  const documentFrequency = Object.fromEntries(
    ['时间', '工期'].map(term => [term, baseline.df.get(term)])
  );
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({revision, commit, builtAt, metrics, rows, probes, documentFrequency}, null, 2));
  } else {
    console.table(metrics);
    console.log('Indexed entries per term', documentFrequency);
    console.log('Counts above. Ranks below. A dash means outside the first 12 candidates.');
    console.table(rows.map(({ id, style, query, rank, uniform, top1 }) =>
      ({id, style, query, rank: rank ?? '-', uniform: uniform ?? '-', top1})));
    console.log('Additional wording check (excluded from the counts)');
    console.table(probes.map(p => ({ ...p, rank: p.rank ?? '-' })));
    console.log('Development examples only. One target per question. No generation or citation grading.');
  }
}

run().catch(error => {
  console.error(error.message);
  console.error('Use Node 18+ with a local copy of public/entries.json at', revision, 'or pass --snapshot.');
  process.exitCode = 1;
});
