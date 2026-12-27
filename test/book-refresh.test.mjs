import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { checkRules, scoreEntry } from "../scripts/book-rules.mjs";
import { parseEntries, snapshot } from "../scripts/build-entries.mjs";
import { indexesCurrent } from "../scripts/build-index.mjs";

const read = name => readFile(new URL("../public/" + name, import.meta.url));
// Reviewed declarations from the upstream guide, see docs/book-code-license.txt.
const html = `
const COST_W = { money:{'0':0,'少':1,'多':2}, time:{'少':0,'中':1,'多':2}, will:{'否':0,'些':1,'是':2} };
e.cs = (COST_W.money[e.money] ?? 0) + (COST_W.time[e.time] ?? 0) + (COST_W.will[e.will] ?? 0);
e.ratio = e.level === '大' ? (e.cs === 0 ? '极高' : (e.cs <= 2 ? '高' : '一般'))
  : e.level === '中' ? (e.cs === 0 ? '高' : '一般') : '一般';
`;
const file = "04-时间.md";
const readme = "1 条建议，每条注明来源。\n| 怎样估时？ | [4. 时间](book/" + file + ") |";
const text = `# 4. 时间

### 1. 参考过去的工期
<!-- 成本标签: 钱=0 时间=少 毅力=否 收益=大 口径=时间 -->
- 成本：查记录
- 说人话：先看上次花了多久。
再估这一次。
- 收益：减少低估
- 证据等级：B
- 来源：待核实
- 备注：争议。样本较小。`;
const parse = (chapter = text, guide = readme) => parseEntries(guide, [[file, chapter]]);

test("formatting is harmless but changed or missing scoring declarations stop the refresh", () => {
  checkRules(html);
  checkRules(html.replaceAll(" ", "  ").replaceAll("\n", "\r\n"));
  for (const change of [html.replace("<= 2", "<= 3"), html.replace("'多':2", "'多':3"),
    html.replace("+ (COST_W.time", "- (COST_W.time"), html + html, ""]) {
    assert.throws(() => checkRules(change), /scoring/);
  }
});

test("local scoring reproduces the whole checked-in edition", async () => {
  const { entries } = JSON.parse(await read("entries.json"));
  for (const entry of entries) {
    assert.deepEqual(scoreEntry(entry), { cs: entry.cs, ratio: entry.ratio }, entry.id);
  }
  const base = { money: "0", time: "少", will: "否", level: "大" };
  assert.deepEqual(scoreEntry(base), { cs: 0, ratio: "极高" });
  assert.deepEqual(scoreEntry({ ...base, time: "多" }), { cs: 2, ratio: "高" });
  assert.deepEqual(scoreEntry({ ...base, time: "多", money: "少" }), { cs: 3, ratio: "一般" });
  assert.deepEqual(scoreEntry({ ...base, level: "中" }), { cs: 0, ratio: "高" });
  assert.deepEqual(scoreEntry({ ...base, level: "小" }), { cs: 0, ratio: "一般" });
  assert.throws(() => scoreEntry({ ...base, time: "未知" }), /time/);
  assert.throws(() => scoreEntry({ ...base, level: "未知" }), /level/);
});

test("the reader preserves section hints, continuation lines and evidence flags", () => {
  const [entry] = parse();
  assert.equal(entry.id, "4-1");
  assert.equal(entry.file, "book/" + file);
  assert.equal(entry.secHint, "怎样估时？");
  assert.equal(entry.human, "先看上次花了多久。\n再估这一次。");
  assert.equal(entry.ratio, "极高");
  assert.ok(entry.dispute && entry.todo);
  assert.equal(parse(text.replace(/- 备注：.*/, ""))[0].note, "");
});

test("a partial markdown parse cannot replace the current edition", () => {
  assert.throws(() => parseEntries(readme, []), /Missing chapter/);
  assert.throws(() => parse(text, readme.replace("1 条", "2 条")), /expected 2/);
  assert.throws(() => parse(text, readme.replace(file, "another.md")), /Unexpected chapter/);
  assert.throws(() => parse(text.replace("### 1.", "## 1.")), /Empty chapter/);
  assert.throws(() => parse(text.replace("- 来源：", "- 未知：")), /Missing src/);
  assert.throws(() => parse(text + "\n- 来源：重复"), /Duplicate src/);
  assert.throws(() => parse(text + "\n" + text.slice(text.indexOf("###")), readme.replace("1 条", "2 条")), /Duplicate entry/);
});

test("unchanged rows retain the original date, revision and bytes across a later refresh", () => {
  const rows = parse();
  const old = snapshot(rows, "abc0123", null, new Date("2026-12-20T22:05:00Z"));
  const later = new Date("2026-12-27T22:05:00Z");
  assert.equal(snapshot(parse(), "abc0123", old, later), old);
  assert.equal(snapshot(parse(), "def4567", old, later), old);
  assert.deepEqual(snapshot(rows, "def4567", Buffer.from("{"), later), snapshot(rows, "def4567", null, later));
  const changed = snapshot(parse(text.replace("样本较小", "补充说明")), "def4567", old, later);
  const book = JSON.parse(changed);
  assert.equal(book.commit, "def4567");
  assert.equal(book.builtAt, "2026-12-27");
  assert.equal(book.count, 1);
  assert.match(book.entries[0].note, /补充说明/);
});

test("a repeated refresh repairs a missing, damaged or stale index and rejects a bad model", async () => {
  const book = await read("entries.json");
  assert.equal(await indexesCurrent(book), true);
  assert.equal(await indexesCurrent(Buffer.concat([book, Buffer.from("\n")])), false);
  for (const broken of ["bm25.bin", "entry-vectors.bin"]) {
    assert.equal(await indexesCurrent(book, name => name === broken ? read("missing-index") : read(name)), false);
    assert.equal(await indexesCurrent(book, async name => {
      const bytes = await read(name);
      if (name === broken) bytes[bytes.length - 1] ^= 1;
      return bytes;
    }), false);
  }
  await assert.rejects(indexesCurrent(book, async () => new Uint8Array()), /model/);
});
