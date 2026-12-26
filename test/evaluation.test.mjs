import test from "node:test";
import assert from "node:assert/strict";
import { composeMessages } from "../lib/messages.mjs";
import { answerMetrics, checkAnswers, extract } from "../eval/answer-checks.mjs";
import { bgeCost, distribution, flashCost } from "../eval/cost.mjs";
import { promptFor, retrievalMetrics } from "../eval/scenarios.mjs";

const entries = new Map(["1-1", "1-2", "1-3"].map((id, index) => [id, {
  id, sec: 1, num: index + 1, title: "测试", human: "测试摘要",
}]));
const rows = [
  { id: "multi-1", group: "multi", previous: "", question: "两件事？", targets: ["1-1", "1-2"],
    results: { hybrid: ["1-3", "1-2", "1-1"] } },
  { id: "outside-1", group: "outside", previous: "以前", question: "天气？", targets: [],
    results: { hybrid: ["1-2"] } },
];
const valid = rows.map((row, i) => {
  const { key, digest } = promptFor(entries, row, "hybrid");
  return { key, digest, model: "example", answer: i ? "书里没有写这个。" : "第 １ 节第 2 条，第1节第1条，第1节第2条" };
});

test("generation prompt preserves ordered sources and includes only the expected history fields", () => {
  const messages = composeMessages([...entries.values()], "问题", [{ role: "user", content: "上一问", code: "hidden" }]);
  assert.deepEqual(messages[1], { role: "user", content: "上一问" });
  assert.match(messages.at(-1).content, /第 1 节第 1 条[\s\S]*第 1 节第 3 条[\s\S]*## 问题\n\n问题$/);
  assert.ok(composeMessages([], "问题", []).at(-1).content.includes("没有查到相关条目"));
});

test("a cited ID must be among the retrieved entries to count toward multi-source coverage", () => {
  const checks = checkAnswers(entries, rows, valid);
  assert.deepEqual(checks[0].audit.citations, ["1-2", "1-1"]);
  assert.equal(checks[0].covered, true);
  assert.equal(checks[1].covered, false);
  assert.equal(checks[1].audit.abstains, true);
  assert.equal(extract("没说过书里没有写这个。").abstains, false);
  assert.equal(extract("书里没有写这个词是什么意思。").abstains, false);
  const other = checkAnswers(entries, rows, [{ ...valid[0], answer: "第1节第1条，第2节第2条" }, valid[1]]);
  assert.deepEqual(other[0].absent, ["2-2"]);
  assert.equal(other[0].covered, false);
  const audit = checks.map(c => c.audit);
  assert.equal("answer" in audit[0], false);
  assert.deepEqual(checkAnswers(entries, rows, audit, true), checks);
  assert.equal(answerMetrics(checks).find(c => c.group === "outside").citesAllTargets, null);
});

test("incomplete, duplicated, mismatched and malformed answer logs cannot be scored", () => {
  for (const data of [[], [valid[0]], [valid[0], valid[0]], [{ ...valid[0], digest: "stale" }, valid[1]],
    [valid[0], { ...valid[1], answer: " " }], [valid[0], { ...valid[1], model: "mixed" }],
    [{ ...valid[0], stats: {} }, valid[1]]]) {
    assert.throws(() => checkAnswers(entries, rows, data));
  }
  assert.throws(() => checkAnswers(entries, rows, valid, true), /citation record/);
});

test("outside prompts have no target, and a partial multi-source match is not a hit", () => {
  const cases = rows.map(row => ({ ...row, results: Object.fromEntries(
    ["current", "hybrid", "bm25", "bge"].map(name => [name, ["1-2"]])) }));
  const metrics = retrievalMetrics(cases);
  assert.equal(metrics.find(m => m.group === "outside").all12, undefined);
  assert.equal(metrics.find(m => m.group === "multi").all12, 0);
});

test("cost requires provider token counts and a rate period, with no inferred cache split", () => {
  const usage = { prompt_tokens: 1e6, prompt_cache_hit_tokens: 1e5, prompt_cache_miss_tokens: 9e5, completion_tokens: 1e5 };
  const record = { period: "offPeak", model: "deepseek-flash", usage };
  assert.ok(Math.abs(flashCost(record) - 0.1953) < 1e-10);
  assert.equal(flashCost({ ...record, period: "peak" }), 2 * flashCost(record));
  for (const bad of [{ model: "other" }, { period: "unknown" }, { usage: { ...usage, prompt_tokens: 1 } },
    { usage: { ...usage, completion_tokens: -1 } }]) assert.throws(() => flashCost({ ...record, ...bad }));
  assert.equal(bgeCost(1e6), 0.00311);
  assert.throws(() => bgeCost(NaN));
  assert.deepEqual(distribution([1, 5, 3, 4]), { n: 4, median: 3, p95: 5 });
});
