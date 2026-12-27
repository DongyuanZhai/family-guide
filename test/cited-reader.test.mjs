import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createCitedReader } from "../public/cited-reader.mjs";
import { matchSources, readSources } from "../public/sources.mjs";
import { onRequestPost as ask } from "../functions/api/ask.js";
import { onRequestPost } from "../functions/api/search.js";

const version = "abc1234 2026-12-20";
const file = "book/04-时间.md";
const record = number => ({
  id: "4-" + number, label: "第 4 节第 " + number + " 条", title: "标题" + number,
  url: "https://github.com/eternity4719/HowToLiveBetter/blob/abc1234/" + file,
  human: "正文" + number, grade: "B", note: "原书备注", dispute: false, todo: true,
});
const source = n => readSources(encodeURIComponent(JSON.stringify([record(n)])), version)[0];
const data = n => ({
  version, results: [record(n)], keywordIds: [], reference: { section: "4", number: String(n) },
});
const ok = (body = data(4), header = body.version) => Response.json(body, { headers: { "X-Book-Version": header } });
const deny = () => new Response(null, { status: 401 });
function setup(t, handle) {
  const session = { code: "demo", loginVersion: 1 };
  const unauthorized = t.mock.fn();
  const mock = t.mock.method(globalThis, "fetch", handle);
  const read = createCitedReader(() => session, unauthorized);
  return { session, read, calls: () => mock.mock.callCount(), rejected: () => unauthorized.mock.callCount() };
}

test("a hybrid answer and its numbered lookup use the same passage from the bundled book", async t => {
  const asset = path => readFile(new URL("../public" + path, import.meta.url));
  const { entries, commit, builtAt } = JSON.parse(await asset("/entries.json"));
  const entry = entries.find(e => /\p{Script=Han}{2}/u.test(e.title) && e.title.length <= 500);
  const label = "第 " + entry.sec + " 节第 " + entry.num + " 条";
  const env = {
    ACCESS_CODE: "demo", DEEPSEEK_API_KEY: "unused", UPSTREAM_URL: "https://provider.invalid/v1/chat/completions",
    ASSETS: { fetch: async url => {
      assert.ok(["/entries.json", "/bm25.bin", "/zh-model.bin", "/entry-vectors.bin"].includes(url.pathname));
      return new Response(await asset(url.pathname));
    } },
  };
  const answer = "见" + label + "。";
  const frame = JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: "stop" }] });
  const stream = "data: " + frame + "\n\ndata: [DONE]\n\n";
  const { read, calls } = setup(t, async (url, init) => {
    if (url === env.UPSTREAM_URL) {
      const prompt = JSON.parse(init.body).messages.at(-1).content;
      assert.ok(prompt.startsWith("## 查到的条目\n\n### " + label + "：" + entry.title + "\n"));
      assert.ok(prompt.split("\n\n### ")[1].includes("\n说人话：" + entry.human + "\n"));
      return new Response(stream);
    }
    assert.equal(url, "/api/search");
    assert.deepEqual(JSON.parse(init.body), { question: label, code: "demo" });
    return onRequestPost({ env, request: new Request("https://guide.invalid" + url, init) });
  });
  const request = new Request("https://guide.invalid/api/ask", {
    method: "POST", body: JSON.stringify({ question: entry.title, code: "demo" }),
  });
  const res = await ask({ request, env });
  assert.equal(res.headers.get("X-Retrieval-Mode"), "hybrid");
  assert.equal(await res.text(), stream);
  assert.equal(calls(), 1);
  const edition = res.headers.get("X-Book-Version");
  assert.equal(edition, commit + " " + builtAt);
  const sources = readSources(res.headers.get("X-Sources"), edition);
  const { cited } = matchSources(answer, sources);
  assert.deepEqual(cited, [sources[0]]);
  const url = new URL("https://github.com/eternity4719/HowToLiveBetter/blob/" + commit + "/" + entry.file).href;
  assert.deepEqual(sources[0], { id: entry.id, label, title: entry.title, url });
  const passage = await read(cited[0], edition);
  assert.equal(calls(), 2);
  assert.equal(passage.human, entry.human);
  assert.deepEqual(await read(cited[0], edition), passage);
  assert.equal(calls(), 2); // One in-memory provider response and one reader POST.
});

test("one protected reference lookup for a card and an inline citation, with no chat data", async t => {
  const paths = [];
  const { read, calls } = setup(t, async (url, init) => {
    assert.equal(url, "/api/search");
    assert.equal(init.method, "POST");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.deepEqual(JSON.parse(init.body), { question: source(4).label, code: "demo" });
    const request = new Request("https://guide.invalid" + url, init);
    const env = { ACCESS_CODE: "demo", ASSETS: { fetch: async path => {
      paths.push(path.pathname);
      return Response.json({ commit: "abc1234", builtAt: "2026-12-20",
        entries: [{ ...record(4), sec: 4, num: 4, file }] });
    } } };
    return onRequestPost({ request, env });
  });
  const card = { ...source(4), history: ["private"], answer: "private" };
  const [a, b] = await Promise.all([read(card, version), read(source(4), version)]);
  assert.equal(a.human, record(4).human);
  assert.equal(a.url, source(4).url);
  assert.deepEqual(a, b);
  assert.deepEqual(paths, ["/entries.json"]); // The Worker ASSETS binding only.
  assert.equal(calls(), 1);
});

test("malformed labels and absent or unsafe chapter metadata never become requests", async t => {
  const { read, calls } = setup(t, async () => ok());
  const s = source(4);
  for (const change of [{ id: "4-5" }, { id: 4 }, { label: s.label + " 其他问题" }, { title: " " },
    { url: null }, { url: "" }, { url: "https://example.invalid" }, { url: s.url + "?test" },
    { url: s.url.replace("abc1234", "def4567") }, { url: s.url.replace("04-", "03-") }]) {
    await assert.rejects(read({ ...s, ...change }, version));
  }
  for (const bad of [null, "", "abc1234", "abc1234 invalid"]) await assert.rejects(read(s, bad));
  assert.equal(calls(), 0);
});

test("no fallback to ordinary hits, missing text, another edition or an ambiguous or forged source", async t => {
  const s = source(4);
  const other = s.url.replace("04-", "05-");
  const queue = [
    ok(data(4), "abc1234 2026-12-21"), ok({ ...data(4), version: "abc1234 2026-12-21" }),
    ok({ ...data(4), reference: undefined }), ok({ ...data(4), results: [] }),
    ok({ ...data(4), results: [record(4), record(4)] }), ok(data(5)),
    ...[{ url: other }, { url: null }, { url: [s.url] }, { human: "  " }, { id: "4-5" },
      { title: "改了标题" }].map(patch => ok({ ...data(4), results: [{ ...record(4), ...patch }] })),
  ];
  const { read, calls } = setup(t, async () => queue.shift());
  const count = queue.length;
  for (let i = 0; i < count; i++) await assert.rejects(read(s, version));
  assert.equal(calls(), count);
  queue.push(ok());
  assert.equal((await read(s, version)).human, record(4).human);
});

test("public excerpts are bounded, immutable and still checked against each caller's metadata", async t => {
  const { read, calls } = setup(t, async (_, init) => {
    const n = Number(JSON.parse(init.body).question.match(/第 (\d+) 条/)[1]);
    return ok(data(n));
  });
  const s = source(4);
  const valid = read(s, version);
  const forged = read({ ...s, title: "其他条目" }, version);
  await assert.rejects(forged);
  const entry = await valid;
  assert.throws(() => { entry.title = "伪造标题"; });
  assert.equal((await read(s, version)).title, s.title);
  await assert.rejects(read({ ...s, url: s.url.replace("04-", "05-") }, version));
  await assert.rejects(read({ ...s, title: "其他条目" }, version));
  assert.equal(calls(), 1);
  await assert.rejects(read(s, "abc1234 2026-12-21"));
  assert.equal(calls(), 2);
  for (let n = 5; n <= 16; n++) await read(source(n), version);
  await read(s, version);
  assert.equal(calls(), 15);
});

test("a current 401 requests sign-in once and a failed read is retried only on demand", async t => {
  const { read, session, calls, rejected } = setup(t, async (_, init) =>
    JSON.parse(init.body).code === "demo" ? deny() : ok());
  const a = read(source(4), version), b = read(source(4), version);
  await Promise.all([assert.rejects(a), assert.rejects(b)]);
  assert.equal(calls(), 1);
  assert.equal(rejected(), 1);
  session.code = "";
  await assert.rejects(read(source(4), version));
  assert.equal(calls(), 1);
  session.code = "other";
  session.loginVersion++;
  assert.equal((await read(source(4), version)).human, record(4).human);
  assert.equal(calls(), 2);
});

test("late 401 and successful reads cannot invalidate a new session or replace its cache", async t => {
  const old = [];
  const { read, session, calls, rejected } = setup(t, async (_, init) => {
    if (JSON.parse(init.body).code === "demo") return new Promise(resolve => old.push(resolve));
    return ok();
  });
  const previous = [read(source(4), version), read(source(5), version)];
  session.code = "replacement";
  session.loginVersion++;
  const fresh = await read(source(4), version);
  old[0](deny());
  old[1](ok(data(5)));
  await Promise.all(previous.map(p => assert.rejects(p)));
  assert.equal(rejected(), 0);
  assert.deepEqual(await read(source(4), version), fresh);
  assert.equal(calls(), 3);
});

test("a repeated code does not make an earlier 401 current", async t => {
  let finish;
  const { read, session, rejected } = setup(t, () => new Promise(resolve => { finish = resolve; }));
  const old = read(source(4), version);
  session.loginVersion++;
  finish(deny());
  await assert.rejects(old);
  assert.equal(rejected(), 0);
});

test("a stalled request aborts at 15 seconds, a late 401 is ignored, and retry is manual", async t => {
  let expire, signal, finish;
  const { read, calls, rejected } = setup(t, (_, init) => {
    if (signal) return Promise.resolve(ok());
    signal = init.signal;
    return new Promise(resolve => { finish = resolve; });
  });
  t.mock.method(globalThis, "setTimeout", (fn, ms) => { assert.equal(ms, 15_000); expire = fn; });
  const result = read(source(4), version);
  assert.equal(signal.aborted, false);
  expire();
  await assert.rejects(result);
  assert.equal(signal.aborted, true);
  assert.equal(calls(), 1);
  finish(deny());
  assert.equal((await read(source(4), version)).human, record(4).human);
  assert.equal(rejected(), 0);
  assert.equal(calls(), 2);
});
