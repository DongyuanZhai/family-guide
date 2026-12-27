import { fuse, retrieve, TOP_K } from "./retrieval.mjs";
import { referenceFor } from "../public/reference.mjs";

export const MODEL = "@cf/baai/bge-reranker-base";
export const ROUTE_DEPTH = 48;
export const SHORTLIST = 64;
const PROMOTIONS = 3;
const DEADLINE_MS = 2500;

// Keep the original twelve, then fill the remaining slots from a wider RRF pass.
// Use one BM25 scan and one cosine scan for both paths.
export function shortlist(store, query) {
  const initial = retrieve(store, query, ROUTE_DEPTH);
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

// Only the first three model choices can displace a result. Even if all three
// are new, the first nine hybrid passages survive in the twelve sent to chat.
export function keepHybrid(initial, ranked) {
  const seen = new Set();
  const hits = [];
  for (const entry of [...ranked.slice(0, PROMOTIONS), ...initial]) {
    if (seen.has(entry.id)) continue;
    hits.push(entry);
    seen.add(entry.id);
    if (hits.length === TOP_K) break;
  }
  return hits;
}

async function score(ai, input, signal) {
  const controller = new AbortController();
  let stop;
  const deadline = new Promise(resolve => {
    stop = reason => {
      resolve({ reason });
      controller.abort();
    };
  });
  const cancel = () => stop("cancelled");
  const timer = setTimeout(() => stop("timeout"), DEADLINE_MS);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    // Stop waiting even if the binding does not honor the abort signal.
    const call = Promise.resolve(ai.run(MODEL, input, { signal: controller.signal }))
      .then(result => ({ rows: result?.response }));
    return await Promise.race([call, deadline]);
  } catch {
    return { reason: "unavailable" };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

// The experiment in #4 used a different flag. Never reactivate an old deployment's setting.
export async function rankedSearch(store, question, previous, env, signal) {
  const query = question + " " + previous;
  const enabled = env.RERANKER === "bge-guarded";
  const bound = enabled && typeof env.AI?.run === "function";
  if (!bound || !store.vectors) {
    return { ...retrieve(store, query), reranker: "off",
      reason: !enabled ? null : !store.vectors ? "bm25" : "missing-binding" };
  }
  const { initial, candidates } = shortlist(store, query);
  const fallback = reason => ({ ...initial, reranker: "off", reason });
  if (initial.mode === "bm25") return fallback("bm25");
  if (candidates.length < 2) return fallback("too-few");
  if (referenceFor(question)) return fallback("reference");
  const title = question.trim();
  if (initial.hits[0]?.title === query.trim() ||
      store.entries.some(entry => entry.title === title)) return fallback("exact-title");
  if (signal?.aborted) return fallback("cancelled");
  const result = await score(env.AI, modelInput(candidates, question, previous), signal);
  if (result.reason) return fallback(result.reason);
  const ranked = orderByScore(candidates, result.rows);
  if (!ranked) return fallback("invalid-response");
  return { ...initial, hits: keepHybrid(initial.hits, ranked), reranker: "bge-guarded", reason: null };
}
