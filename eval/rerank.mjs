// Node 22+. Export only synthetic query/passage pairs or replay local BGE scores.
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { loadSnapshot, readPairs } from "./snapshot.mjs";
import { MODEL, modelInput, orderByScore, shortlist } from "../lib/rerank.mjs";
import { TOP_K } from "../lib/retrieval.mjs";

const { values: flags } = parseArgs({ options: {
  snapshot: { type: "boolean" }, book: { type: "string" }, inputs: { type: "boolean" },
  scores: { type: "string" }, json: { type: "boolean" },
} });

function position(list, id) {
  return list.findIndex(item => item.id === id) + 1 || null;
}

function summarize(rows) {
  const metrics = [];
  for (const split of new Set(rows.map(row => row.split))) {
    for (const style of ["direct", "paraphrase"]) {
      const group = rows.filter(row => row.style === style && row.split === split);
      for (const method of ["bm25", "hybrid", "wider", "bge"]) {
        const ranks = group.map(r => r[method] ?? Infinity);
        const hits = k => ranks.filter(rank => rank <= k).length;
        const mrr = ranks.reduce((sum, rank) => sum + 1 / rank, 0) / ranks.length;
        metrics.push({ split, style, method, n: ranks.length, "hit@1": hits(1),
          "hit@3": hits(3), "hit@12": hits(TOP_K), "MRR@12": Number(mrr.toFixed(4)) });
      }
    }
  }
  return metrics;
}

async function run() {
  if (flags.book && flags.snapshot) throw new Error("Choose either --book or --snapshot.");
  if (flags.inputs && (flags.json || flags.scores)) throw new Error("Choose either export or replay.");
  const { commit, store } = await loadSnapshot(flags.snapshot ? "--snapshot" : flags.book);
  const groups = [
    ["dev", await readPairs("development.json")],
    ["previous", await readPairs("../docs/holdout.json")],
    ["unseen", await readPairs("rerank-cases.json")],
  ];
  const recorded = flags.inputs ? [] :
    (await readFile(flags.scores || new URL("bge-scores.jsonl", import.meta.url), "utf8"))
      .trim().split(/\r?\n/).map(line => JSON.parse(line));
  const rows = [];
  const ids = new Set(), queries = new Set(), oldSections = new Set();
  for (const [split, examples] of groups) {
    for (const [id, direct, paraphrase] of examples) {
      const target = store.entries.find(entry => entry.id === id);
      if (!target || ids.has(id)) throw new Error("Missing or duplicate target " + id);
      ids.add(id);
      if (split !== "unseen") oldSections.add(target.sec);
      else if (oldSections.has(target.sec)) throw new Error("Reused section " + target.sec);
      for (const [style, query] of [["direct", direct], ["paraphrase", paraphrase]]) {
        if (!query?.trim() || queries.has(query)) throw new Error("Missing or duplicate question for " + id);
        queries.add(query);
        const { initial, wider, candidates } = shortlist(store, query);
        if (initial.mode !== "hybrid" || initial.hits[0]?.title === query.trim()) {
          throw new Error("This case would bypass the reranker: " + id);
        }
        const input = modelInput(candidates, query);
        // Bind scores to the actual text and candidate order, including duplicate titles.
        const digest = createHash("sha256").update(JSON.stringify([MODEL, candidates.map(c => c.id), input])).digest("hex");
        if (flags.inputs) {
          console.log(JSON.stringify({ digest, input }));
          continue;
        }
        const saved = recorded[rows.length];
        if (saved?.digest !== digest || !Array.isArray(saved.scores)) {
          throw new Error("Missing or stale scores for " + id + " " + style + ". Regenerate from --inputs.");
        }
        const hits = orderByScore(candidates, saved.scores.map((score, id) => ({ id, score })));
        if (!hits) throw new Error("Invalid scores for " + id);
        rows.push({ split, id, style, query, target: target.title,
          bm25: position(initial.lexical.slice(0, TOP_K), id), hybrid: position(initial.hits, id),
          wider: position(wider.slice(0, TOP_K), id), candidate: position(candidates, id),
          bge: position(hits, id), count: candidates.length,
          before: initial.hits.map(e => e.id), after: hits.map(e => e.id) });
      }
    }
  }
  if (flags.inputs) return;
  if (recorded.length !== rows.length) throw new Error("Unexpected extra score rows.");
  const metrics = summarize(rows);
  if (flags.json) {
    console.log(JSON.stringify({ commit, metrics, rows }, null, 2));
    return;
  }
  console.log("Family Guide · book", commit, "· replayed scores from local quantized BGE");
  console.table(metrics);
  for (const split of ["dev", "previous", "unseen"]) {
    const subset = rows.filter(row => row.split === split && row.style === "paraphrase");
    console.log(split, "conversational targets in shortlist:", subset.filter(r => r.candidate).length, "/", subset.length);
    console.table(subset.map(({ id, query, hybrid, wider, candidate, bge }) => ({
      id, query, hybrid: hybrid ?? "-", wider: wider ?? "-", shortlist: candidate ?? "-", bge: bge ?? "-",
    })));
  }
  console.log("Synthetic questions with one target each. No generated answers were evaluated.");
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
