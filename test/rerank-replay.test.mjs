import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { revision, snapshot } from "../eval/rerank/cases.mjs";
import { checkedScores, recording, replay } from "../eval/rerank/replay.mjs";
import { compare, rank } from "../eval/rerank/report.mjs";

test("a stale or incomplete recording cannot stand in for a fresh ranking", () => {
  const sample = { digest: "x", candidates: [{ id: "1-1" }, { id: "1-2" }] };
  assert.throws(() => checkedScores(sample, { digest: "y", scores: [0, 1] }, "case"), /stale/);
  assert.throws(() => checkedScores(sample, { digest: "x", scores: [0] }, "case"), /Invalid/);
  assert.throws(() => checkedScores(sample, { digest: "x", scores: [0, "1"] }, "case"), /Invalid/);
  assert.equal(checkedScores(sample, { digest: "x", scores: [0, 1] }, "case").ranked[0].id, "1-2");
});

test("paired counts exclude controls and require all labeled sources", () => {
  const rows = [
    { id: "a", targets: ["x", "y"], results: { hybrid: ["x"], guarded: ["x", "y"] } },
    { id: "b", targets: ["a"], results: { hybrid: ["a"], guarded: ["b"] } },
    { id: "c", targets: [], results: { hybrid: ["a"], guarded: ["c"] } },
  ];
  assert.equal(rank(rows[2], "guarded"), null);
  assert.equal(rank(rows[0], "guarded"), 2);
  const totals = compare(rows, "guarded");
  assert.equal(totals.total, 2);
  assert.equal(totals[1].hits, 0);
  assert.deepEqual(totals[12], { hits: 1, gained: ["a"], lost: ["b"] });
});

test("the pinned case study follows the real chat path and preserves the first nine hybrid results", async t => {
  const { commit } = JSON.parse(await readFile(new URL("../public/entries.json", import.meta.url)));
  if (commit !== revision.slice(0, 7)) {
    t.skip("The weekly book changed. Use the pinned edition per docs/reranking.md.");
    return;
  }
  const data = await snapshot();
  const rows = await replay(data);
  assert.equal(rows.reduce((sum, r) => sum + r.count, 0), 18105);
  assert.equal(recording(data.store, rows).count, 785);
  const result = compare(rows.filter(r => r.group !== "reader"), "guarded");
  assert.equal(result.total, 146);
  assert.equal(result[12].hits, 135);
  assert.deepEqual(result[12].lost, []);
  const deadline = rows.find(row => row.id === "paraphrase-4-4");
  assert.deepEqual([rank(deadline, "hybrid"), rank(deadline, "bge"), rank(deadline, "guarded")], [7, Infinity, 10]);
  const chores = rows.find(row => row.id === "paraphrase-10-9");
  assert.deepEqual([rank(chores, "hybrid"), rank(chores, "guarded")], [Infinity, 1]);
  const reader = rows.filter(r => r.group === "reader");
  for (const [method, expected] of [
    ["hybrid", [82, 104, 119]], ["bge", [106, 119, 124]], ["guarded", [106, 119, 122]],
  ]) {
    const stats = compare(reader, method);
    assert.deepEqual([1, 3, 12].map(k => stats[k].hits), expected);
  }
  const candidate = compare(reader, "guarded");
  assert.deepEqual(candidate[12].lost, []);
  assert.deepEqual(candidate[3].lost, ["casual-29-13", "short-13-11", "short-17-5"]);
});
