import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { onRequestPost } from "../functions/api/ask.js";
import { onRequestPost as lookup } from "../functions/api/search.js";
import { buildAssets } from "../scripts/build-index.mjs";
import { loadStore } from "../lib/store.mjs";
import { retrieve, TOP_K } from "../lib/retrieval.mjs";
import { MODEL, SHORTLIST, modelInput, orderByScore, keepHybrid, rankedSearch, shortlist } from "../lib/rerank.mjs";

const url = "https://example.invalid/api/ask";
const question = "项目怎么安排会议时间？";
const entries = Array.from({ length: 85 }, (_, i) => ({
  id: "2-" + (i + 1), sec: 2, num: i + 1, file: "book/example.md",
  title: (i % 2 ? "安排会议" : "项目时间") + " " + i, human: "工作计划和时间安排",
  note: "private-test-note", src: "private-test-source",
}));
const book = Buffer.from(JSON.stringify({ entries, commit: "test", builtAt: "2026-12-20" }));
const model = await readFile(new URL("../public/zh-model.bin", import.meta.url));
const files = { "entries.json": book, "zh-model.bin": model, ...await buildAssets(book, model) };
const ASSETS = { fetch: async url => new Response(files[url.pathname.slice(1)]) };
const store = await loadStore({ ASSETS }, url);
const ids = list => list.map(e => e.id);
const options = run => ({ RERANKER: "bge-guarded", AI: { run } });
const reverse = contexts => contexts.map((_, id) => ({ id, score: id }));
const baseline = retrieve(store, question).hits;

test("a larger candidate pool preserves the baseline and admits new passages before the final cut", () => {
  const { initial, candidates } = shortlist(store, question);
  assert.deepEqual(initial.hits, baseline);
  assert.deepEqual(candidates.slice(0, TOP_K), baseline);
  assert.ok(candidates.length > TOP_K && candidates.length <= SHORTLIST);
  assert.equal(new Set(ids(candidates)).size, candidates.length);
  const hits = orderByScore(candidates, reverse(candidates).reverse());
  assert.deepEqual(hits, candidates.slice(-TOP_K).reverse());
  assert.deepEqual(orderByScore(candidates, reverse(candidates).map(r => ({ ...r, score: 0 })).reverse()), baseline);
  assert.deepEqual(candidates.slice(0, TOP_K), baseline);
});

test("three promotions keep the original first nine, deduplicate by ID and spend at most twelve slots", () => {
  for (let start = 0; start < 14; start++) {
    const original = entries.slice(0, TOP_K);
    const ranked = entries.slice(start, start + TOP_K).map(entry => ({ ...entry }));
    const hits = keepHybrid(original, ranked);
    assert.equal(new Set(ids(hits)).size, TOP_K);
    assert.deepEqual(ids(hits.slice(0, 3)), ids(ranked.slice(0, 3)));
    assert.ok(original.slice(0, 9).every(entry => ids(hits).includes(entry.id)));
    assert.deepEqual(ids(hits.slice(3)),
      ids(original).filter(id => !ids(ranked.slice(0, 3)).includes(id)).slice(0, 9));
  }
  assert.deepEqual(keepHybrid([], []), []);
  assert.deepEqual(keepHybrid(entries.slice(0, 2), [entries[1]]), [entries[1], entries[0]]);
});

test("only explicit opt-in can call the model, and rollback and full titles skip it", async () => {
  let calls = 0;
  const binding = options(() => { calls++; });
  for (const setting of [undefined, "off", "BGE", "bge", "true"]) {
    const result = await rankedSearch(store, question, "", { ...binding, RERANKER: setting });
    assert.equal(result.reranker, "off");
    assert.deepEqual(result.hits, baseline);
  }
  const missing = await rankedSearch(store, question, "", { RERANKER: "bge-guarded" });
  assert.equal(missing.reason, "missing-binding");
  assert.deepEqual(missing.hits, baseline);
  const disabled = await rankedSearch({ ...store, vectors: null }, question, "", binding);
  assert.equal(disabled.reason, "bm25");
  assert.deepEqual(disabled.hits, retrieve({ ...store, vectors: null }, question).hits);
  assert.equal((await rankedSearch(store, "PIN 1234", "", binding)).reason, "bm25");
  const title = await rankedSearch(store, " " + entries[0].title + " ", "", binding);
  assert.equal(title.reason, "exact-title");
  assert.equal(title.hits[0].id, entries[0].id);
  assert.equal((await rankedSearch(store, entries[0].title, question, binding)).reason, "exact-title");
  assert.equal((await rankedSearch(store, "第 2 节第 1 条", question, binding)).reason, "reference");
  assert.equal(calls, 0);
});

test("bounded text preserves Unicode and excludes unrelated book fields", () => {
  const input = modelInput([{ title: "题目", human: "🎧".repeat(300), note: "omit" }], "🌲".repeat(200), "旧".repeat(200));
  assert.equal(input.query, "🌲".repeat(160) + "\n" + "旧".repeat(80));
  assert.equal(input.contexts[0].text, "题目\n" + "🎧".repeat(217));
  assert.equal(input.top_k, 1);
});

test("reject malformed, missing, duplicate and out-of-range scores without partially reordering", async () => {
  const expected = reverse(shortlist(store, question).candidates);
  const changes = [null, {}, { id: -1, score: 1 }, { id: expected.length, score: 1 },
    { id: 0.5, score: 1 }, { id: 1, score: 1 }, { id: 0, score: Infinity },
    { id: 0, score: NaN }, { id: 0, score: "1" }];
  for (const response of [null, {}, [], expected.slice(1), ...changes.map(row => [row, ...expected.slice(1)])]) {
    const result = await rankedSearch(store, question, "", options(async () => ({ response })));
    assert.equal(result.reason, "invalid-response");
    assert.deepEqual(result.hits, baseline);
  }
  const failed = await rankedSearch(store, question, "", options(async () => { throw new Error("unavailable"); }));
  assert.equal(failed.reason, "unavailable");
  assert.deepEqual(failed.hits, baseline);
});

test("timeout aborts the optional call and restores the same twelve results", async () => {
  let aborted = false;
  const never = (_model, _input, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => { aborted = true; reject(new Error("stop")); });
  });
  const result = await rankedSearch(store, question, "", options(never));
  assert.equal(aborted, true);
  assert.equal(result.reason, "timeout");
  assert.deepEqual(result.hits, baseline);
});

test("a cancelled chat never starts generation, even when the scorer ignores abort", async t => {
  let generations = 0, scores = 0;
  t.mock.method(globalThis, "fetch", async () => { generations++; return new Response(); });
  for (const before of [true, false]) {
    const controller = new AbortController();
    if (before) controller.abort();
    const request = new Request(url, { method: "POST", signal: controller.signal,
      body: JSON.stringify({ question, code: "offline" }) });
    const env = { ASSETS, ACCESS_CODE: "offline", DEEPSEEK_API_KEY: "offline",
      ...options(() => {
        scores++;
        controller.abort();
        return new Promise(() => {});
      }) };
    const result = await onRequestPost({ request, env });
    assert.equal(result.status, 499);
  }
  assert.equal(scores, 1);
  assert.equal(generations, 0);
});

test("POST runs after authorization and keeps the streamed context and source order aligned", async t => {
  let requests = 0;
  const upstream = [];
  const previous = "项目要多久？";
  const body = { question, code: "demo-only", history: [
    { role: "user", content: "earlier-user" }, { role: "user", content: previous },
    { role: "assistant", content: "earlier-answer" },
  ] };
  const env = { ASSETS, ACCESS_CODE: body.code, DEEPSEEK_API_KEY: "fake-only",
    ...options(async (model, input, { signal }) => {
      requests++;
      assert.equal(signal.aborted, false);
      assert.equal(model, MODEL);
      assert.equal(input.query, question + "\n" + previous);
      assert.doesNotMatch(JSON.stringify(input), /private-test|earlier-|demo-only|fake-only/);
      assert.equal(input.top_k, input.contexts.length);
      return { response: reverse(input.contexts) };
    }) };
  const stream = "data: [DONE]\n\n";
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    upstream.push(JSON.parse(init.body).messages.at(-1).content);
    return new Response(stream);
  });
  const send = data => onRequestPost({ env, request: new Request(url, { method: "POST", body: JSON.stringify(data) }) });
  assert.equal((await send({ ...body, code: "invalid" })).status, 401);
  assert.equal((await send({ ...body, question: "" })).status, 400);
  assert.equal((await send({ ...body, question: "问".repeat(501) })).status, 400);
  assert.equal((await onRequestPost({ env: { ...env, DEEPSEEK_API_KEY: "" },
    request: new Request(url, { method: "POST", body: JSON.stringify(body) }) })).status, 500);
  const reader = await lookup({ env, request: new Request(url.replace("ask", "search"),
    { method: "POST", body: JSON.stringify(body) }) });
  assert.equal(reader.status, 200);
  assert.equal(requests, 0);
  assert.equal(upstream.length, 0);
  const answer = await send(body);
  assert.equal(answer.headers.get("X-Reranker"), "bge-guarded");
  assert.equal(answer.headers.get("X-Retrieval-Mode"), "hybrid");
  assert.equal(answer.headers.get("X-Reranker-Fallback"), null);
  assert.equal(await answer.text(), stream);
  const { initial, candidates } = shortlist(store, question + " " + previous);
  const expected = [...candidates.slice(-3).reverse(), ...initial.hits.slice(0, 9)];
  const sources = JSON.parse(decodeURIComponent(answer.headers.get("X-Sources")));
  assert.deepEqual(sources.map(s => s.title), expected.map(e => e.title));
  assert.deepEqual([...upstream[0].matchAll(/^### (第 \d+ 节第 \d+ 条)：/gm)].map(m => m[1]), sources.map(s => s.label));
  assert.equal(requests, 1);
  env.AI = { run: async () => ({ response: [] }) };
  const degraded = await send(body);
  assert.equal(degraded.headers.get("X-Reranker"), "off");
  assert.equal(degraded.headers.get("X-Reranker-Fallback"), "invalid-response");
  assert.equal(await degraded.text(), stream);
  const degradedHeader = degraded.headers.get("X-Sources");
  delete env.RERANKER;
  env.AI = { run: () => { requests++; throw new Error("Unexpected reranking"); } };
  const current = await send({ ...body, RERANKER: "bge-guarded" });
  assert.equal(current.headers.get("X-Reranker"), null);
  assert.equal(current.headers.get("X-Reranker-Fallback"), null);
  assert.equal(current.headers.get("X-Sources"), degradedHeader);
  assert.equal(upstream[1], upstream[2]);
  assert.equal(requests, 1);
  assert.equal(upstream.length, 3);
});
