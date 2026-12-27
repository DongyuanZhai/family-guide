import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildIndex, search, packIndex, unpackIndex } from "../lib/bm25.mjs";
import { loadStore } from "../lib/store.mjs";
import { fuse, retrieve, TOP_K } from "../lib/retrieval.mjs";
import { buildAssets } from "../scripts/build-index.mjs";
import { onRequestPost } from "../functions/api/ask.js";

const url = "https://example.invalid/api/ask";
const entries = ["房租", "工资", "运动", "SIM 123"].map((title, i) => ({
  id: "1-" + (i + 1), sec: 1, num: i + 1, title, human: title, file: "book/example.md",
}));
const book = Buffer.from(JSON.stringify({ entries, commit: "test", builtAt: "2026-12-20" }));
const model = await readFile(new URL("../public/zh-model.bin", import.meta.url));
const files = { "entries.json": book, "zh-model.bin": model, ...await buildAssets(book, model) };
const ids = entries => entries.map(e => e.id);

function environment(changes = {}) {
  const data = { ...files, ...changes };
  const reads = [];
  const ASSETS = {
    async fetch(address, { signal }) {
      const path = address.pathname.slice(1);
      reads.push(path);
      const file = data[path];
      if (typeof file === "function") return file(signal);
      return file ? new Response(file) : new Response("missing", { status: 404 });
    },
  };
  return { ASSETS, reads, ACCESS_CODE: "test-only", DEEPSEEK_API_KEY: "fake-key" };
}

test("packed postings preserve field weights, Han bigrams, ties and Latin tokens", () => {
  const docs = [{ id: 1, title: "电话卡" }, { note: "电话卡" }, { id: 2, title: "电话卡" },
    { cost: "话卡 SIM 123" }, { secHint: "电话" }];
  const original = buildIndex(docs);
  const packed = unpackIndex(packIndex(original), docs.length);
  for (const query of ["电话", "话卡", "sim 123", "电话 电话", "", "🧑", "A", "龿龿"]) {
    assert.deepEqual(search(packed, docs, query, 12), search(original, docs, query, 12));
  }
  // The short hint wins on length normalization. The two identical titles keep book order.
  assert.deepEqual(search(packed, docs, "电话", 3), [docs[4], docs[0], docs[2]]);
  assert.deepEqual(search(packed, docs, "sIM", 12), [docs[3]]);
});

test("a real vector can retrieve an entry with zero shared BM25 tokens", async () => {
  const env = environment();
  const store = await loadStore(env, url);
  const result = retrieve(store, "租房");
  assert.equal(result.mode, "hybrid");
  assert.deepEqual(result.lexical, []);
  assert.equal(result.hits[0].id, "1-1");
  assert.equal(await loadStore(env, url), store);
  assert.equal(env.reads.length, 4);
  for (const query of ["SIM 123", "家", "单单", "", "🎒"]) {
    const result = retrieve(store, query);
    assert.equal(result.mode, "bm25");
    assert.deepEqual(result.hits, result.lexical.slice(0, TOP_K));
  }
});

test("fusion combines shared IDs once, admits dense-only hits, caps and breaks ties deterministically", () => {
  const a = Array.from({ length: 24 }, (_, id) => ({ id: String(id) }));
  const b = [{ id: "second-list-only" }, { id: "1" }];
  const hits = fuse(a, b);
  assert.equal(hits[0].id, "1");
  assert.ok(ids(hits).includes("second-list-only"));
  assert.equal(new Set(ids(hits)).size, 12);
  assert.deepEqual(fuse(a, b), hits);
  assert.deepEqual(fuse(a, []), a.slice(0, 12));
  assert.deepEqual(fuse([], b), b);
  const exact = { id: "exact", title: "原书中的完整标题" };
  const similar = { id: "related", title: "相似标题" };
  const titles = [exact, similar];
  assert.equal(fuse(titles, [similar], "完整标题")[0], similar);
  assert.deepEqual(fuse(titles, [similar], "  原书中的完整标题  "), titles);
});

test("stale rows, malformed assets and an unavailable model fail closed to BM25", async () => {
  const reversed = Buffer.from(JSON.stringify({ entries: [...entries].reverse() }));
  const corrupt = files["entry-vectors.bin"].slice();
  corrupt[corrupt.length - 1] ^= 1;
  for (const changes of [
    { "entries.json": reversed }, { "entry-vectors.bin": null },
    { "entry-vectors.bin": corrupt }, { "zh-model.bin": "<html>Not found</html>" },
    { "zh-model.bin": null, "bm25.bin": null },
  ]) {
    const store = await loadStore(environment(changes), url);
    const result = retrieve(store, "房租");
    assert.equal(result.mode, "bm25");
    assert.deepEqual(ids(result.hits), ["1-1"]);
    assert.equal(store.fallback, "index-unavailable");
  }
  const sparseMissing = await loadStore(environment({ "bm25.bin": null }), url);
  assert.equal(retrieve(sparseMissing, "房租").mode, "hybrid");
  assert.equal(retrieve(sparseMissing, "房租").lexical[0].id, "1-1");
});

test("an unresponsive vector asset times out without blocking search", async () => {
  let aborted = false;
  const env = environment({ "entry-vectors.bin": signal => new Promise((_, reject) => {
    signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); });
  }) });
  const store = await loadStore(env, url);
  assert.ok(aborted);
  assert.equal(retrieve(store, "房租").mode, "bm25");
  assert.equal((await loadStore(env, url)), store);
});

test("reject missing IDs, duplicate IDs, empty books and wrong embedding weights at build time", async () => {
  for (const input of [[], [{ title: "无编号" }], [entries[0], entries[0]]]) {
    await assert.rejects(buildAssets(Buffer.from(JSON.stringify({ entries: input })), model));
  }
  await assert.rejects(buildAssets(book, model.subarray(1)), /model/);
});

function post(env, data) {
  return onRequestPost({ env, request: new Request(url, {
    method: "POST", body: typeof data === "string" ? data : JSON.stringify(data),
  }) });
}
const body = { code: "test-only", question: "租房" };
test("authorization and input validation happen before asset or upstream requests", async () => {
  const env = environment();
  for (const [request, status] of [
    ["{", 400], [null, 401], [{ ...body, code: "wrong" }, 401],
    [{ ...body, question: "  " }, 400], [{ ...body, history: {} }, 400],
    [{ ...body, question: "a".repeat(501) }, 400],
  ]) assert.equal((await post(env, request)).status, status);
  assert.equal((await post({ ...env, DEEPSEEK_API_KEY: "" }, body)).status, 500);
  assert.deepEqual(env.reads, []);
  assert.equal((await post(environment({ "entries.json": null }), body)).status, 503);
});

test("POST preserves SSE and source order, uses only the last user question for follow-ups", async t => {
  const sent = [];
  const sse = "data: [DONE]\n\n";
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    assert.equal(init.headers.Authorization, "Bearer fake-key");
    sent.push(JSON.parse(init.body));
    return new Response(sse);
  });
  const env = environment();
  const response = await post(env, { ...body, question: "？", history: [
    { role: "user", content: "工资" }, { role: "user", content: "租房" },
    { role: "assistant", content: "运动" }, { role: "system", content: "ignored" },
  ] });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Retrieval-Mode"), "hybrid");
  assert.equal(response.headers.get("X-Book-Version"), "test 2026-12-20");
  assert.match(response.headers.get("Content-Type"), /text\/event-stream/);
  assert.equal(await response.text(), sse);
  const sources = JSON.parse(decodeURIComponent(response.headers.get("X-Sources")));
  assert.equal(sources[0].title, "房租");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].stream, true);
  assert.doesNotMatch(JSON.stringify(sent), /test-only|ignored/);
  const context = sent[0].messages.at(-1).content;
  const labels = [...context.matchAll(/^### (第 \d+ 节第 \d+ 条)：/gm)].map(m => m[1]);
  assert.deepEqual(labels, sources.map(s => s.label));

  const disabled = environment();
  disabled.RETRIEVAL_MODE = "bm25";
  const lexical = await post(disabled, body);
  assert.equal(lexical.headers.get("X-Retrieval-Mode"), "bm25");
  assert.equal(lexical.headers.get("X-Retrieval-Fallback"), "disabled");
  assert.deepEqual(disabled.reads.sort(), ["bm25.bin", "entries.json"]);
  assert.match(sent[1].messages.at(-1).content, /没有查到相关条目/);
});

test("the deployed book and both checked-in indexes agree with a clean offline rebuild", async () => {
  const file = path => readFile(new URL("../public/" + path, import.meta.url));
  const assets = await buildAssets(await file("entries.json"), model);
  for (const [name, bytes] of Object.entries(assets)) {
    assert.ok((await file(name)).equals(bytes), "Rebuild " + name);
  }
  const ASSETS = { fetch: async url => new Response(await file(url.pathname.slice(1))) };
  const live = await loadStore({ ASSETS }, url);
  assert.equal(live.index.postings, undefined);
  assert.ok(live.vectors);
  const reference = buildIndex(live.entries);
  for (const input of ["信用卡扣款", "房租", "预约会议时间", "SIM PIN", "语音 123", ""]) {
    const result = retrieve(live, input);
    assert.deepEqual(result.lexical, search(reference, live.entries, input, 2 * TOP_K));
    assert.ok(result.hits.length <= TOP_K);
    assert.equal(new Set(ids(result.hits)).size, result.hits.length);
  }
});
