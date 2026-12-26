import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { localStore } from "../scripts/local-store.mjs";
import { databaseDepth, records, vectorLookup } from "../lib/vector-store.mjs";
import { denseSearch, DIM } from "../lib/embeddings.mjs";
import { rankedSearch, shortlist } from "../lib/rerank.mjs";
import { POOL, retrieve } from "../lib/retrieval.mjs";
import { onRequestPost } from "../functions/api/ask.js";

const store = await localStore();
const question = "怎么预估项目时间？";
const { entries, vectors } = store;
const exported = [...records(vectors)];
const local = retrieve(store, question);
const options = query => ({ VECTORIZE_NAMESPACE: vectors.namespace, VECTORS: { query } });
const ids = list => list.map(entry => entry.id);

// Simulate a database returning each ID from the nearest set in arbitrary order.
function neighbors(topK) {
  const hits = denseSearch(vectors, entries, question, topK);
  const matches = hits.map(e => ({ id: vectors.namespace + ":" + entries.indexOf(e), score: 0.5 }));
  return { count: matches.length, matches: matches.reverse() };
}

test("database exports are numeric, normalized, revision-specific and free of text fields", () => {
  assert.equal(exported.length, vectors.indexed);
  assert.equal(new Set(exported.map(r => r.id)).size, exported.length);
  for (const record of exported) {
    assert.deepEqual(Object.keys(record).sort(), ["id", "namespace", "values"]);
    assert.match(record.id, /^fg-[a-f0-9]{32}:\d+$/);
    assert.ok(record.id.length < 64);
    assert.ok(record.id.startsWith(record.namespace + ":"));
    assert.equal(record.values.length, DIM);
    assert.ok(Math.abs(Math.hypot(...record.values) - 1) < 1e-6);
  }
  assert.equal(databaseDepth(24, 785), 32);
  assert.equal(databaseDepth(48, 785), 64);
  assert.equal(databaseDepth(48, 3), 3);
  assert.throws(() => [...records({ ...vectors, namespace: undefined })], /namespace/);
});

test("default, stale, absent, rollback and unsupported queries stay local", async () => {
  let calls = 0;
  const active = options(() => { calls++; });
  for (const [env, reason] of [
    [{ VECTORS: active.VECTORS }, undefined],
    [{ ...active, VECTORIZE_NAMESPACE: "other" }, "snapshot-mismatch"],
    [{ VECTORIZE_NAMESPACE: vectors.namespace }, "missing-binding"],
  ]) {
    const result = await rankedSearch(store, question, "", env);
    assert.equal(result.vectorReason, reason);
    assert.equal(result.vectorBackend, "local");
    assert.deepEqual(result.hits, local.hits);
  }
  assert.deepEqual(await vectorLookup(store, "PIN 123", POOL, active), {});
  assert.deepEqual(await vectorLookup({ ...store, vectors: null }, question, POOL, active), {});
  assert.equal(calls, 0);
});

test("rescore a wider set using exact local cosine before fusion and BGE", async () => {
  const depths = [];
  const env = options((vector, config) => {
    assert.ok(vector instanceof Float32Array);
    assert.equal(vector.length, DIM);
    assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-6);
    assert.deepEqual(config, { namespace: vectors.namespace, topK: config.topK,
      returnValues: false, returnMetadata: "none" });
    depths.push(config.topK);
    return neighbors(config.topK);
  });
  const result = await rankedSearch(store, question, "", env);
  assert.equal(result.vectorBackend, "vectorize");
  assert.deepEqual(ids(result.dense), ids(local.dense));
  assert.deepEqual(ids(result.hits), ids(local.hits));
  const withBge = await rankedSearch(store, question, "", { ...env, RERANKER: "bge", AI: {
    run: async (_model, input) => ({ response: input.contexts.map((_, id) => ({ id, score: id })) }),
  } });
  assert.equal(withBge.reranker, "bge");
  assert.deepEqual(ids(withBge.hits), ids(shortlist(store, question).candidates.slice(-12).reverse()));
  assert.deepEqual(depths, [32, 64]);
});

test("wrong namespace, bad IDs, partial lists, outages and timeouts use the full local scan", async () => {
  const { count, matches } = neighbors(databaseDepth(POOL, vectors.indexed));
  const first = matches[0];
  const bad = [null, matches[1], { ...first, namespace: "other" },
    { ...first, id: "other:0" }, { ...first, id: vectors.namespace + ":999999" },
    { ...first, score: NaN }, { ...first, score: "0.8" }];
  for (const response of [null, { count, matches: [] }, { count: 5, matches },
    ...bad.map(item => ({ count, matches: [item, ...matches.slice(1)] }))]) {
    const result = await rankedSearch(store, question, "", options(() => response));
    assert.equal(result.vectorReason, "invalid-response");
    assert.deepEqual(result.hits, local.hits);
  }
  for (const [query, reason] of [
    [() => { throw new Error("unavailable"); }, "unavailable"],
    [() => new Promise(() => {}), "timeout"],
  ]) {
    const result = await rankedSearch(store, question, "", options(query));
    assert.equal(result.vectorReason, reason);
    assert.deepEqual(result.hits, local.hits);
  }
});

test("POST never queries a database before authorization and exposes the actual backend", async t => {
  const ASSETS = { fetch: async url => new Response(await readFile(new URL("../public" + url.pathname, import.meta.url))) };
  let lookups = 0;
  const env = { ...options((_q, { topK }) => { lookups++; return neighbors(topK); }),
    ASSETS, ACCESS_CODE: "demo", DEEPSEEK_API_KEY: "unused" };
  t.mock.method(globalThis, "fetch", async () => new Response("data: [DONE]\n\n"));
  const post = code => onRequestPost({ env, request: new Request("https://example.invalid/api/ask", {
    method: "POST", body: JSON.stringify({ question, code }),
  }) });
  assert.equal((await post("bad")).status, 401);
  assert.equal(lookups, 0);
  const valid = await post("demo");
  assert.equal(valid.headers.get("X-Vector-Backend"), "vectorize");
  assert.equal(valid.headers.get("X-Vector-Fallback"), null);
  env.VECTORIZE_NAMESPACE = "stale";
  const stale = await post("demo");
  assert.equal(stale.headers.get("X-Vector-Backend"), "local");
  assert.equal(stale.headers.get("X-Vector-Fallback"), "snapshot-mismatch");
  assert.equal(stale.headers.get("X-Sources"), valid.headers.get("X-Sources"));
  env.RETRIEVAL_MODE = "bm25";
  assert.equal((await post("demo")).headers.get("X-Vector-Backend"), "off");
  assert.equal(lookups, 1);
});
