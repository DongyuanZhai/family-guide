import assert from "node:assert/strict";
import test from "node:test";
import { citationRanges, createCitations } from "../public/citations.mjs";
import { matchSources, readSources } from "../public/sources.mjs";

const version = "abc1234 2026-12-20";
const encode = rows => encodeURIComponent(JSON.stringify(rows));
const row = n => ({
  label: "第 4 节第 " + n + " 条", title: "标题" + n,
  url: "https://github.com/eternity4719/HowToLiveBetter/blob/abc1234/book/04-时间.md",
});
const header = encode([row(7), row(4)]);
const sources = readSources(header, version);
const byId = new Map(sources.map(source => [source.id, source]));

test("display ranges use UTF-16 offsets and retain repeated labels in the answer's order", () => {
  const a = "第 ４ 節第 ０４ 條", b = "第4节第7条", c = "第4節第４条";
  const text = "📅 见" + a + "、" + b + "。另见第4节第5条，再看" + c + "。";
  const ranges = citationRanges(text, byId);
  assert.deepEqual(ranges.map(({ start, end }) => text.slice(start, end)), [a, b, c]);
  assert.deepEqual(ranges.map(({ source }) => source), [sources[1], sources[0], sources[1]]);
  assert.deepEqual(matchSources(text, sources).absent, ["4-5"]);
  assert.deepEqual(citationRanges(text, new Map()), []);
});

test("bare numbers, partial labels, unknown entries and paragraph breaks are not buttons", () => {
  for (const text of [
    "4-4", "2026-04-04", "第4条", "第4节\n第4条", "第4章第4条", "第4节第5条",
    "第4节\u0000第4条", "第④节第４条", "第4节第００００００４条", "第4节第4至7条",
  ]) assert.deepEqual(citationRanges(text, byId), [], text);
});

test("the view never activates an unverified, unmentioned or unopenable reference", () => {
  const dialog = { querySelector: () => ({}), addEventListener() {}, showModal() {} };
  const controls = createCitations(dialog, () => assert.fail("render must not fetch"));
  const text = row(4).label;
  let scans = 0;
  const message = { querySelectorAll() { scans++; return []; } };
  for (const [body, h, v] of [
    [text, null, version], [text, "%zz", version], [text, header, "abc1234"],
    [text, header, "def5678 2026-12-20"], [row(5).label, header, version],
    [text, encode([{ ...row(4), title: " " }]), version],
    [text, encode([{ ...row(4), url: "https://example.invalid/" }]), version],
    ["https://example.invalid/第4节第4条", header, version],
  ]) controls.link(message, body, h, v);
  assert.equal(scans, 0);
  controls.link(message, text, header, version);
  assert.equal(scans, 1);
  delete dialog.showModal;
  controls.link(message, text, header, version);
  assert.equal(scans, 1);
});
