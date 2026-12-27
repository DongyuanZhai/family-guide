import { retrieve } from "./retrieval.mjs";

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
