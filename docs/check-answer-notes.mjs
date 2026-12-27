// Offline UI regression cases. The short strings below are scripted
// fragments, not model responses or independent advice.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { prepareAnswer } from "../lib/answer.mjs";
import { answerNotes, sourceHints } from "../public/answer-notes.mjs";

const book = JSON.parse(await readFile(new URL("../public/entries.json", import.meta.url), "utf8"));
assert.equal(book.commit, "9c131a5", "Use the book edition used in the comparison.");
const version = book.commit + " " + book.builtAt;
const byId = new Map(book.entries.map(e => [e.id, e]));
let covered = 0;
for (const entry of book.entries) {
  const hints = sourceHints(entry);
  if (hints.length) covered++;
  for (const { line, label, scope } of hints) {
    assert([entry.note, entry.human, entry.gain].some(t => t?.includes(line)), entry.id);
    if (label) assert(entry.gain.includes(scope) && scope.includes(label), entry.id);
    assert(!entry.todo);
  }
}

const cases = [
  ["5-14", "喝烧开的自来水。", "闻到异味，或者水发黄发浑，就停下来别喝"],
  ["5-14", "北京居民第一阶梯水价折合每升约 0.005 元。", "2015 年的北京居民第一阶梯水价"],
  ["5-14", "桶装水价格按每桶 20 元算。", null],
  ["5-14", "自来水闻到异味或发黄发浑时先别喝。", null],
  ["5-14", "不知道你家实际付了多少。喝自来水只是例子。", null],
  ["10-7", "登记 610.6 万对，离婚 351.3 万对。", "2024 年全国结婚登记"],
  ["10-7", "相除得到离结比约 57.5%。", "2024 年全国结婚登记"],
  ["10-7", "2024 年的比值约为 57.5%。", null],
  ["10-7", "并非同一批人。", null],
  ["2-2", "涉及约 60 万人。", "2004 年全球"],
  ["3-9", "平均睡 6.97 小时。", "2025 年中国人"],
  ["4-15", "平均每天上网 5 小时 37 分。", "2024 年中国人"],
  ["4-15", "平均 2 小时 42 分。", "2018 年按同样算法"],
  ["4-16", "看电视 1 小时 40 分。", "2018 年中国人"],
  ["4-16", "美国是每天 2.6 小时。", null],
  ["5-32", "抽查 25250 批次。", "2024 年国家抽检"],
  ["6-14", "不用为了凑数强迫自己喝水。", "只适用于住在气候温和的地方"],
  ["7-17", "人均消费中吃占 29.3%。", "2025 年全国人均消费"],
  ["14-5", "卡被盗刷后要求银行赔。", "一发现就挂失冻结"],
  ["15-5", "房子被卖掉，租约继续有效。", "已经合法住在里面"],
  ["15-5", "你已合法住在里面，租约继续有效。", null],
  ["21-11", "出境前把行程发给家人。", "国内有人知道你该在哪"],
  ["23-3", "大专及以上约占 15%。", "2020 年人口普查"],
  ["23-3", "抽样调查推算约 19%。", "2025 年的抽样调查"],
  ["23-3", "假设收入多了 15%。", null],
  ["23-3", "平均读书 9.91 年。", null],
];
for (const [id, fragment, expected] of cases) {
  const { sources } = prepareAnswer({
    question: "今年呢？", history: [], hits: [byId.get(id)], revision: book.commit,
  });
  const answer = fragment + "（" + sources[0].label + "）";
  const notes = answerNotes(answer, encodeURIComponent(JSON.stringify(sources)), version);
  const message = id + " " + fragment;
  assert.equal(notes.length, expected ? 1 : 0, message);
  if (expected) assert(notes[0].includes(expected), message);
}
console.log(cases.length + " scripted excerpts verified. " + covered + " of " +
  book.entries.length + " entries contain an eligible hint. No provider requests.");
