import test from "node:test";
import assert from "node:assert/strict";
import { prepareAnswer } from "../lib/answer.mjs";
import { answerNotes, sourceHints } from "../public/answer-notes.mjs";
import { readSources } from "../public/sources.mjs";

const version = "abc1234 2026-12-20";
const entry = {
  sec: 6, num: 9, id: "6-9", file: "book/06-test.md", title: "登记人数的口径",
  human: "2021 年全国登记 810.6 万对，注销 251.3 万对。拿这两个数相除，约 31%。",
  src: "2022 年发布", note: "2023 年核对。",
};
const warning = "闻到异味，或者水发黄发浑，就停下来别喝，向供水企业和 12345 反映。";
const special = {
  ...entry, title: "喝烧开的自来水", dispute: true,
  human: "供水正常时再用。",
  note: "仅讨论这份算例。" + warning + "具体单价以当地为准。",
  gain: "本地第一阶梯水价是 5 元一吨，折合 0.005 元一升。其他标准另算（本地，2014 年水价与 2022 年标准）",
};
const encode = rows => encodeURIComponent(JSON.stringify(rows));
const sourcesFor = hits => prepareAnswer({ question: "今年？", history: [], hits, revision: "abc1234" }).sources;
const header = e => encode(sourcesFor([e]));
const notes = (e, text) => answerNotes(text + "（第 6 节第 9 条）", header(e), version);

test("a stop condition comes from this edition's note, not a topic or hard-coded entry number", () => {
  assert.deepEqual(notes(special, "平时喝烧开的自来水。"), ["原书提醒　" + warning]);
  assert.deepEqual(notes({ ...special, note: "" }, "平时喝烧开的自来水。"), []);
  const note = "一旦机身发热，就停止使用。";
  const other = { ...entry, title: "移动电源的使用方法", note };
  assert.deepEqual(notes(other, "插上移动电源就能用。"), ["原书提醒　" + note]);
  assert.deepEqual(notes(other, "移动电源机身发热就停止使用。"), []);
  for (const invalid of [note + note, "它就不能用了。", "如果有问题，就停用，见第 4 节第 1 条。",
    "如果有问题，就停用，见 https://example.invalid。", "一旦" + "长".repeat(90) + "，就停用。"]) {
    assert.deepEqual(notes({ ...other, note: invalid }, "插上移动电源就能用。"), []);
  }
});

test("unrelated negatives and negated stop instructions cannot hide a missing caution", () => {
  for (const answer of ["自来水有异味或发黄发浑也照喝，不要再买桶装水。",
    "自来水有异味或发黄发浑时也不用停喝。", "喝自来水，遇到异味就别喝。"]) {
    assert.deepEqual(notes(special, answer), ["原书提醒　" + warning]);
  }
  for (const answer of ["喝烧开的自来水，不过闻到异味或水发黄发浑时先别喝。",
    "自来水有异味或发黄发浑就停止饮用。", "书里没有写你家实际付了多少钱。喝自来水只是例子。",
    "自来水和桶装水的运费不同。", "不清楚你家上次实际花了多少钱。"]) {
    assert.deepEqual(notes(special, answer), []);
  }
});

test("an explicit prerequisite follows a relevant claim and stays out of other replies", () => {
  const rule = "前提是你已经合法住在里面。";
  const lease = { ...entry, title: "房子卖掉后租约继续有效", human: "合同仍适用。" + rule };
  assert.deepEqual(notes(lease, "房子卖掉后，租约继续有效。"), ["原书条件　" + rule]);
  assert.deepEqual(notes(lease, "已经合法住在里面的，租约继续有效。"), []);
  assert.deepEqual(notes(lease, "其他情形看合同。"), []);
  assert.deepEqual(notes({ ...lease, human: rule + rule }, "租约继续有效。"), []);
  const limit = "这个结论只适用于小组练习。";
  const exercise = { ...lease, title: "交替练习可以提高辨认成绩", human: "交替练习效果更好。" + limit };
  assert.deepEqual(notes(exercise, "交替练习效果更好。"), ["原书条件　" + limit]);
  assert.deepEqual(notes(exercise, "小组练习时可选交替练习。"), []);
});

test("the price date needs the specific tariff and a matching amount, not another nearby date or an assumed price", () => {
  const price = "本地第一阶梯水价折合每升约0.005元";
  assert.deepEqual(notes(special, price), ["书中按 2014 年的本地第一阶梯水价估算。"]);
  assert.deepEqual(notes(special, "本地第一阶梯水价是 5 元/吨。"), notes(special, price));
  for (const answer of ["桶装水价格按每桶 20 元估算。", "本地第一阶梯水价是每升 0.006 元。",
    "本地第一阶梯水价是每桶 0.005 元。", "本地第一阶梯水价为 5 元一升。", "本地第一阶梯水价为 25 元一吨。",
    "本地第一阶梯水价是多少，桶装水每升约 0.005 元。",
    "2014年" + price, "标准在2022年更新。", "本地第一阶梯水价可查。别的商品 5 元。"]) {
    assert.deepEqual(notes(special, answer), []);
  }
  assert.deepEqual(notes({ ...special, gain: special.gain.replace("水价与", "水价与 2019 年水价与") }, price), []);
});

test("quote the original dated sentence for matching amounts, full-width numbers and linked ratios", () => {
  const line = "原书数据　2021 年全国登记 810.6 万对，注销 251.3 万对。";
  for (const text of ["共登记 810.6 万对和注销 251.3 万对。", "登记 ８１０．６万对。", "两数相除约 31%。",
    "注销 **251.3** 万对。", "2022 年发布的登记数是 810.6 万对。"]) {
    assert.deepEqual(notes(entry, text), [line]);
  }
  for (const text of ["2021年登记 810.6 万对。", "２０２１ 年注销 251.3 万对。", "登记了 1810.6 万对。",
    "0.810.6 万对", "共 810.6 万人", "比值31‰", "比值131%", "https://test.invalid/31%",
    "假设收入多31%。", "不知道你家的账，31% 只是估计。", "只讲比较对象。"]) {
    assert.deepEqual(notes(entry, text), []);
  }
});

test("different surveys get their own years, including when both periods are quoted", () => {
  const a = "2017 年抽样结果为 14%。", b = "2020 年另一次抽样为 18%。";
  const multi = { ...entry, human: a + b };
  assert.deepEqual(notes(multi, "第二次为 18%。"), ["原书数据　" + b]);
  assert.deepEqual(notes(multi, "从 14% 升到 18%。"), ["原书数据　" + a, "原书数据　" + b]);
  assert.deepEqual(notes(multi, "2017年是 14%，2020年是 18%。"), []);
  assert.deepEqual(notes({ ...entry, human: a + b.replace("18%", "14%") }, "其中一次是14%。"), []);
  const duration = { ...entry, human: "2018 年平均要 2 小时 42 分。" };
  assert.equal(notes(duration, "平均2小时42分钟。").length, 1);
  assert.equal(notes(duration, "平均2小时。").length, 0);
  for (const human of ["2010 年代占 14%。", "2010 到 2014 年平均为 14%。", "2010 年至今增长了 14%。",
    "2010 年到 2014 年平均为 14%。", "2021 年发布的报告说占 14%。", "2010 年规定为 14%。",
    "2010 年 5 月起按 14% 收。", "2010 年计划达到 14%。", "报告写明 14%。", "年费 2010 元，折扣 14%。"]) {
    assert.deepEqual(notes({ ...entry, human }, "占14%。"), []);
  }
});

test("only one same-edition cited source may contribute a note", () => {
  const sources = sourcesFor([entry, { ...entry, id: "6-10", num: 10, human: "另一条。" }]);
  const [first] = sources;
  const h = encode(sources);
  const text = "登记 810.6 万对。";
  const complete = text + "第6节第9条";
  assert.equal(answerNotes(complete + "，另见第 ６ 節第 **９** 條", h, version).length, 1);
  for (const message of [text, text + "第6节第10条", complete + "第6节第10条", complete + "第9节第9条"]) {
    assert.deepEqual(answerNotes(message, h, version), []);
  }
  for (const v of [undefined, "abc1234", "abc1235 2026-12-20"]) assert.deepEqual(answerNotes(complete, h, v), []);
  for (const hints of [null, [], [null], [{}], [{ line: "<img src=x onerror=1>" }],
    [{ line: "2021 年\n登记 810.6 万对。" }], Array(4).fill(first.hints[0])]) {
    const invalid = encode([{ ...first, hints }]);
    assert.equal(readSources(invalid, version).length, 1);
    assert.deepEqual(answerNotes(complete, invalid, version), []);
  }
  assert.deepEqual(sourceHints({ ...entry, todo: true }), []);
  assert.deepEqual(answerNotes(complete, encode([{ ...first, todo: true }]), version), []);
});

test("even a full set of long hints is bounded without removing any citation or passage", () => {
  const hits = Array.from({ length: 12 }, (_, i) => ({ ...special, num: i + 1, id: "6-" + (i + 1) }));
  const sources = sourcesFor(hits);
  const plain = sources.map(({ hints, ...s }) => s);
  assert.ok(sources[0].hints && sources.some(s => !s.hints));
  assert.ok(encode(sources).length - encode(plain).length <= 2048);
  assert.equal(readSources(encode(sources), version).length, 12);
});
