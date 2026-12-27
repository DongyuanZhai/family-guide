// Exercise the production reader, including its response checks. No API key or network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { onRequestPost } from "../functions/api/search.js";
import { checkResults } from "../public/lookup.mjs";

const origin = "https://example.invalid";
const code = "reader-test";
const files = new Map();
for (const name of ["entries.json", "bm25.bin", "entry-vectors.bin", "zh-model.bin"]) {
  files.set("/" + name, await readFile(new URL("../public/" + name, import.meta.url)));
}
const hash = createHash("sha256").update(files.get("/entries.json")).digest("hex");
if (hash !== "454ecc736f2b87e69987e1d9b4d00882da4bac7db7cce2617e8e1397b3036a5e") {
  throw new Error("These IDs belong to book 9c131a5. Use the original checkout with its matching indexes.");
}
const pairs = JSON.parse(await readFile(new URL("reader-cases.json", import.meta.url), "utf8"));
assert.equal(pairs.length, 64);
assert.equal(new Set(pairs.map(([id]) => id)).size, 64);

function reader(mode) {
  const env = { ACCESS_CODE: code, RETRIEVAL_MODE: mode, ASSETS: { async fetch(url) {
    assert.equal(url.origin, origin);
    assert(files.has(url.pathname));
    return new Response(files.get(url.pathname));
  } } };
  return async question => {
    const request = new Request(origin + "/api/search", {
      method: "POST", body: JSON.stringify({ question, code }),
    });
    const response = await onRequestPost({ request, env });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Retrieval-Mode"), mode);
    const data = await response.json();
    assert.equal(response.headers.get("X-Book-Version"), data.version);
    const { results, keywords } = checkResults(data);
    return { ids: results.map(e => e.id), keywords: keywords.map(e => e.id) };
  };
}
const bm25 = reader("bm25"), hybrid = reader("hybrid");
const rows = [];
for (const [target, casual, short] of pairs) {
  for (const [group, question] of Object.entries({ casual, short })) {
    const a = await bm25(question), b = await hybrid(question);
    assert.deepEqual(b.keywords, a.ids.slice(0, 3));
    rows.push({ target, group, question, bm25: a.ids.slice(0, 12), hybrid: b.ids.slice(0, 12) });
  }
}
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  for (const group of ["casual", "short"]) {
    const cases = rows.filter(r => r.group === group);
    const count = (method, k) => cases.filter(r => r[method].slice(0, k).includes(r.target)).length;
    for (const method of ["bm25", "hybrid"]) {
      console.log(group, method, "hits at 1 / 3 / 12:", [1, 3, 12].map(k => count(method, k)).join(" / "), "of", cases.length);
    }
    const change = (a, b) => cases.filter(r => !r[a].includes(r.target) && r[b].includes(r.target)).map(r => r.target);
    console.log("Hybrid gains", change("bm25", "hybrid"), "losses", change("hybrid", "bm25"));
  }
}
