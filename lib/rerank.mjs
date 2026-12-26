import { fuse, POOL, retrieve, TOP_K } from "./retrieval.mjs";
import { vectorLookup } from "./vector-store.mjs";

export const MODEL = "@cf/baai/bge-reranker-base";
export const ROUTE_DEPTH = 48;
export const SHORTLIST = 64;
const DEADLINE_MS = 2500;

// Keep the original twelve, then fill the remaining slots from a wider RRF pass.
// Use one BM25 scan and one cosine scan for both paths.
export function shortlist(store, query, neighbors) {
  const initial = retrieve(store, query, ROUTE_DEPTH, neighbors);
  const wider = fuse(initial.lexical, initial.dense, query, SHORTLIST);
  const unique = new Map(initial.hits.map(entry => [entry.id, entry]));
  for (const entry of wider) {
    if (unique.size >= SHORTLIST) break;
    unique.set(entry.id, entry);
  }
  return { initial, wider, candidates: [...unique.values()] };
}

// Bound text by Unicode code points so clipping cannot split a surrogate pair.
// The model receives public passages, the question, and at most one prior user turn.
const clip = (value, size) => Array.from(value.trim()).slice(0, size).join("");

export function modelInput(candidates, question, previous = "") {
  const query = [clip(question, 160), clip(previous, 80)].filter(Boolean).join("\n");
  const contexts = candidates.map(({ title, human }) => ({
    text: clip([title, human].filter(Boolean).join("\n"), 220),
  }));
  return { query, contexts, top_k: contexts.length };
}

// Cloudflare returns zero-based context positions, not book IDs. Requiring every
// score avoids treating a truncated response as evidence against the missing rows.
export function orderByScore(candidates, response) {
  if (!Array.isArray(response) || response.length !== candidates.length) return null;
  const scores = new Array(candidates.length);
  for (const row of response) {
    const i = row?.id;
    if (!Number.isInteger(i) || i < 0 || i >= candidates.length ||
        scores[i] !== undefined || !Number.isFinite(row.score)) return null;
    scores[i] = row.score;
  }
  return candidates.map((entry, i) => ({ entry, score: scores[i] }))
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K).map(item => item.entry);
}

async function score(ai, input) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      resolve({ reason: "timeout" });
      controller.abort();
    }, DEADLINE_MS);
  });
  try {
    const result = await Promise.race([
      ai.run(MODEL, input, { signal: controller.signal }), timeout,
    ]);
    return result?.reason === "timeout" ? { reason: "timeout" } : { rows: result?.response };
  } catch {
    return { reason: controller.signal.aborted ? "timeout" : "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

// Explicit opt-in only. No Workers AI request on the default path or BM25 rollback.
export async function rankedSearch(store, question, previous, env) {
  const query = [question, previous].filter(Boolean).join(" ").trim();
  const enabled = env.RERANKER === "bge";
  const bound = enabled && typeof env.AI?.run === "function";
  const { neighbors, reason: vectorReason } = await vectorLookup(store, query, bound ? ROUTE_DEPTH : POOL, env);
  const backend = { vectorBackend: neighbors ? "vectorize" : "local", vectorReason };
  if (!bound || !store.vectors) {
    return { ...retrieve(store, query, POOL, neighbors), ...backend, reranker: "off",
      reason: !enabled ? null : !store.vectors ? "bm25" : "missing-binding" };
  }
  const { initial, candidates } = shortlist(store, query, neighbors);
  const fallback = reason => ({ ...initial, ...backend, reranker: "off", reason });
  if (initial.mode === "bm25") return fallback("bm25");
  if (candidates.length < 2) return fallback("too-few");
  if (initial.hits[0].title === query) return fallback("exact-title");
  const result = await score(env.AI, modelInput(candidates, question, previous));
  if (result.reason) return fallback(result.reason);
  const hits = orderByScore(candidates, result.rows);
  if (!hits) return fallback("invalid-response");
  return { ...initial, ...backend, hits, reranker: "bge", reason: null };
}
