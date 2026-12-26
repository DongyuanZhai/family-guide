import { search } from "./bm25.mjs";
import { denseSearch } from "./embeddings.mjs";

export const TOP_K = 12;
export const POOL = 2 * TOP_K;

// Weighted reciprocal rank fusion. BM25 scores and cosine similarities have different scales.
// Each list is already unique. In a tie preserve the original BM25 order, then dense order.
export function fuse(lexical, dense, query = "", limit = TOP_K) {
  // A pasted book title identifies its entry even when related entries score well on both routes.
  const title = query.trim();
  const byId = new Map();
  for (const [list, weight] of [[lexical, 1], [dense, 0.7]]) {
    list.forEach((entry, offset) => {
      const hit = byId.get(entry.id) || { entry, score: 0, exact: Boolean(title) && entry.title === title };
      hit.score += weight / (10 + offset + 1);
      byId.set(entry.id, hit);
    });
  }
  return [...byId.values()]
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score)
    .slice(0, limit).map(({ entry }) => entry);
}

export function retrieve({ entries, index, vectors }, query, depth = POOL, neighbors) {
  const lexical = search(index, entries, query, depth);
  const dense = neighbors ?? (vectors ? denseSearch(vectors, entries, query, depth) : []);
  // A deeper pass must not change the fallback order when reranking is unavailable.
  const hits = dense.length
    ? fuse(lexical.slice(0, POOL), dense.slice(0, POOL), query)
    : lexical.slice(0, TOP_K);
  return { hits, lexical, dense, mode: dense.length ? "hybrid" : "bm25" };
}
