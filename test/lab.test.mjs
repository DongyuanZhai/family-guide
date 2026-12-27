import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { bundle, dataFrom, validate } from "../scripts/build-lab.mjs";

const file = name => readFile(new URL("../public/lab/" + name, import.meta.url), "utf8");
const data = dataFrom(await file("cases.js"), "experiment");
const english = dataFrom(await file("english.js"), "english");
const byId = new Map(data.rows.map(row => [row.id, row]));
const ranks = id => {
  const row = byId.get(id);
  return Object.values(row.results).map(list => list.indexOf(row.targets[0]) + 1);
};

test("each example has its display text, paired variant, ordered list and all target passages", () => {
  validate(data, english);
  for (const row of data.rows) {
    if (row.style === "dialogue") continue;
    const other = { casual: "short", short: "casual", direct: "paraphrase", paraphrase: "direct" }[row.style];
    const pair = byId.get(other + "-" + row.targets[0]);
    assert.deepEqual(pair.targets, row.targets);
    assert.notEqual(pair.question, row.question);
  }
  assert.equal(data.rows.filter(r => r.targets.length === 0).length, 10);
  assert.equal(data.rows.filter(r => r.targets.length === 2).length, 6);
});

test("the featured explanations use the recorded ranks, including losses and missing candidates", () => {
  assert.deepEqual(byId.get("paraphrase-10-9").pool, [41]);
  assert.deepEqual(ranks("paraphrase-10-9"), [0, 0, 1, 1]);
  assert.deepEqual(ranks("paraphrase-4-4"), [0, 7, 0, 10]);
  assert.deepEqual(byId.get("paraphrase-11-15").pool, [0]);
  assert.deepEqual(ranks("paraphrase-11-15"), [0, 0, 0, 0]);
  assert.deepEqual(ranks("followUp-1"), [1, 1, 1, 1, 0]);
  assert.deepEqual(ranks("switch-10"), [2, 4, 2, 2, 1]);
  const short = data.rows.filter(row => row.results.bm25.length < 12);
  assert.deepEqual(short.map(row => [row.id, row.results.bm25.length]), [
    ["short-1-50", 2], ["short-8-10", 7], ["short-6-16", 8],
  ]);
});

test("the target text, cautions and cited chapters match the pinned book while it is current", async () => {
  const { commit, entries } = JSON.parse(await file("../entries.json"));
  if (commit !== data.revision.slice(0, 7)) return;
  for (const { id, title, sec, file, human, note, dispute, todo } of entries) {
    if (!Object.hasOwn(data.titles, id)) continue;
    assert.equal(data.titles[id], title);
    assert.equal(data.chapters[sec], file);
    if (Object.hasOwn(data.excerpts, id)) {
      assert.deepEqual(data.excerpts[id], { human, note, dispute: dispute === true, todo: todo === true });
    }
  }
});

test("a corrupt ranking or missing translation fails validation", () => {
  const wrong = structuredClone(data);
  wrong.rows[0].results.guarded.reverse();
  assert.throws(() => validate(wrong, english), /guarded/);
  assert.throws(() => validate(data, { ...english, questions: {} }), /Missing question/);
});

test("the downloadable file packages all assets and allows only its own scripts and styles", async () => {
  const content = await bundle();
  assert.doesNotMatch(content, /<script[^>]*\bsrc=|<link[^>]*stylesheet|\/api\/(?:ask|search)|unsafe-inline/);
  assert.match(content, /connect-src 'none'/);
  const tags = [...content.matchAll(/<(style|script)>([\s\S]*?)<\/\1>/g)];
  assert.equal(tags.length, 4);
  for (const [, , code] of tags) {
    const hash = createHash("sha256").update(code).digest("base64");
    assert(content.includes("'sha256-" + hash + "'"));
  }
  assert.doesNotMatch(await file("lab.js"), /fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|sendBeacon|\.innerHTML\b/);
});
