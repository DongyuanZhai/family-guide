import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// The gallery is a frozen experiment. A weekly refresh can replace the app's
// live book without changing these IDs or making the tests contact GitHub.
const load = name => readFile(new URL("../public/lab/" + name, import.meta.url), "utf8");
const source = await load("cases.js");
const { rows, titles, chapters, revision } = JSON.parse(source.slice(source.indexOf(" = ") + 3).trim().slice(0, -1));

test("the gallery has all 156 questions, ordered source lists and valid chapter references", () => {
  assert.equal(revision, "9c131a544024b9b9592e4ab87d51cc0b8b5a054a");
  assert.equal(rows.length, 156);
  assert.equal(new Set(rows.map(row => row.id)).size, 156);
  for (const row of rows) {
    assert.equal(row.targets.length, row.group === "outside" ? 0 : row.group === "multi" ? 2 : 1);
    assert.equal(Object.keys(row.results).length, 4);
    for (const list of Object.values(row.results)) {
      assert.ok(list.length <= 12);
      assert.equal(new Set(list).size, list.length);
      for (const id of list.concat(row.targets)) {
        assert.ok(titles[id]);
        assert.match(chapters[id.split("-")[0]], /^book\/[^/]+\.md$/);
      }
    }
    if (row.style === "direct") assert.ok(rows.some(r => r.id === "paraphrase-" + row.targets[0]));
  }
});

test("the 30-question chart stays aligned with the reported experiment at all cutoffs", () => {
  const selected = rows.filter(row => row.group === "unseen" && row.style === "paraphrase");
  assert.equal(selected.length, 30);
  const counts = [1, 3, 12].map(k => ["bm25", "hybrid", "wider", "bge"].map(name =>
    selected.filter(row => row.results[name].slice(0, k).includes(row.targets[0])).length));
  assert.deepEqual(counts, [[13, 14, 13, 20], [19, 18, 19, 26], [20, 22, 23, 28]]);
  const housework = selected.find(row => row.id === "paraphrase-10-9");
  assert.equal(housework.pool, 41);
  assert.equal(housework.results.bge[0], "10-9");
  const deadline = rows.find(row => row.id === "paraphrase-4-4");
  assert.equal(deadline.results.hybrid[6], "4-4");
  assert.equal(deadline.results.bge.includes("4-4"), false);
});

test("the replay is independent of the chat endpoint and browser storage", async () => {
  const html = await load("index.html");
  const js = await load("lab.js");
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]), ["./cases.js", "./lab.js"]);
  assert.doesNotMatch(js + html, /\/api\/ask|localStorage|sessionStorage|XMLHttpRequest|\bfetch\s*\(/);
  assert.doesNotMatch(source, /<\/script>/i);
});
