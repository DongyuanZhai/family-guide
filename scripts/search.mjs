// Try the deployed assets locally, without calling the answer model.
import { readFile } from "node:fs/promises";
import { loadStore } from "../lib/store.mjs";
import { retrieve, TOP_K } from "../lib/retrieval.mjs";

const question = process.argv.slice(2).join(" ").trim();
if (!question || question.length > 500) {
  console.error('Usage: node scripts/search.mjs "租房押金怎么退"');
  process.exitCode = 1;
} else {
  const ASSETS = {
    async fetch(url) {
      return new Response(await readFile(new URL("../public" + url.pathname, import.meta.url)));
    },
  };
  const store = await loadStore({ ASSETS, RETRIEVAL_MODE: process.env.RETRIEVAL_MODE }, "https://local.invalid/");
  const { lexical, dense, hits, mode } = retrieve(store, question);
  console.log(store.meta.commit, "·", store.entries.length, "entries ·", mode, store.fallback || "");
  const rank = (list, entry) => list.indexOf(entry) + 1 || "–";
  console.log("Input ranks cover the top", 2 * TOP_K, "per list. A dash means no contribution.");
  console.table(hits.map((entry, i) => ({
    rank: i + 1, id: entry.id, BM25: rank(lexical, entry), Model2Vec: rank(dense, entry), title: entry.title,
  })));
}
