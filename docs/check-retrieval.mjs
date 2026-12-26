#!/usr/bin/env node
// Node 22+ · uses the same tokenizer, cosine search and fusion as POST /api/ask.
// No generation requests, credentials, or family conversations.
import { buildIndex, search } from "../lib/bm25.mjs";
import { retrieve, TOP_K } from "../lib/retrieval.mjs";
import { loadSnapshot, readPairs } from "../eval/snapshot.mjs";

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
  const { revision, commit, builtAt, store } = await loadSnapshot(path);
  const { entries, index } = store;
  const uniform = buildIndex(entries, true);
  const pairs = await readPairs("development.json");
  const development = evaluate(pairs, store, uniform);
  const extra = await readPairs("../docs/holdout.json");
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
