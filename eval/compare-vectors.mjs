// Compare pre-encoded questions against the same public vectors in JS and SQLite.
import { spawnSync } from "node:child_process";
import { stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { localStore } from "../scripts/local-store.mjs";
import { rankVectors, queryVector } from "../lib/embeddings.mjs";
import { POOL, retrieve } from "../lib/retrieval.mjs";
import { ROUTE_DEPTH, shortlist } from "../lib/rerank.mjs";
import { databaseDepth, records, vectorLookup } from "../lib/vector-store.mjs";
import { readPairs } from "./snapshot.mjs";

const store = await localStore();
const { entries, vectors } = store;
if (!vectors?.indexed) throw new Error("No valid vector assets.");
const pairs = await Promise.all(["development.json", "../docs/holdout.json", "rerank-cases.json"].map(readPairs));
const prompts = pairs.flat().flatMap(([, direct, conversational]) => [direct, conversational]);
const encoded = prompts.map(query => queryVector(vectors, query));
const requested = [POOL, ROUTE_DEPTH];
const depths = requested.map(depth => databaseDepth(depth, vectors.indexed));
const run = spawnSync("python3", [fileURLToPath(new URL("sqlite_knn.py", import.meta.url))], {
  input: JSON.stringify({ rows: [...records(vectors)], queries: encoded.map(q => Array.from(Float32Array.from(q))), depths }),
  encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
});
if (run.error || run.status !== 0) {
  throw run.error || new Error(run.stderr + "\nInstall sqlite-vec==0.1.6 for Python 3.");
}

function latency(samples) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const at = p => Number(sorted[Math.ceil(p * samples.length) - 1].toFixed(4));
  return { p50ms: at(0.5), p95ms: at(0.95) };
}

const ids = list => list.map(e => e.id);
const equal = (a, b) => a.length === b.length && a.every((e, i) => e.id === b[i].id);
const { measurements, ...sqlite } = JSON.parse(run.stdout);
const comparisons = [];
for (const [pass, { depth: fetched, results, timings }] of measurements.entries()) {
  const depth = requested[pass];
  const lookup = q => rankVectors(vectors, entries, q, depth);
  for (const q of encoded.slice(0, 10)) lookup(q);
  const local = [];
  for (let t = 0; t < 5; t++) {
    for (const q of encoded) {
      const start = performance.now();
      lookup(q);
      local.push(performance.now() - start);
    }
  }

  let overlap = 0, total = 0, sameOrder = 0, sameDownstream = 0;
  const nearCutoff = [], differences = [], rescoring = [];
  for (const [i, question] of prompts.entries()) {
    // Exercise the actual ID validation and cosine rescoring. These are SQLite
    // results presented in the binding's shape, not live Vectorize measurements.
    const env = { VECTORIZE_NAMESPACE: vectors.namespace, VECTORS: {
      query: () => ({ count: results[i].length, matches: results[i] }),
    } };
    const { neighbors, reason } = await vectorLookup(store, question, depth, env);
    if (!neighbors) throw new Error("Rejected database response: " + reason);
    const exact = lookup(encoded[i]);
    const selected = results[i].map(row => Number(row.id.split(":").at(-1)));
    const beforeMargin = rankVectors(vectors, entries, encoded[i], depth, selected.slice(0, depth));
    if (!equal(exact, beforeMargin)) nearCutoff.push(i + 1);
    const start = performance.now();
    rankVectors(vectors, entries, encoded[i], depth, selected);
    rescoring.push(performance.now() - start);
    const expected = new Set(ids(exact));
    overlap += neighbors.filter(row => expected.has(row.id)).length;
    total += exact.length;
    if (equal(exact, neighbors)) sameOrder++;
    else differences.push(i + 1);
    const downstream = dense => depth === POOL ? retrieve(store, question, depth, dense).hits :
      shortlist(store, question, dense).candidates;
    if (equal(downstream(exact), downstream(neighbors))) sameDownstream++;
  }
  comparisons.push({ depth, fetched, overlap, total, sameOrder, sameDownstream, nearCutoff, differences,
    local: latency(local), sqlite: latency(timings), rescore: latency(rescoring) });
}

const packedBytes = (await stat(new URL("../public/entry-vectors.bin", import.meta.url))).size;
const report = { node: process.version, book: store.meta.commit, namespace: vectors.namespace,
  documents: vectors.indexed, prompts: prompts.length, packedBytes, sqlite, comparisons };
console.log(JSON.stringify(report, null, 2));
