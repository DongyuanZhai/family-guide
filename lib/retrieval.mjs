import { search } from "./bm25.mjs";
import { denseSearch } from "./embeddings.mjs";

export const TOP_K = 12;
const POOL = 2 * TOP_K;

// Weighted reciprocal rank fusion. BM25 scores and cosine similarities have different scales.
// Each list is already unique. In a tie preserve the original BM25 order, then dense order.
export function fuse(lexical, dense, limit = TOP_K) {
  const byId = new Map();
  for (const [list, weight] of [[lexical, 1], [dense, 0.7]]) {
    list.forEach((entry, offset) => {
      const hit = byId.get(entry.id) || { entry, score: 0 };
      hit.score += weight / (10 + offset + 1);
      byId.set(entry.id, hit);
    });
  }
  return [...byId.values()].sort((a, b) => b.score - a.score)
    .slice(0, limit).map(({ entry }) => entry);
}

export function retrieve({ entries, index, vectors }, query) {
  const lexical = search(index, entries, query, POOL);
  const dense = vectors ? denseSearch(vectors, entries, query, POOL) : [];
  const hits = dense.length ? fuse(lexical, dense) : lexical.slice(0, TOP_K);
  return { hits, lexical, dense, mode: dense.length ? "hybrid" : "bm25" };
}
