import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { referenceFor } from "../public/reference.mjs";
import { checkResults } from "../public/lookup.mjs";
import { searchBook } from "../lib/source-search.mjs";
import { retrieve } from "../lib/retrieval.mjs";
import { localStore } from "../scripts/local-store.mjs";
import { onRequestPost } from "../functions/api/search.js";

const code = "demo";
const request = (env, question, inputCode = code) => onRequestPost({
  env, request: new Request("https://example.invalid/api/search", {
    method: "POST", body: JSON.stringify({ question, code: inputCode }),
  }),
});

test("only a complete reference can select a passage, never ordinary prose, dates or amounts", () => {
  for (const q of ["4-4", " ４ － ４ ", "第 4 节 第 4 条", "第０４節第００４條", "第4节第4条"]) {
    assert.deepEqual(referenceFor(q), { section: "4", number: "4" });
  }
  assert.deepEqual(referenceFor("第４条"), { section: null, number: "4" });
  for (const text of ["第4节", "第4节第4条吗", "第4节第4条和第5节第8条", "查 4-4", "4-4元", "4.4",
    "4-6 万元", "4-4-4", "04-04", "2026-04", "２０２６－０４", "4/4", "2000-3000", "4–6", "0-4",
    "4 月 4 日", "4-4 日", "4-4到4-6", "④-④", "2026年第4节第4条", "4:4", "第4期4元"]) {
    assert.equal(referenceFor(text), null, text);
  }
});

test("all current entries open alone, with the requested number, original text and edition", async () => {
  // A missing embedding, posting list or index must not influence this path.
  const { entries, commit, builtAt } = JSON.parse(await readFile(new URL("../public/entries.json", import.meta.url)));
  const book = { entries, meta: { commit, builtAt } };
  for (const e of entries) {
    const label = "第 " + e.sec + " 节第 " + e.num + " 条";
    const queries = [label];
    if (e.sec <= 99 && e.num <= 99) queries.push(e.id);
    for (const question of queries) {
      const data = searchBook(book, question);
      assert.equal(data.mode, "reference");
      assert.equal(data.version, commit + " " + builtAt);
      const { results, keywords } = checkResults(data, question);
      assert.equal(keywords.length, 0);
      assert.equal(results.length, 1);
      const [hit] = results;
      assert.equal(hit.id, e.id);
      assert.equal(hit.label, label);
      assert.equal(hit.title, e.title);
      assert.equal(hit.human, e.human);
      assert.equal(decodeURI(hit.url), "https://github.com/eternity4719/HowToLiveBetter/blob/" + commit + "/" + e.file);
    }
  }
});

test("authorization precedes reading, and a normal query reuses the edition opened by number", async t => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected external request"); });
  const paths = [];
  const env = { ACCESS_CODE: code, ASSETS: { async fetch(url) {
    assert.equal(url.origin, "https://example.invalid");
    paths.push(url.pathname);
    return new Response(await readFile(new URL("../public" + url.pathname, import.meta.url)));
  } } };
  assert.equal((await request(env, "4-4", "bad")).status, 401);
  assert.deepEqual(paths, []);
  for (const q of ["4-4", "第 4 条", "第 999999 节第 1 条"]) {
    const response = await request(env, q);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.get("X-Retrieval-Mode"), "reference");
    const data = await response.json();
    assert.equal(response.headers.get("X-Book-Version"), data.version);
    if (q !== "4-4") assert.equal(checkResults(data, q).results.length, 0);
  }
  assert.deepEqual(paths, ["/entries.json"]);
  const regular = await request(env, "下次怎么估算工期");
  assert.equal(regular.headers.get("X-Retrieval-Mode"), "hybrid");
  assert.deepEqual(paths.sort(), ["/bm25.bin", "/entries.json", "/entry-vectors.bin", "/zh-model.bin"]);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

test("an absent or damaged edition cannot silently serve an ambiguous or incomplete entry", async () => {
  const e = { id: "4-4", sec: 4, num: 4, title: "标题", human: "原文", file: "book/04-test.md" };
  const book = { commit: "123abcd", builtAt: "2026-12-20", entries: [e] };
  for (const change of [{ commit: undefined }, { builtAt: null }, { commit: "latest" }, { entries: [e, e] },
    ...[{ title: " " }, { human: null }, { human: "" }, { sec: 3 }, { num: 5 }].map(fields => ({
      entries: [{ ...e, ...fields }],
    }))]) {
    const env = { ACCESS_CODE: code, ASSETS: { fetch: async () => Response.json({ ...book, ...change }) } };
    const result = await request(env, "4-4");
    assert.equal(result.status, 503);
    assert.deepEqual(await result.json(), { error: "暂时无法查书，请稍后再试。" });
  }
});

test("dates, currency ranges and multiple citations preserve both existing retrieval orders", async () => {
  for (const mode of ["hybrid", "bm25"]) {
    const store = await localStore(mode);
    for (const q of ["2026-04-04", "账单 4-6 万元", "04-04", "第4节第4条是什么意思", "4-4 和 4-7"]) {
      const { hits, lexical } = retrieve(store, q);
      const data = searchBook(store, q);
      assert(!Object.hasOwn(data, "reference"));
      const { results, keywords } = checkResults(data, q);
      assert.deepEqual(results.slice(0, hits.length).map(e => e.id), hits.map(e => e.id));
      assert.deepEqual(keywords.map(e => e.id), lexical.slice(0, 3).map(e => e.id));
    }
  }
});
