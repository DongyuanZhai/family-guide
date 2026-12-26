import { createHash } from "node:crypto";
import { composeMessages } from "../lib/messages.mjs";
import { MODEL, rankedSearch, shortlist } from "../lib/rerank.mjs";
import { TOP_K } from "../lib/retrieval.mjs";
import { readLog, replay, scoringInput } from "./replay.mjs";
import { loadSnapshot, readPairs } from "./snapshot.mjs";

export const methods = ["bm25", "current", "hybrid", "bge"];
export const categories = ["followUp", "switch", "multi", "outside"];

export async function scenarios({ book, inputs, scores } = {}) {
  const { store, commit } = await loadSnapshot(book);
  const fixture = await readPairs("dialogues.json");
  const cached = inputs ? [] : await readLog(scores || new URL("dialogue-scores.jsonl", import.meta.url));
  const entries = new Map(store.entries.map(e => [e.id, e]));
  const seen = new Set(), rows = [];
  for (const group of categories) {
    for (const [index, [previous, question, targets]] of fixture[group].entries()) {
      const id = group + "-" + (index + 1);
      const min = group === "multi" ? 2 : group === "outside" ? 0 : 1;
      if (!question.trim() || seen.has(question) || (["followUp", "switch"].includes(group) && !previous) ||
          targets.length !== min || new Set(targets).size !== min || targets.some(t => !entries.has(t))) {
        throw new Error("Invalid label or duplicate question for " + id);
      }
      seen.add(question);
      const query = [question, previous].filter(Boolean).join(" ");
      const { candidates } = shortlist(store, query);
      const example = scoringInput(candidates, question, previous);
      if (inputs) {
        rows.push(example);
        continue;
      }
      const { response } = replay(candidates, example, cached[rows.length], id);
      // Exercise the actual search path. Refuse to replay cached logits if a
      // query, an input passage or even the order of the candidates changes.
      const AI = { run: async (model, data) => {
        if (model !== MODEL || JSON.stringify(data) !== JSON.stringify(example.input)) {
          throw new Error("Model input mismatch");
        }
        return { response };
      } };
      const reranked = await rankedSearch(store, question, previous, { RERANKER: "bge", AI });
      if (reranked.reranker !== "bge") throw new Error("Reranking skipped for " + id);
      const paths = {
        bm25: await rankedSearch({ ...store, vectors: null }, question, previous, {}),
        current: await rankedSearch(store, question, "", {}),
        hybrid: await rankedSearch(store, question, previous, {}),
        bge: reranked,
      };
      const results = {};
      for (const [name, path] of Object.entries(paths)) results[name] = path.hits.map(e => e.id);
      rows.push({ id, group, previous, question, targets, results });
    }
  }
  if (!inputs && cached.length !== rows.length) throw new Error("Unexpected score count");
  return { commit, entries, rows };
}

export function retrievalMetrics(rows) {
  return categories.flatMap(group => methods.map(method => {
    const subset = rows.filter(row => row.group === group);
    const count = test => subset.filter(row => test(row.results[method], row.targets)).length;
    const all = k => count((hits, targets) => targets.every(id => hits.slice(0, k).includes(id)));
    const common = { group, method, n: subset.length, withContext: count(hits => hits.length > 0) };
    if (group === "outside") return common;
    return { ...common, all1: group === "multi" ? null : all(1), all3: all(3), all12: all(TOP_K) };
  }));
}

export function promptFor(entries, row, method) {
  const sources = row.results[method];
  const history = row.previous ? [{ role: "user", content: row.previous }] : [];
  // Only retrieval varies. Keep the same user history in every generation prompt.
  const messages = composeMessages(sources.map(id => entries.get(id)), row.question, history);
  const key = method + "/" + row.id;
  const digest = createHash("sha256").update(JSON.stringify([key, sources, messages])).digest("hex");
  return { key, digest, messages };
}
