import assert from "node:assert/strict";
import test from "node:test";
import { replay, scoringInput } from "../eval/replay.mjs";

test("a replay binds question, prior turn, passage text and candidate order", () => {
  const docs = [{ id: "1-1", title: "工作", human: "开会" }, { id: "1-2", title: "工作", human: "开会" }];
  const input = scoringInput(docs, "问题", "上文");
  const saved = { digest: input.digest, scores: [0.5, 1] };
  assert.deepEqual(replay(docs, input, saved, "test").hits, docs.toReversed());
  for (const stale of [
    scoringInput(docs, "问题"), scoringInput(docs, "换题", "上文"),
    scoringInput(docs.toReversed(), "问题", "上文"),
    scoringInput([{ ...docs[0], human: "安排" }, docs[1]], "问题", "上文"),
  ]) assert.throws(() => replay(docs, stale, saved, "test"), /stale/);
  for (const scores of [[1], [1, null], [1, Infinity]]) {
    assert.throws(() => replay(docs, input, { ...saved, scores }, "test"), /Invalid/);
  }
});
