// Compare the old ranked reader and the direct resolver on the same public entries.
// This is an identifier round trip, not a measure of semantic relevance.
import assert from "node:assert/strict";
import { localStore } from "../scripts/local-store.mjs";
import { retrieve } from "../lib/retrieval.mjs";
import { searchBook, readingResults } from "../lib/source-search.mjs";
import { checkResults } from "../public/lookup.mjs";

const store = await localStore();
const wide = s => s.replace(/[0-9-]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
const forms = {
  printed: e => "第 " + e.sec + " 节第 " + e.num + " 条",
  compact: e => "第" + e.sec + "节第" + e.num + "条",
  spaced: e => "第　" + e.sec + " 节 第 " + e.num + "　条",
  wideLabel: e => wide("第" + e.sec + "节第" + e.num + "条"),
  short: e => e.id,
  wideShort: e => wide(e.id),
  spacedShort: e => e.sec + " - " + e.num,
};
const rows = [];
for (const [format, query] of Object.entries(forms)) {
  let total = 0, previousFirst = 0, exact = 0;
  for (const e of store.entries) {
    if (format.toLowerCase().endsWith("short") && (e.sec > 99 || e.num > 99)) continue;
    const q = query(e);
    const before = readingResults(store.meta, retrieve(store, q));
    const after = searchBook(store, q);
    const { results } = checkResults(after, q);
    total++;
    if (before.results[0]?.id === e.id) previousFirst++;
    assert.equal(after.mode, "reference");
    assert.equal(results.length, 1);
    assert.equal(results[0].id, e.id);
    assert.equal(results[0].human, e.human);
    assert.equal(results[0].title, e.title);
    exact++;
  }
  rows.push({ format, total, previousFirst, exact });
}
console.log(JSON.stringify({ edition: store.meta.commit, rows }, null, 2));
