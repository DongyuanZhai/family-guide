import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { onRequestPost as search } from "../functions/api/search.js";
import { localStore } from "../scripts/local-store.mjs";
import { retrieve } from "../lib/retrieval.mjs";
import { searchBook, readingResults } from "../lib/source-search.mjs";
import { checkResults } from "../public/lookup.mjs";

const code = "demo";
const url = "https://example.invalid/api/search";
const api = (env, input) => search({ env, request: new Request(url, {
  method: "POST", body: typeof input === "string" ? input : JSON.stringify(input),
}) });
const labels = entries => entries.map(e => e.id);
const fail = () => { throw new Error("unexpected service request"); };

test("no invalid lookup reads the book, reports a secret or echoes a submitted question", async () => {
  let reads = 0;
  const env = { ACCESS_CODE: code, ASSETS: { fetch: async () => { reads++; fail(); } } };
  const text = "do-not-echo";
  for (const [input, status] of [
    ["{", 400], [{ question: text }, 401], [{ code: "wrong", question: text }, 401],
    ...[undefined, null, 0, {}, [], "", "  ", "🙂".repeat(250) + text].map(question => [{ code, question }, 400]),
  ]) {
    const res = await api(env, input);
    assert.equal(res.status, status);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert(!(await res.text()).includes(text));
  }
  assert.equal((await api({ ...env, ACCESS_CODE: "" }, { code: "", question: text })).status, 401);
  assert.equal(reads, 0);
  const failed = await api(env, { code, question: text });
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("Cache-Control"), "no-store");
  assert.doesNotMatch(await failed.text(), /service request|do-not-echo/);
});

test("keyword results supplement the reader without displacing any of the twelve originals", () => {
  const fixture = Array.from({ length: 15 }, (_, i) => ({
    id: "7-" + (i + 1), sec: 7, num: i + 1, title: "测试" + i, file: "book/test.md", human: "内容" + i,
  }));
  const hits = fixture.slice(0, 12);
  const lexical = [fixture[14], fixture[12], fixture[13], fixture[0]];
  const report = readingResults({ commit: "abcd123", builtAt: "2026-12-20" }, { hits, lexical, mode: "hybrid" });
  assert.deepEqual(report.keywordIds, ["7-15", "7-13", "7-14"]);
  assert.deepEqual(labels(report.results), [...labels(hits), ...report.keywordIds]);
  assert.equal(new Set(labels(report.results)).size, 15);
  assert.equal(hits.length, 12);
  const overlap = readingResults({ commit: "invalid", builtAt: "today" }, { hits, lexical: hits, mode: "bm25" });
  assert.deepEqual(labels(overlap.results), labels(hits));
  assert(overlap.results.every(e => e.url === null));
});

test("a keyword-only thirteenth row is readable but stays outside the model's twelve slots", async t => {
  const store = await localStore();
  if (store.meta.commit !== "9c131a5") return t.skip("Fixture is specific to the original book.");
  // Selected to exercise the cutoff. No claim about the relevance of the additional entry.
  const q = "残疾补助费";
  const { hits } = retrieve(store, q);
  const { results, keywords } = checkResults(searchBook(store, q));
  assert.equal(hits.length, 12);
  assert.equal(results.length, 13);
  assert.deepEqual(labels(results.slice(0, 12)), labels(hits));
  assert.equal(results[12].id, "19-15");
  assert.equal(keywords[2], results[12]);
});

test("search uses only local assets, even with external backends configured, and ignores chat state", async t => {
  const send = t.mock.method(globalThis, "fetch", fail);
  const reads = [];
  const ASSETS = { async fetch(location) {
    assert.equal(location.origin, new URL(url).origin);
    reads.push(location.pathname);
    return new Response(await readFile(new URL("../public" + location.pathname, import.meta.url)));
  } };
  const env = { ACCESS_CODE: code, ASSETS, VECTORIZE_NAMESPACE: "enabled", RECALL_MODE: "balanced", RERANKER: "bge" };
  for (const field of ["AI", "VECTORS", "UPSTREAM_URL", "DEEPSEEK_API_KEY"]) {
    Object.defineProperty(env, field, { get: fail });
  }
  const store = await localStore();
  const question = "工作量怎么估算";
  const response = await api(env, { code, question, history: ["hidden"], sentence: { vector: "hidden" }, ids: ["hidden"] });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Retrieval-Mode"), "hybrid");
  assert.equal(response.headers.get("X-Book-Version"), result.version);
  assert.deepEqual(Object.keys(result).sort(), ["keywordIds", "results", "version"]);
  const { hits, lexical } = retrieve(store, question);
  assert.deepEqual(labels(result.results.slice(0, 12)), labels(hits));
  assert.deepEqual(result.keywordIds, labels(lexical.slice(0, 3)));
  for (const r of result.results) {
    const e = store.entries.find(entry => entry.id === r.id);
    assert.equal(r.human, e.human);
    assert.equal(r.title, e.title);
    assert.equal(r.note, e.note);
    assert.equal(r.url, "https://github.com/eternity4719/HowToLiveBetter/blob/" + store.meta.commit + "/" + e.file);
  }
  assert.deepEqual(reads.sort(), ["/bm25.bin", "/entries.json", "/entry-vectors.bin", "/zh-model.bin"]);
  const empty = await api({ ...env, RETRIEVAL_MODE: "bm25" }, { code, question: "!!!!" });
  assert.equal(empty.headers.get("X-Retrieval-Mode"), "bm25");
  assert.deepEqual((await empty.json()).results, []);
  assert.equal(send.mock.callCount(), 0);
});
