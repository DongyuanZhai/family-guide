import test from "node:test";
import assert from "node:assert/strict";
import { bookReader, citationIds, matchSources, readSources } from "../public/sources.mjs";
import { onRequestPost } from "../functions/api/ask.js";

const version = "abc1234 2026-12-20";
const entries = ["估工期", "议程", "少开会"].map((title, i) => ({
  id: "4-" + (i + 4), sec: 4, num: i + 4, title, human: title + "的原文", file: "book/04-时间.md",
}));
const book = { commit: "abc1234", builtAt: "2026-12-20", entries };
const sources = entries.map(e => ({
  label: "第 4 节第 " + e.num + " 条", title: e.title,
  url: "https://github.com/eternity4719/HowToLiveBetter/blob/abc1234/" + e.file,
}));
const encode = list => encodeURIComponent(JSON.stringify(list));
const decoded = readSources(encode(sources), version);

test("numeric references handle spacing, repeated mentions, leading zeros and full-width digits", () => {
  const text = "第4节第05条、**第 ４ 节第 ４ 条**、第4节第5条、第 4 节第 8 条";
  assert.deepEqual(citationIds(text), ["4-5", "4-4", "4-8"]);
  const { cited, absent, other } = matchSources(text, decoded);
  assert.deepEqual(cited.map(e => e.id), ["4-5", "4-4"]);
  assert.deepEqual(absent, ["4-8"]);
  assert.deepEqual(other.map(e => e.id), ["4-6"]);
  assert.deepEqual(decoded.map(e => e.id), ["4-4", "4-5", "4-6"]);
  assert.deepEqual(citationIds("第 4 节另见第 5 条，4-4 天，例会 12 次"), []);
});

test("inline and panel references agree on traditional labels, link text and paragraph breaks", () => {
  assert.deepEqual(citationIds("第 ０４ 節第 **４** 條、第4节第4条、第４節第 ６ 条"), ["4-4", "4-6"]);
  assert.deepEqual(citationIds("https://example.invalid/第4节第4条 另见第4节第5条"), ["4-5"]);
  assert.deepEqual(citationIds("https://example.invalid/第4节第4条，见第4节第5条"), ["4-5"]);
  assert.deepEqual(citationIds("https://example.invalid（第 4 节第 5 条）"), ["4-5"]);
  assert.deepEqual(citationIds("查阅 **https://example.invalid**，见第 4 节第 4 条。"), ["4-4"]);
  assert.deepEqual(citationIds("第4节**https://example.invalid**第4条"), []);
  assert.deepEqual(citationIds("https://example.invalid/a<第4节第4条"), []);
  assert.deepEqual(citationIds("第４节\n第４条。第④节第4条。第 4 節第 ⁴ 條。"), []);
  for (const label of ["第 0 节第 1 条", "第 4 节第 0 条", "第 1111111 节第 4 条"]) {
    assert.equal(readSources(encode([{ ...sources[0], label }]), version), null);
  }
});

test("bold parts of a visible citation match once, in reading order", () => {
  const text = "第 **4** 节第 **05** 条、**第 ４ 节** **第 ４ 条**、第4节第5条、**第4节**第8条";
  assert.deepEqual(matchSources(text, decoded), {
    cited: [decoded[1], decoded[0]], absent: ["4-8"], other: [decoded[2]],
  });
  for (const literal of ["**4", "*4*", "**4\n**", "＊＊4＊＊", "**4次**"]) {
    assert.deepEqual(citationIds("第 " + literal + " 节第 5 条"), []);
  }
  assert.equal(readSources(encode([{ ...sources[0], label: "第 **4** 节第 4 条" }]), version), null);
});

test("a retrieved passage is never counted as cited without a reference in the answer", () => {
  assert.deepEqual(matchSources("书里没有写这个。", decoded), { cited: [], absent: [], other: decoded });
  assert.deepEqual(matchSources("看第4节第4条。", []), { cited: [], absent: ["4-4"], other: [] });
});

test("an invalid source list and an empty search have distinct states", () => {
  assert.deepEqual(readSources(encode([])), []);
  for (const header of [null, "%ZZ", "{}", encode([null]), encode([{ ...sources[0], label: "未知" }]),
    encode([sources[0], sources[0]]), encode(new Array(13).fill(sources[0]))]) {
    assert.equal(readSources(header), null);
  }
  assert.ok(decoded[0].url.startsWith("https://github.com/eternity4719/HowToLiveBetter/blob/abc1234/book/"));
});

test("a missing or different book revision cannot silently open the latest chapter", () => {
  const url = sources[0].url;
  for (const [link, edition] of [
    ["https://example.invalid/unrelated", version], [null, version],
    [url, undefined], [url, "abc1235 2026-12-27"], [url.replace("abc1234", "main"), version],
    [url.replace("04-", "03-"), version], [url.replace("04-", ""), version],
  ]) {
    const [source] = readSources(encode([{ ...sources[0], url: link }]), edition);
    assert.equal(source.url, null);
    assert.equal(source.id, "4-4");
  }
});

test("passage reads share a single public book request and verify the displayed edition", async () => {
  const requestPaths = [];
  const read = bookReader(async path => {
    requestPaths.push(path);
    return Response.json(book);
  });
  assert.deepEqual(requestPaths, []);
  const [a, b] = await Promise.all([read(decoded[0], version), read(decoded[1], version)]);
  assert.deepEqual(a, entries[0]);
  assert.deepEqual(b, entries[1]);
  assert.deepEqual(requestPaths, ["/entries.json"]);
  await assert.rejects(read(decoded[0], "abc1235 2026-12-27"), /does not match/);
  await assert.rejects(read({ ...decoded[1], title: "换了标题" }, version), /does not match/);
  await assert.rejects(read({ ...decoded[1], id: "9-9" }, version), /does not match/);
});

test("a failed download does not stick, and a retry can open the original passage", async () => {
  let count = 0;
  const read = bookReader(async () => ++count === 1 ? new Response(null, { status: 503 }) : Response.json(book));
  await assert.rejects(read(decoded[0], version), /unavailable/);
  assert.deepEqual(await read(decoded[0], version), entries[0]);
  assert.equal(count, 2);
});

test("a duplicate ID or empty passage cannot be displayed as the requested text", async () => {
  for (const bad of [[entries[0], entries[0]], [{ ...entries[0], human: " " }]]) {
    const read = bookReader(async () => Response.json({ ...book, entries: bad }));
    await assert.rejects(read(decoded[0], version), /Ambiguous|does not match/);
  }
});

test("a streamed answer links to the same revision and entry used by the handler", async t => {
  const request = new Request("https://guide.invalid/api/ask", {
    method: "POST", body: JSON.stringify({ code: "demo", question: "估工期" }),
  });
  const ASSETS = { fetch: async url => url.pathname === "/entries.json" ? Response.json(book)
    : new Response(null, { status: 404 }) };
  const env = { ASSETS, RETRIEVAL_MODE: "bm25", ACCESS_CODE: "demo", DEEPSEEK_API_KEY: "unused" };
  const answer = "见第4节第4条。";
  const completion = "data: " + JSON.stringify({ choices: [{ delta: { content: answer } }] }) + "\n\ndata: [DONE]\n\n";
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    assert.match(JSON.parse(init.body).messages.at(-1).content, /第 4 节第 4 条：估工期/);
    return new Response(completion);
  });
  const response = await onRequestPost({ request, env });
  assert.equal(await response.text(), completion);
  const list = readSources(response.headers.get("X-Sources"), response.headers.get("X-Book-Version"));
  const { cited } = matchSources(answer, list);
  assert.deepEqual(cited, [decoded[0]]);
  const read = bookReader(path => ASSETS.fetch(new URL(path, request.url)));
  assert.deepEqual(await read(cited[0], response.headers.get("X-Book-Version")), entries[0]);
});
