// node docs/check-passages.mjs [--json]
// Exercise the page reader and the real search handler together, entirely in memory.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { onRequestPost } from "../functions/api/search.js";
import { sourceFor } from "../lib/source-search.mjs";
import { createCitedReader } from "../public/cited-reader.mjs";
import { readSources } from "../public/sources.mjs";

const args = process.argv.slice(2);
assert(!args.length || (args.length === 1 && args[0] === "--json"), "Expected only --json or no arguments");
const book = await readFile(new URL("../public/entries.json", import.meta.url));
const { entries, commit, builtAt } = JSON.parse(book);
const version = commit + " " + builtAt;
assert(entries.length > 0);
assert.equal(new Set(entries.map(e => e.id)).size, entries.length);
if (commit === "9c131a5") assert.equal(entries.length, 785);

const origin = "https://reader.invalid";
const code = "synthetic-reader-code";
const sizes = [];
let assetReads = 0, posts = 0, repeats = 0, expected;
const env = {
  ACCESS_CODE: code,
  ASSETS: { async fetch(url) {
    assert.equal(url.href, origin + "/entries.json");
    assetReads++;
    return new Response(book);
  } },
};

async function localPost(path, init) {
  assert.equal(path, "/api/search");
  assert.equal(init.method, "POST");
  assert.equal(init.credentials, "omit");
  assert.equal(init.redirect, "error");
  assert.deepEqual(JSON.parse(init.body), { question: expected.label, code });
  posts++;
  const response = await onRequestPost({ request: new Request(origin + path, init), env });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Retrieval-Mode"), "reference");
  assert.equal(response.headers.get("X-Book-Version"), version);
  const body = Buffer.from(await response.clone().arrayBuffer());
  const [section, number] = expected.id.split("-");
  assert.deepEqual(JSON.parse(body), {
    version, results: [expected], keywordIds: [], reference: { section, number },
  });
  sizes.push(body.byteLength);
  return response;
}

const read = createCitedReader(() => ({ code, loginVersion: 1 }), () => assert.fail("Unexpected sign-in"));
const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = localPost;
  for (const e of entries) {
    const label = "第 " + e.sec + " 节第 " + e.num + " 条";
    const url = "https://github.com/eternity4719/HowToLiveBetter/blob/" + commit + "/" + e.file;
    expected = { id: e.id, label, title: e.title, url, human: e.human, grade: e.grade ?? "",
      note: e.note ?? "", dispute: Boolean(e.dispute), todo: Boolean(e.todo) };
    // Follow the answer header path, including the browser's URL encoding.
    const header = encodeURIComponent(JSON.stringify([sourceFor(e, commit)]));
    const [source] = readSources(header, version);
    const href = new URL(url).href;
    assert.deepEqual(source, { id: e.id, label, title: e.title, url: href });
    const before = posts;
    const passage = await read(source, version);
    assert.deepEqual(passage, { ...expected, url: href });
    assert.equal(posts, before + 1, e.id);
    assert.deepEqual(await read({ ...source }, version), passage);
    assert.equal(posts, before + 1, "Repeat POST for " + e.id);
    repeats++;
  }
} finally {
  globalThis.fetch = originalFetch;
}
assert.equal(assetReads, 1);
assert.equal(sizes.length, entries.length);
sizes.sort((a, b) => a - b);
const rank = p => sizes[Math.ceil(sizes.length * p) - 1];
const passageBytes = { min: sizes[0], p50: rank(.5), p95: rank(.95), max: sizes.at(-1) };
const units = "Uncompressed UTF-8 response body bytes. Excludes request bodies, all headers and transport overhead.";
if (args.includes("--json")) {
  console.log(JSON.stringify({
    version, entriesSha256: createHash("sha256").update(book).digest("hex"),
    verified: sizes.length, posts, immediateCacheHits: repeats, sharedAssetReads: assetReads,
    units, quantiles: "Nearest rank, one response per distinct entry",
    wholeBookBytes: book.byteLength, passageBytes,
  }, null, 2));
} else {
  console.log(version + " | " + sizes.length + " entries verified, " + posts + " POSTs, " + repeats + " immediate cache hits.");
  console.log(units);
  console.log("entries.json: " + book.byteLength + " | One passage (nearest rank): " +
    Object.entries(passageBytes).map(([key, value]) => key + " " + value).join(", "));
}
