import { retrieve } from "./retrieval.mjs";
import { referenceFor } from "../public/reference.mjs";

// The reader and the answer header link to the edition that was searched.
export function sourceFor(entry, revision) {
  return {
    label: `第 ${entry.sec} 节第 ${entry.num} 条`,
    title: entry.title,
    url: /^[a-f0-9]{7,40}$/.test(revision)
      ? `https://github.com/eternity4719/HowToLiveBetter/blob/${revision}/${entry.file}` : null,
  };
}

// No answer provider, browser encoder, external vector backend or chat state.
// Extra keyword matches belong to the reader only, never to a model prompt.
export function searchBook(store, question) {
  const reference = referenceFor(question);
  if (reference) {
    const { section, number } = reference;
    const { commit, builtAt } = store.meta;
    if (typeof commit !== "string" || !/^[a-f0-9]{7,40}$/.test(commit) ||
        typeof builtAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(builtAt)) {
      throw new Error("Missing book edition");
    }
    const id = section && section + "-" + number;
    const hits = id ? store.entries.filter(e => e.id === id) : [];
    // A broken snapshot must not supply an unrelated or empty passage.
    if (hits.length > 1 || hits.some(e => String(e.sec) !== section || String(e.num) !== number ||
        ![e.title, e.human].every(value => typeof value === "string" && value.trim()))) {
      throw new Error("Invalid or ambiguous entry");
    }
    return { ...readingResults(store.meta, { hits, lexical: [], mode: "reference" }), reference };
  }
  return readingResults(store.meta, retrieve(store, question.trim()));
}

export function readingResults({ commit, builtAt }, { hits, lexical, mode }) {
  const keywords = lexical.slice(0, 3);
  const entries = new Map(hits.map(e => [e.id, e]));
  for (const e of keywords) entries.set(e.id, e);
  const results = Array.from(entries.values(), e => ({
    id: e.id, ...sourceFor(e, commit),
    human: e.human, grade: e.grade ?? "", note: e.note ?? "",
    dispute: Boolean(e.dispute), todo: Boolean(e.todo),
  }));
  return { mode, version: commit + " " + builtAt, results, keywordIds: keywords.map(e => e.id) };
}
