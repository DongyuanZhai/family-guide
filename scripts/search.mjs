// Try the deployed assets locally, without calling the answer model.
import { localBook, localStore } from "./local-store.mjs";
import { searchBook } from "../lib/source-search.mjs";
import { referenceFor } from "../public/reference.mjs";
import { retrieve, TOP_K } from "../lib/retrieval.mjs";

const question = process.argv.slice(2).join(" ").trim();
if (!question || question.length > 500) {
  console.error('Usage: node scripts/search.mjs "租房押金怎么退"');
  process.exitCode = 1;
} else if (referenceFor(question)) {
  const { version, results, reference } = searchBook(await localBook(), question);
  if (!results.length) {
    console.error(reference.section === null ? "请补上节号，例如 4-4。" :
      "本版没有第 " + reference.section + " 节第 " + reference.number + " 条。");
    process.exitCode = 1;
  } else {
    const [entry] = results;
    console.log(version, "·", entry.label);
    console.log([entry.title, entry.human, entry.url].filter(Boolean).join("\n"));
  }
} else {
  const store = await localStore(process.env.RETRIEVAL_MODE);
  const { lexical, dense, hits, mode } = retrieve(store, question);
  console.log(store.meta.commit, "·", store.entries.length, "entries ·", mode, store.fallback || "");
  const rank = (list, entry) => list.indexOf(entry) + 1 || "–";
  console.log("Input ranks cover the top", 2 * TOP_K, "per list. A dash means no contribution.");
  console.table(hits.map((entry, i) => ({
    rank: i + 1, id: entry.id, BM25: rank(lexical, entry), Model2Vec: rank(dense, entry), title: entry.title,
  })));
}
