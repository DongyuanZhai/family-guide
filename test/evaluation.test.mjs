import assert from "node:assert/strict";
import test from "node:test";
import { resolveTargets } from "../eval/cases.mjs";
import { inspectPrompt } from "../eval/replay.mjs";
import { audit, compare, summarize } from "../eval/score.mjs";

test("a renumbered target follows its title, never a reused ID", () => {
  const before = { "4-4": "工期" };
  const entries = [{ id: "4-4", title: "其他" }, { id: "4-5", title: "工期" }];
  assert.equal(resolveTargets(entries, before).get("4-4").id, "4-5");
  assert.throws(() => resolveTargets(entries.slice(0, 1), before), /missing or ambiguous/);
  assert.throws(() => resolveTargets([...entries, { id: "4-6", title: "工期" }], before), /ambiguous/);
});

test("source order must agree across the allowed IDs, passage headings and response cards", () => {
  const sources = [1, 2].map(n => ({ id: "4-" + n, label: "第 4 节第 " + n + " 条", title: "标题" + n }));
  const messages = [
    { role: "system", content: sources.map(s => s.label).join("、") },
    { role: "user", content: sources.map(s => "### " + s.label + "：" + s.title).join("\n") + "\n\n## 问题\n\n问题" },
  ];
  const check = () => inspectPrompt(messages, [], "问题", sources);
  check();
  sources.reverse();
  assert.throws(check, /source cards disagree/);
  sources.reverse();
  messages[0].content = sources[1].label;
  assert.throws(check, /Allowed citations/);
  messages.splice(1, 0, { role: "user", content: "旧话题" });
  assert.throws(check);
});

test("a multi-source case requires every target and unlabeled cases never earn a hit", () => {
  const rows = [[1, 2], [1, 0], [1, 10], []].map((positions, i) =>
    ({ name: "case-" + i, group: "test", bytes: 50, positions }));
  assert.deepEqual(summarize(rows).test, {
    runs: 4, labeled: 3, first: 0, top3: 1, top12: 2, bytes: 200,
    ranks: { "case-0": 2, "case-1": 0, "case-2": 10, "case-3": null },
  });
});

test("a different missed question cannot hide behind the same score", () => {
  const baseline = { a: { runs: 2, ranks: { old: 0, new: 1 }, bytes: 100 } };
  const check = changes => compare({ a: { ...baseline.a, ...changes } }, baseline);
  assert.deepEqual(check({}), { issues: [], warnings: [] });
  assert.match(check({ ranks: { old: 1, new: 0 } }).issues[0], /new lost/);
  const drift = check({ ranks: { old: 1, new: 2 } });
  assert.equal(drift.issues.length, 0);
  assert.equal(drift.warnings.length, 1);
  assert.equal(check({ bytes: 110 }).issues.length, 0);
  assert.equal(check({ bytes: 111 }).issues.length, 1);
  assert.equal(check({ ranks: { old: null, new: 1 } }).issues.length, 1);
  assert.equal(compare({}, baseline).issues.length, 1);
});

const source = { id: "4-4", label: "第 4 节第 4 条", title: "工期" };
const row = { name: "saved", ids: ["4-4", "4-5"], digest: "test", sources: [source] };
const sample = { name: "saved", digest: "test", text: "示例" + source.label + "，第 9 节第 1 条" };

test("an answer audit separates unprovided references, unquoted targets, length and actual usage", () => {
  const [review] = audit([row], [sample]);
  assert.deepEqual(review.absent, ["9-1"]);
  assert.deepEqual(review.missingTargets, ["4-5"]);
  assert.equal(review.inputTokens, null);
  assert.equal(review.outputTokens, null);
  assert(!JSON.stringify(review).includes("示例"));
  const [long] = audit([row], [{ ...sample, text: "词".repeat(120) + "🙂",
    usage: { prompt_tokens: 2000, completion_tokens: 150 } }]);
  assert.equal(long.characters, 121);
  assert(long.over120);
  assert.equal(long.outputTokens, 150);
});

test("saved answers must match one request and cannot supply partial token counters", () => {
  for (const invalid of [[], [null], [sample, sample], [{ ...sample, digest: "old" }],
    [{ ...sample, text: " " }], [{ ...sample, usage: { completion_tokens: -1 } }]]) {
    assert.throws(() => audit([row], invalid));
  }
});
