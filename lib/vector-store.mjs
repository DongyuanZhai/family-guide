import { DIM, queryVector, rankVectors } from "./embeddings.mjs";

const TIMEOUT_MS = 600;

// Include a margin around the cut. Float32 KNN can disagree with JS cosine
// at near-ties. Both retrieval depths stay below Vectorize's 100-ID ceiling.
export function databaseDepth(depth, count) {
  return Math.min(Math.ceil(depth * 4 / 3), count);
}

// Version both IDs and namespaces. Upserting the next snapshot cannot replace
// rows that an older deployment is still reading. No question or book text.
export function* records({ rows, inverseNorms, namespace }) {
  if (!namespace) throw new Error("Missing verified vector namespace");
  for (let i = 0; i < inverseNorms.length; i++) {
    if (!inverseNorms[i]) continue;
    const row = rows.subarray(i * DIM, (i + 1) * DIM);
    const values = Array.from(row, x => Math.fround(x * inverseNorms[i]));
    yield { id: namespace + ":" + i, namespace, values };
  }
}

function positions(result, vectors, count) {
  const prefix = vectors.namespace + ":";
  if (result?.count !== count || !Array.isArray(result.matches) || result.matches.length !== count) return null;
  const rows = new Set();
  for (const match of result.matches) {
    if (typeof match?.id !== "string" || !Number.isFinite(match.score)) return null;
    const i = Number(match.id.slice(prefix.length));
    if (!Number.isInteger(i) || match.id !== prefix + i || !vectors.inverseNorms[i] ||
        (match.namespace != null && match.namespace !== vectors.namespace)) return null;
    rows.add(i);
  }
  return rows.size === count ? [...rows] : null;
}

// Calling Vectorize is opt-in per uploaded book snapshot. If anything is wrong,
// leave neighbors undefined and let retrieve() run the exact local scan.
export async function vectorLookup({ vectors, entries }, query, depth, env) {
  if (!vectors || !env.VECTORIZE_NAMESPACE) return {};
  if (vectors.namespace !== env.VECTORIZE_NAMESPACE) return { reason: "snapshot-mismatch" };
  if (typeof env.VECTORS?.query !== "function") return { reason: "missing-binding" };
  const q = queryVector(vectors, query);
  if (!q || !vectors.indexed) return {};
  const topK = databaseDepth(depth, vectors.indexed);
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve("timeout"), TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([
      env.VECTORS.query(Float32Array.from(q), {
        namespace: vectors.namespace, topK, returnValues: false, returnMetadata: "none",
      }),
      timeout,
    ]);
    if (result === "timeout") return { reason: "timeout" };
    const rows = positions(result, vectors, topK);
    if (!rows) return { reason: "invalid-response" };
    const neighbors = rankVectors(vectors, entries, q, depth, rows);
    if (!neighbors.length) return { reason: "no-positive-match" };
    return { neighbors };
  } catch {
    return { reason: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
