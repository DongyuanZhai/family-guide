import test from "node:test";
import assert from "node:assert/strict";
import { checkResults, mountLookup, requestSearch } from "../public/lookup.mjs";

const version = "abc1234 2026-12-20";
const url = "https://github.com/eternity4719/HowToLiveBetter/blob/abc1234/book/01-test.md";
const entry = n => ({
  id: "1-" + n, label: "第 1 节第 " + n + " 条", title: "标题" + n, url,
  human: "正文 <img>", note: "备注 <b>", grade: "B", dispute: true, todo: true,
});
const book = { version, results: [1, 2, 3].map(entry), keywordIds: ["1-3", "1-1"] };
const ok = (data = book, edition = version) => Response.json(data, { headers: { "X-Book-Version": edition } });

test("a same-edition chapter from another section is not a fallback link", () => {
  const bad = { ...entry(1), url: url.replace("01-", "02-") };
  const page = checkResults({ ...book, results: [bad], keywordIds: [] });
  assert.equal(page.results[0].url, null);
  assert.equal(page.results[0].human, bad.human);
});

// Only the DOM operations used by the reader. Capture the submit promise for deterministic races.
class Element {
  children = [];
  text = "";
  constructor(name) { this.name = name; }
  get textContent() { return this.text + this.children.map(c => c.textContent).join(""); }
  set textContent(text) { this.text = text; this.children = []; }
  setAttribute(key, value) { this[key] = value; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  addEventListener(event, fn) { this["on" + event] = fn; }
  requestSubmit() { this.done = this.onsubmit({ preventDefault() {} }); }
  focus() { this.focused = true; }
  blur() { this.focused = false; }
  find(key) {
    return this.name === key || this.className === key ? this :
      this.children.map(c => c.find(key)).find(Boolean);
  }
}

function mount(t, respond, options = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", (...args) => { calls.push(args); return respond(...args); });
  const previous = globalThis.document;
  globalThis.document = { createElement: name => new Element(name) };
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  const root = new Element("main");
  const reader = mountLookup(root, {
    lookup: (q, signal) => requestSearch(q, signal, "demo"), close: () => reader.reset(), ...options,
  });
  const form = root.find("form"), input = root.find("input");
  function edit(q) { input.value = q; input.oninput(); }
  return { reader, root, form, input, edit, calls,
    list: root.find("book-list"), choices: root.find("book-orders"), status: root.find("book-status"),
    send(q) { edit(q); reader.search(); return form.done; },
  };
}

test("opening a draft sends nothing; examples submit only the chosen question and views reuse the response", async t => {
  const { reader, root, input, form, calls, choices, list } = mount(t, () => ok());
  reader.prepare("未发送的对话草稿");
  assert.equal(input.value, "未发送的对话草稿");
  assert.equal(calls.length, 0);
  const examples = root.find("book-examples").children.filter(e => e.className === "book-example");
  assert.equal(examples.length, 4);
  for (const example of examples) {
    reader.prepare();
    example.onclick();
    await form.done;
    assert.equal(input.value, example.children[1].textContent);
    assert.deepEqual(JSON.parse(calls.at(-1)[1].body), { question: input.value, code: "demo" });
  }
  const [path, init] = calls[0];
  assert.equal(path, "/api/search");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  assert.equal(init.credentials, "omit");
  assert.equal(init.cache, "no-store");
  assert.equal(choices.hidden, false);
  const [all, keywords] = choices.children;
  const order = () => list.children.map(card => card.find("strong").textContent);
  assert.deepEqual(order(), ["标题1", "标题2", "标题3"]);
  assert.match(list.textContent, /有争议.*待核实.*正文 <img>.*备注 <b>/);
  assert.equal(list.find("a").href, url);
  assert.equal(list.find("a").rel, "noopener noreferrer");
  keywords.onclick();
  assert.equal(keywords["aria-pressed"], "true");
  assert.deepEqual(order(), ["标题3", "标题1"]);
  all.onclick();
  assert.deepEqual(order(), ["标题1", "标题2", "标题3"]);
  assert.equal(calls.length, examples.length);
});

test("a direct example opens the exact passage and replaces it on an incomplete or absent number", async t => {
  const row = { ...entry(4), id: "4-4", label: "第 4 节第 4 条" };
  const responses = [
    { reference: { section: "4", number: "4" }, results: [row] },
    { reference: { section: null, number: "4" }, results: [] },
    { reference: { section: "96", number: "4" }, results: [] },
  ];
  const ui = mount(t, () => ok({ version, keywordIds: [], ...responses.shift() }));
  ui.root.find("book-by-number").onclick();
  await ui.form.done;
  assert.deepEqual(JSON.parse(ui.calls[0][1].body), { question: "4-4", code: "demo" });
  assert.equal(ui.choices.hidden, true);
  assert.equal(ui.list.children.length, 1);
  assert.equal(ui.list.children[0].open, true);
  assert.match(ui.status.textContent, /按条目编号/);
  assert.match(ui.list.textContent, /第 4 节第 4 条.*正文/);
  await ui.send("第４条");
  assert.match(ui.status.textContent, /节号/);
  assert.equal(ui.list.children.length, 0);
  await ui.send("96-4");
  assert.match(ui.status.textContent, /没有第 96 节第 4 条/);
  assert.equal(ui.list.children.length, 0);
  assert.equal(ui.choices.hidden, true);
});

test("unrelated, ambiguous or mismatched results cannot be shown as an exact reference", async t => {
  const exact = { version, reference: { section: "1", number: "1" }, results: [entry(1)], keywordIds: [] };
  assert.equal(checkResults(exact, "第 １ 節第 01 条").results[0].id, "1-1");
  assert.throws(() => checkResults(exact, "1-2"));
  assert.throws(() => checkResults(exact, "普通问题"));
  assert.throws(() => checkResults(book, "1-1"));
  for (const change of [
    { reference: null }, { reference: { section: "", number: "1" } },
    { reference: { section: "1", number: 1 } }, { reference: { section: null, number: "1" } },
    { reference: { section: "1", number: "01" } }, { reference: { section: "1", number: "2" } },
    { keywordIds: ["1-1"] }, { results: [entry(1), entry(2)] },
  ]) assert.throws(() => checkResults({ ...exact, ...change }));
  const ui = mount(t, () => ok(exact));
  await ui.send("1-2");
  assert.equal(ui.list.children.length, 0);
  assert.match(ui.status.textContent, /暂时无法/);
});

test("a mismatched edition rejects the response; unsafe or stale chapter URLs never become links", async t => {
  t.mock.method(globalThis, "fetch", () => ok(book, "abc1234 2026-12-21"));
  await assert.rejects(requestSearch("测试", new AbortController().signal, "demo"));
  for (const link of ["javascript:alert(1)", url.replace("github.com", "github.com.invalid"),
    url.replace("abc1234", "def1234"), url + "?other=1"]) {
    const result = checkResults({ ...book, results: [{ ...entry(1), url: link }], keywordIds: ["1-1"] });
    assert.equal(result.results[0].url, null);
    assert.equal(result.keywords[0].url, null);
  }
  for (const patch of [{ results: [...book.results, entry(1)] }, { keywordIds: ["1-4"] },
    { keywordIds: ["1-1", "1-1"] }, { results: Array.from({ length: 13 }, (_, i) => entry(i + 1)) }]) {
    assert.throws(() => checkResults({ ...book, ...patch }));
  }
});

test("blank and long input stay local; a valid empty response clears previous results", async t => {
  const ui = mount(t, () => ok(ui.calls.length === 1 ? book : { version, results: [], keywordIds: [] }));
  await ui.send("   ");
  assert.match(ui.status.textContent, /请输入/);
  await ui.send("字".repeat(501));
  assert.match(ui.status.textContent, /500/);
  assert.equal(ui.calls.length, 0);
  await ui.send("字".repeat(500));
  assert.equal(ui.list.children.length, 3);
  await ui.send("!!!");
  assert.match(ui.status.textContent, /没找到/);
  assert.equal(ui.list.children.length, 0);
  assert.equal(ui.choices.hidden, true);
});

test("edits, closing and a newer search invalidate even late responses that ignore abort", async t => {
  const jobs = [], denied = [];
  const ui = mount(t, (_, { signal }) => {
    const job = { ...Promise.withResolvers(), signal };
    jobs.push(job);
    return job.promise;
  }, { onUnauthorized: q => denied.push(q) });
  const edited = ui.send("旧稿");
  ui.edit("新稿");
  jobs[0].resolve(ok());
  await edited;
  assert.equal(ui.list.children.length, 0);
  assert.equal(ui.input.value, "新稿");
  const closed = ui.send("关闭前");
  ui.root.find("book-back").onclick();
  jobs[1].resolve(new Response(null, { status: 401 }));
  await closed;
  assert.deepEqual(denied, []);
  assert.equal(ui.input.value, "");
  const old = ui.send("先发"), latest = ui.send("后发");
  jobs[3].resolve(ok({ version, results: [entry(9)], keywordIds: ["1-9"] }));
  await latest;
  jobs[2].resolve(ok());
  await old;
  assert.deepEqual(jobs.map(j => j.signal.aborted), [true, true, true, false]);
  assert.equal(ui.list.find("strong").textContent, "标题9");
  assert.equal(ui.choices.hidden, true);
});

test("401 hands off the draft for manual retry; network failures show no private details", async t => {
  let pending, code = "expired";
  const ui = mount(t, (_, init) => {
    if (JSON.parse(init.body).code === "expired") return new Response(null, { status: 401 });
    if (ui.calls.length === 2) throw new Error("sensitive: " + init.body);
    return ok();
  }, {
    lookup: (q, signal) => requestSearch(q, signal, code),
    onUnauthorized(q) { pending = q; ui.reader.reset(); },
  });
  await ui.send("  私人问题  ");
  assert.equal(pending, "私人问题");
  code = "renewed";
  ui.reader.prepare(pending);
  assert.equal(ui.calls.length, 1);
  ui.reader.search();
  await ui.form.done;
  assert.match(ui.status.textContent, /暂时无法查书/);
  assert.doesNotMatch(ui.root.textContent, /sensitive|私人问题|expired|renewed/);
  ui.reader.search();
  await ui.form.done;
  assert.equal(ui.list.children.length, 3);
  assert.deepEqual(JSON.parse(ui.calls[2][1].body), { question: pending, code });
});
