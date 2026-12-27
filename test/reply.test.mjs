import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { onRequestPost } from "../functions/api/ask.js";

import { sourcePanel } from "../public/sources.mjs";
import { answerNotes } from "../public/answer-notes.mjs";
import { mountLookup, requestSearch } from "../public/lookup.mjs";
import { createCitedReader } from "../public/cited-reader.mjs";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]
  .replace('import("./sources.mjs")', 'Promise.resolve(view)')
  .replace('import("./answer-notes.mjs")', 'loadNotes()')
  .replace('import("./cited-reader.mjs")', 'Promise.resolve({ createCitedReader })')
  .replace('import("./citations.mjs")', 'Promise.reject(new Error("inline view offline"))')
  .replace('import("./lookup.mjs")', 'Promise.resolve(lookupView)');
const frame = data => "data: " + JSON.stringify(data) + "\n\n";
const delta = (content, finish_reason) => frame({ choices: [{ delta: { content }, finish_reason }] });
const end = "data: [DONE]";
const ok = delta("收到。", "stop") + end;
const secret = "DO_NOT_DISPLAY";
const headers = { "Content-Type": "text/event-stream", "X-Book-Version": "9c131a5 test",
  "X-Sources": encodeURIComponent(JSON.stringify([
    { label: "第 1 节第 1 条", title: "例子", url: "https://github.com/example/book/blob/main/1.md" },
  ])) };
const stream = body => new Response(body, { headers });

function element() {
  return {
    value: "", style: {}, classList: new Set(), children: [], scrollHeight: 10,
    innerHTML: "", className: "",
    set textContent(text) { this.innerHTML = text; }, get textContent() { return this.innerHTML + this.children.map(child => child.textContent).join(""); },
    addEventListener(name, fn) { this[name === "close" ? "onclose" : name] = fn; },
    setAttribute(key, value) { this[key] = value; },
    appendChild(child) { this.children.push(child); },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    click() { this.onclick(); },
    replaceWith(node) { this.children = [node]; },
    remove() { this.removed = true; },
  };
}

// Submit through the actual page handlers. Observe the next request, not a copy of history.
function page(fetchNext, clock = globalThis, loadNotes = async () => ({ answerNotes })) {
  const nodes = Object.fromEntries([...html.matchAll(/ id="(\w+)"/g)].map(m => [m[1], element()]));
  nodes.topic.hidden = /id="topic" hidden/.test(html);
  for (const node of Object.values(nodes)) node.classList.remove = node.classList.delete;
  const requests = [], storage = new Map([["code", "demo"]]);
  const reloads = [], confirmation = { allowed: false, messages: [] };
  const { chat, form, gate, input } = nodes;
  gate.classList.add("hidden");
  runInNewContext(script, {
    createCitedReader, loadNotes,
    location: { reload: () => reloads.push(input.value) },
    confirm(message) { confirmation.messages.push(message); return confirmation.allowed; },
    document: { getElementById: id => nodes[id], querySelector: () => null, createElement: element },
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v),
      removeItem: k => storage.delete(k) },
    TextDecoder, AbortController, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    lookupView: { requestSearch, mountLookup(...args) {
      globalThis.document = { createElement: element };
      try { return mountLookup(...args); } finally { delete globalThis.document; }
    } },
    view: { sourcePanel(...args) {
      globalThis.document = { createElement: element };
      try { return sourcePanel(...args); } finally { delete globalThis.document; }
    } },
    fetch: async (url, init) => {
      requests.push(JSON.parse(init.body));
      return fetchNext(url, init);
    },
  });
  function submit(q) {
    input.value = q;
    return form.submit({ preventDefault() {} });
  }
  return { ...nodes, submit, requests, storage, reloads, confirmation,
    reply: () => chat.children.findLast(n => n.className.startsWith("msg ai")) };
}

const dividers = app => app.chat.children.filter(n => n.className === "topic-divider" && !n.removed);

test("clearing requires confirmation, preserves the login and does not send a draft", async () => {
  const app = page(() => stream(ok));
  await app.submit("工期");
  const previous = app.reply();
  app.input.value = "我的草稿";
  app.newTopic.click();
  app.clearBtn.click();
  assert.equal(app.clearBox.open, true);
  app.cancelClear.click();
  assert.equal(app.clearBox.open, false);
  app.confirmClear.click(); // a stale click after dismissal must not clear anything
  assert.deepEqual(app.reloads, []);
  assert.equal(app.input.value, "我的草稿");
  assert.equal(app.reply(), previous);
  assert.equal(app.newTopic.textContent, "取消换题");
  app.newTopic.click();
  await app.submit(app.input.value);
  assert.equal(app.requests[1].history[0].content, "工期");
  app.input.value = "另一条草稿";
  app.clearBtn.click();
  app.confirmClear.click();
  app.confirmClear.click();
  assert.deepEqual(app.reloads, [""]);
  assert.equal(app.requests.length, 2);
  assert.equal(app.storage.get("code"), "demo");
});

test("older browsers also ask before dropping an unsent draft", () => {
  const app = page();
  app.clearBox.showModal = undefined;
  app.input.value = "还没有发送";
  app.clearBtn.click();
  assert.match(app.confirmation.messages[0], /清空当前对话/);
  assert.equal(app.input.value, "还没有发送");
  assert.deepEqual(app.reloads, []);
  app.confirmation.allowed = true;
  app.clearBtn.click();
  assert.deepEqual(app.reloads, [""]);
  assert.equal(app.requests.length, 0);
});

test("if sign-in expires while the clear dialog is open, keep the pending question", async () => {
  let finish;
  const app = page(() => new Promise(resolve => { finish = resolve; }));
  const pending = app.submit("继续问工期");
  app.clearBtn.click();
  assert.ok(app.clearBox.open);
  finish(new Response(null, { status: 401 }));
  await pending;
  assert.equal(app.clearBox.open, false);
  assert.equal(app.gate.classList.has("hidden"), false);
  assert.equal(app.input.value, "继续问工期");
  assert.deepEqual(app.reloads, []);
});

test("a new topic sends no earlier turns, then keeps only its own last three completed pairs", async () => {
  const app = page(() => stream(delta("答" + app.requests.length, "stop") + end));
  assert.equal(app.topic.hidden, true);
  await app.submit("之前的事");
  assert.equal(app.topic.hidden, false);
  await app.submit("再说说");
  assert.equal(app.requests[1].history[0].content, "之前的事");
  const earlier = app.reply();
  app.input.value = "租房押金";
  app.newTopic.click();
  assert.equal(app.input.value, "租房押金");
  assert.equal(app.requests.length, 2);
  assert.equal(app.newTopic.textContent, "取消换题");
  await app.submit(app.input.value);
  assert.equal(app.newTopic.textContent, "换个话题");
  assert.deepEqual(app.requests[2].history, []);
  assert.ok(app.chat.children.includes(earlier));
  const divider = dividers(app)[0];
  assert.equal(app.chat.children[app.chat.children.indexOf(divider) + 1].innerHTML, "租房押金");
  for (const q of ["怎么写", "给谁", "哪天", "再讲一下"]) await app.submit(q);
  const contents = i => app.requests[i].history.map(m => m.content);
  assert.deepEqual(contents(3), ["租房押金", "答3"]);
  assert.deepEqual(contents(6), ["怎么写", "答4", "给谁", "答5", "哪天", "答6"]);
  assert.equal(dividers(app).length, 1);
  app.newTopic.click();
  await app.submit("另一件事");
  assert.deepEqual(contents(7), []);
  assert.equal(dividers(app).length, 2);
});

test("an interrupted topic change preserves the draft and can be cancelled to resume the old conversation", async () => {
  let finish;
  const app = page(() => app.requests.length === 2 ?
    new Promise(resolve => { finish = resolve; }) : stream(ok));
  await app.submit("工期");
  app.newTopic.click();
  await app.submit("  ");
  assert.equal(app.requests.length, 1);
  const pending = app.submit("另一个问题");
  assert.equal(app.newTopic.disabled, true);
  assert.deepEqual(app.requests[1].history, []);
  app.input.value = "等一下，还是想问工期";
  finish(stream(delta("不完整")));
  await pending;
  assert.equal(app.newTopic.disabled, false);
  assert.equal(app.newTopic.textContent, "取消换题");
  assert.equal(app.input.value, "等一下，还是想问工期");
  assert.equal(dividers(app).length, 0);
  app.newTopic.click();
  await app.submit(app.input.value);
  assert.deepEqual(app.requests[2].history, [
    { role: "user", content: "工期" }, { role: "assistant", content: "收到。" },
  ]);
});

test("signing back in preserves a pending switch but never resends a question", async () => {
  const app = page(() => app.requests.length === 2 ? new Response(null, { status: 401 }) : stream(ok));
  await app.submit("工期");
  app.newTopic.click();
  await app.submit("押金");
  assert.equal(dividers(app).length, 0);
  app.codeInput.value = "renewed";
  app.codeBtn.click();
  assert.equal(app.requests.length, 2);
  assert.equal(app.input.value, "押金");
  await app.submit(app.input.value);
  assert.deepEqual(app.requests[2], { question: "押金", code: "renewed", history: [] });
  assert.equal(dividers(app).length, 1);
});

test("a fresh topic opens a blank reader unless a new question is already drafted", async () => {
  const app = page(() => stream(ok));
  await app.submit("工期");
  app.newTopic.click();
  await app.openBook.onclick();
  const field = app.lookup.children.find(el => el.className === "book-form").children[0];
  assert.equal(field.value, "");
  app.lookupBox.close();
  app.input.value = "押金";
  await app.openBook.onclick();
  assert.equal(field.value, "押金");
  app.lookupBox.close();
  await app.submit(app.input.value);
  assert.deepEqual(app.requests[1].history, []);
});

test("an omitted data year appears in the finished bubble without changing history or fetching again", async () => {
  const raw = "当地登记了 120 万对。（第 8 节第 6 条）";
  const line = "2021 年当地登记了 120 万对。";
  let pipe;
  const app = page(() => app.requests.length === 1 ? new Response(new ReadableStream({
    start(controller) { pipe = controller; },
  }), { headers: {
    "X-Book-Version": "abc1234 2026-12-20",
    "X-Sources": encodeURIComponent(JSON.stringify([{ label: "第 8 节第 6 条", title: "登记统计",
      url: "https://github.com/eternity4719/HowToLiveBetter/blob/abc1234/book/08-test.md",
      hints: [{ line }] }])),
  } }) : stream(ok));
  const done = app.submit("登记多少？");
  pipe.enqueue(Buffer.from(delta(raw, "stop")));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.reply().children.length, 0);
  pipe.enqueue(Buffer.from(end + "\n\n"));
  await done;
  await new Promise(resolve => setImmediate(resolve)); // optional module renders independently
  const bubble = app.reply();
  assert.equal(bubble.innerHTML, "<p>" + raw + "</p>");
  assert.equal(bubble.children.length, 1);
  assert.equal(bubble.children[0].className, "answer-note");
  assert.equal(bubble.children[0].textContent, "原书数据　" + line);
  assert.equal(app.requests.length, 1);
  await app.submit("下一个问题");
  assert.deepEqual(app.requests[1].history, [
    { role: "user", content: "登记多少？" }, { role: "assistant", content: raw },
  ]);
  assert.equal(app.reply().children.length, 0);
});

test("incomplete replies never request a note and a missing note module leaves working sources", async () => {
  let calls = 0;
  const failed = page(() => stream(delta("被截断。第1节第1条", "length") + end), globalThis,
    async () => ({ answerNotes() { calls++; return ["should not appear"]; } }));
  await failed.submit("中断");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 0);
  assert.equal(failed.reply().role, "alert");

  const answered = page(() => stream(ok), globalThis, async () => { throw Error("Not available"); });
  await answered.submit("正常");
  assert.equal(answered.reply().innerHTML, "<p>收到。</p>");
  assert.equal(answered.reply().children.length, 0);
  assert.match(answered.chat.children.at(-1).textContent, /第 1 节第 1 条/);
  assert.equal(answered.requests.length, 1);
});

test("the source card still opens when the inline citation module fails to load", async t => {
  const version = "9c131a5 2026-12-20";
  const source = { label: "第 4 节第 4 条", title: "估算工期",
    url: "https://github.com/eternity4719/HowToLiveBetter/blob/9c131a5/book/04-test.md" };
  const entry = { ...source, id: "4-4", human: "原文内容", grade: "B", note: "", dispute: false, todo: false };
  const lookup = t.mock.method(globalThis, "fetch", async () => Response.json({
    version, reference: { section: "4", number: "4" }, results: [entry], keywordIds: [],
  }, { headers: { "X-Book-Version": version } }));
  const app = page(() => new Response(delta(source.label, "stop") + end, { headers: {
    ...headers, "X-Book-Version": version, "X-Sources": encodeURIComponent(JSON.stringify([source])),
  } }));
  await app.submit("问题");
  const panel = app.chat.children.at(-1).children[0];
  const card = panel.children.find(node => node.className === "passage");
  app.newTopic.click();
  await app.submit("换个问题");
  assert.deepEqual(app.requests[1].history, []);
  globalThis.document = { createElement: element };
  card.open = true;
  try { await card.toggle(); } finally { delete globalThis.document; }
  assert.match(card.textContent, /原文内容/);
  assert.equal(lookup.mock.callCount(), 1);
  const [url, init] = lookup.mock.calls[0].arguments;
  assert.equal(url, "/api/search");
  assert.deepEqual(JSON.parse(init.body), { question: source.label, code: "demo" });
});

test("a late 401 cannot erase the replacement code saved by another tab", async () => {
  let finish;
  const app = page(() => new Promise(resolve => { finish = resolve; }));
  const pending = app.submit("问题");
  app.storage.set("code", "other-tab");
  finish(new Response(null, { status: 401 }));
  await pending;
  assert.equal(app.storage.get("code"), "other-tab");
  assert.equal(app.gate.classList.has("hidden"), false);
  assert.equal(app.input.value, "问题");
  assert.equal(app.requests.length, 1);
});

test("a split Chinese reply renders progressively, accepts usage and commits only at [DONE]", async () => {
  let controller;
  const body = new ReadableStream({ start(c) { controller = c; } });
  const app = page(() => app.requests.length === 1 ? stream(body) : stream(ok));
  const pending = app.submit("问题");
  const bytes = Buffer.from(": keepalive\r\n\r\n" + frame({ choices: [{ delta: { role: "assistant" } }] }) +
    delta("半句").replaceAll("\n", "\r\n"));
  const cut = bytes.indexOf("半") + 1;
  controller.enqueue(bytes.subarray(0, cut));
  controller.enqueue(bytes.subarray(cut));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.send.disabled, true);
  assert.equal(app.reply().innerHTML, "<p>半句</p>");
  await app.submit("还在输入");
  assert.equal(app.requests.length, 1);
  controller.enqueue(Buffer.from(delta("<补全>", "stop") + frame({ choices: [], usage: { total_tokens: 10 } }) + end + "\n\n"));
  await pending; // The connection deliberately stays open.
  assert.equal(app.send.disabled, false);
  assert.equal(app.input.value, "还在输入");
  assert.equal(app.reply().innerHTML, "<p>半句&lt;补全&gt;</p>");
  assert.match(app.chat.children.at(-1).textContent, /第 1 节第 1 条/);
  assert.match(app.ver.textContent, /9c131a5/);
  await app.submit("再问");
  assert.deepEqual(app.requests[1].history, [
    { role: "user", content: "问题" }, { role: "assistant", content: "半句<补全>" },
  ]);
});

test("short answers preserve initial numbers and inline citations across stream chunks", async () => {
  const text = "120、119\n3、5、7\n2026、2027\n1.5 天\nhttps://example.invalid，见第 1 节第 1 条。";
  const app = page(() => stream(delta(text.slice(0, -5)) + delta(text.slice(-5), "stop") + end));
  await app.submit("原文写的是什么？");
  const answer = app.reply().innerHTML;
  assert.ok(answer.startsWith("<p>120、119</p><p>3、5、7</p><p>2026、2027</p><p>1.5 天</p>"));
  assert.ok(answer.endsWith("</a>，见第 1 节第 1 条。</p>"));
  assert.match(app.chat.children.at(-1).textContent, /回答提到的原文 · 1/);
  await app.submit("再问");
  assert.equal(app.requests[1].history[1].content, text);
});

test("book cautions are visible on the collapsed card even without the inline module", async () => {
  const list = JSON.parse(decodeURIComponent(headers["X-Sources"]));
  const show = async flag => {
    const meta = encodeURIComponent(JSON.stringify([{ ...list[0], ...flag }]));
    const app = page(() => new Response(delta("见第 1 节第 1 条。", "stop") + end,
      { headers: { ...headers, "X-Sources": meta } }));
    await app.submit("试试看");
    const panel = app.chat.children.at(-1).children[0];
    const card = panel.children.find(node => node.className === "passage");
    return card.children[0].textContent;
  };
  assert.match(await show({ dispute: true }), /第 1 节第 1 条 · 有争议/);
  assert.match(await show({ todo: true }), /第 1 节第 1 条 · 待核实/);
  assert.match(await show({ openingYear: "2024" }), /第 1 节第 1 条 · 原文提到 2024 年/);
  assert.doesNotMatch(await show({}), /有争议|待核实/);
});

test("ordinary ordered steps still render as a list", async () => {
  const app = page(() => stream(delta("1、先看\n2. 再选\n3) 核对", "stop") + end));
  await app.submit("分几步？");
  assert.equal(app.reply().innerHTML, "<ol><li>先看</li><li>再选</li><li>核对</li></ol>");
});

test("a plain statement of insufficient evidence is complete without an invented source", async () => {
  const text = "这次查到的内容无法说明你家的实际开销。";
  const app = page(() => stream(delta(text, "stop") + end));
  await app.submit("我家实际付了多少？");
  assert.equal(app.reply().innerHTML, "<p>" + text + "</p>");
  assert.match(app.chat.children.at(-1).textContent, /回答未标注条目编号/);
  await app.submit("继续");
  assert.equal(app.requests[1].history[1].content, text);
});

test("legacy streams may end without a finish reason or final newline, even with broken source metadata", async () => {
  const app = page(() => new Response(delta("旧版") + end, { headers: { ...headers, "X-Sources": "%" } }));
  await app.submit("问题");
  assert.equal(app.reply().innerHTML, "<p>旧版</p>");
  assert.match(app.chat.children.at(-1).textContent, /没有收到完整的来源列表/);
  await app.submit("再问");
  assert.equal(app.requests[1].history[1].content, "旧版");
});

test("unfinished or malformed replies never get sources or enter the next turn", async t => {
  const partial = delta("不完整");
  const bad = [
    ["missing [DONE]", delta("不完整", "stop")],
    ["abrupt EOF", partial],
    ["length", delta("不完整", "length") + end, /太长/],
    ["filtered", delta("不完整", "content_filter") + end, /换个问法/],
    ["provider", partial + frame({ error: { message: secret } }) + end],
    ["malformed", partial + "data: {" + secret + "\n\n" + end],
    ["malformed choice", partial + frame({ choices: [{ delta: secret }] }) + end],
    ["bad content", partial + delta({ text: secret }) + end],
    ["multiple choices", partial + frame({ choices: [{ delta: {} }, { delta: {} }] }) + end],
    ["tool call", partial + frame({ choices: [{ delta: { tool_calls: [{}] } }] }) + end],
    ["refusal", partial + frame({ choices: [{ delta: { refusal: secret } }] }) + end],
    ["mismatched response", frame({ id: "a", choices: [{ delta: { content: "开始" } }] }) +
      frame({ id: "b", choices: [{ delta: { content: "另一个" } }] }) + end],
    ["invalid surrogate", delta("\ud800", "stop") + end],
    ["invalid UTF-8", Buffer.concat([Buffer.from(partial), Buffer.from([0xff]), Buffer.from(end)])],
    ["incomplete UTF-8 at EOF", Buffer.concat([Buffer.from(partial), Buffer.from([0xe4])])],
    ["content after stop", delta("不完整", "stop") + ok],
    ["empty", delta("  ") + end, /没有收到回答/],
    ["read failed", new ReadableStream({ start(c) { c.error(new Error(secret)); } })],
  ];
  for (const [name, body, notice = /没收全/] of bad) {
    await t.test(name, async () => {
      const app = page(() => stream(app.requests.length === 2 ? body : ok));
      await app.submit("正常");
      const before = app.chat.children.length;
      await app.submit("失败");
      assert.equal(app.chat.children.length, before + 2);
      assert.equal(app.reply().role, "alert");
      assert.match(app.reply().textContent, notice);
      assert.doesNotMatch(app.reply().textContent, /不完整|DO_NOT_DISPLAY/);
      assert.equal(app.send.disabled, false);
      assert.equal(app.input.value, "失败");
      await app.submit("下一个");
      assert.deepEqual(app.requests[2].history, [
        { role: "user", content: "正常" }, { role: "assistant", content: "收到。" },
      ]);
    });
  }
});

test("interrupted streaming preserves the user's new draft and hides transport details", async () => {
  let controller;
  const app = page(() => stream(new ReadableStream({ start(c) { controller = c; } })));
  const first = app.submit("问题");
  await new Promise(resolve => setImmediate(resolve));
  app.input.value = "新草稿";
  controller.error(new Error(secret));
  await first;
  assert.equal(app.input.value, "新草稿");
  assert.match(app.reply().textContent, /没收全/);
  assert.ok(!app.reply().textContent.includes(secret));
});

// Expire only the current idle timer without a real two-minute wait.
function idleClock() {
  let current;
  return {
    setTimeout(fn, ms) {
      assert.equal(ms, 120_000);
      assert.equal(current, undefined);
      return current = fn;
    },
    clearTimeout(id) { if (id === current) current = undefined; },
    get pending() { return current; },
    expire() {
      assert.equal(typeof current, "function");
      const fn = current;
      current = undefined;
      fn();
    },
  };
}

test("a request stalled before headers unlocks the form without sending twice", async () => {
  const clock = idleClock();
  const app = page((url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(new Error(secret)), { once: true });
  }), clock);
  const pending = app.submit("等不到回应");
  clock.expire();
  await pending;
  assert.equal(app.send.disabled, false);
  assert.equal(app.input.value, "等不到回应");
  assert.equal(app.reply().textContent, "等待回答超时，请重新发送问题。用这个问题查原文");
  assert.equal(app.requests.length, 1);
  assert.equal(clock.pending, undefined);
});

test("a stalled stream discards partial text, keeps a new draft and ignores keepalives", async () => {
  const clock = idleClock();
  let controller;
  const app = page((url, { signal }) => app.requests.length === 2 ?
    stream(new ReadableStream({ start(c) {
      controller = c;
      signal.addEventListener("abort", () => c.error(new Error(secret)), { once: true });
    } })) : stream(ok), clock);
  await app.submit("上一问");
  const pending = app.submit("卡住了");
  controller.enqueue(Buffer.from(delta("还没有答完")));
  await new Promise(resolve => setImmediate(resolve));
  const last = clock.pending;
  controller.enqueue(Buffer.from(": keepalive\n\n" + delta(" ")));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(clock.pending, last);
  app.input.value = "下一问";
  clock.expire();
  await pending;
  assert.equal(app.send.disabled, false);
  assert.equal(app.reply().textContent, "等待回答超时，请重新发送问题。用这个问题查原文");
  assert.equal(app.input.value, "下一问");
  assert.equal(app.requests.length, 2);
  await app.submit(app.input.value);
  assert.deepEqual(app.requests[2].history, [
    { role: "user", content: "上一问" }, { role: "assistant", content: "收到。" },
  ]);
  assert.equal(clock.pending, undefined);
});

test("headers and visible progress renew the timeout and completion cancels it", async () => {
  const clock = idleClock();
  let controller;
  const app = page(() => stream(new ReadableStream({ start(c) { controller = c; } })), clock);
  const pending = app.submit("慢慢回答");
  let previous = clock.pending;
  for (const part of ["", "收到", "了。"]) {
    if (part) controller.enqueue(Buffer.from(delta(part)));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(typeof clock.pending, "function");
    assert.notEqual(clock.pending, previous);
    previous = clock.pending;
  }
  controller.enqueue(Buffer.from(end + "\n\n"));
  await pending;
  assert.equal(app.reply().innerHTML, "<p>收到了。</p>");
  assert.equal(app.requests.length, 1);
  assert.equal(clock.pending, undefined);
});

test("a restored multiline question is resized, and confirming Chinese text never submits the code", async () => {
  const app = page(async () => new Response(null, { status: 401 }));
  app.input.scrollHeight = 112;
  const draft = "这是一段跨行的问题\n我还想继续输入。";
  await app.submit(draft);
  assert.equal(app.input.value, draft);
  assert.equal(app.input.style.height, "114px");
  app.input.scrollHeight = 208;
  app.input.input();
  assert.equal(app.input.style.height, "140px");
  app.codeInput.value = "new";
  app.codeInput.keydown({ key: "Enter", isComposing: true });
  assert.equal(app.gate.classList.has("hidden"), false);
  app.codeInput.keydown({ key: "Enter", isComposing: false, preventDefault() {} });
  assert.equal(app.storage.get("code"), "new");
  assert.equal(app.requests.length, 1);
});

for (const stage of ["editing", "signing in", "signed in"]) {
  test("a late chat rejection preserves the reader while " + stage, async t => {
    const denied = () => new Response(null, { status: 401 });
    const lookup = t.mock.method(globalThis, "fetch", async () => denied());
    let complete;
    const app = page(() => new Promise(resolve => { complete = resolve; }), { setTimeout() {}, clearTimeout() {} });
    const chat = app.submit("聊天中的问题");
    app.input.value = "下一轮的草稿";
    await app.openBook.onclick();
    assert.equal(app.lookupBox.open, true);
    const form = app.lookup.children.find(el => el.className === "book-form");
    const field = form.children[0];
    field.value = "查书的另一句话";
    const signIn = () => {
      app.codeInput.value = "renewed";
      app.codeBtn.onclick();
    };
    if (stage !== "editing") {
      await form.onsubmit({ preventDefault() {} });
      assert.equal(app.lookupBox.open, false);
      assert.equal(app.gate.classList.has("hidden"), false);
      if (stage === "signed in") signIn();
      else app.codeInput.value = "ren";
    }
    complete(denied());
    await chat;
    if (stage === "signing in") assert.equal(app.codeInput.value, "ren");
    if (stage !== "signed in") signIn();
    assert.equal(app.storage.get("code"), "renewed");
    assert.equal(app.lookupBox.open, true);
    assert.equal(field.value, "查书的另一句话");
    assert.equal(app.input.value, "下一轮的草稿");
    assert.equal(app.gate.classList.has("hidden"), true);
    assert.equal(app.requests.length, 1);
    assert.equal(lookup.mock.callCount(), stage === "editing" ? 0 : 1);
    if (stage === "signed in") assert.doesNotMatch(app.reply().textContent, /请重新输入口令/);
  });
}

test("a rejected code can be replaced, and a provider error never exposes its body", async t => {
  const requestBodies = [];
  const handler = (url, init) => onRequestPost({
    request: new Request("https://example.invalid" + url, init),
    env: { ACCESS_CODE: "new", DEEPSEEK_API_KEY: "unused", RETRIEVAL_MODE: "bm25",
      ASSETS: { fetch: async url => url.pathname === "/entries.json" ?
        Response.json({ entries: [{ title: "问题", id: "1-1", sec: 1, num: 1, file: "1.md" }] }) :
        new Response(null, { status: 404 }) } },
  });
  const stub = t.mock.method(globalThis, "fetch", async () => new Response(secret, { status: 401 }));
  const app = page(async (url, init) => {
    const res = await handler(url, init);
    requestBodies.push([res.status, await res.clone().text()]);
    return res;
  });
  await app.submit("问题");
  assert.equal(stub.mock.callCount(), 0);
  assert.equal(app.storage.has("code"), false);
  assert.equal(app.gate.classList.has("hidden"), false);
  assert.match(app.codeHint.textContent, /口令不对/);
  app.codeInput.value = "new";
  app.codeBtn.onclick();
  assert.equal(app.gate.classList.has("hidden"), true);
  await app.submit(app.input.value);
  assert.equal(stub.mock.callCount(), 1);
  assert.deepEqual(requestBodies.map(([status]) => status), [401, 502]);
  assert.ok(!JSON.stringify(requestBodies).includes(secret));
  assert.equal(app.requests[1].code, "new");
  assert.deepEqual(app.requests[1].history, []);
  assert.match(app.reply().textContent, /稍后再试/);
  assert.equal(app.storage.get("code"), "new");
  stub.mock.mockImplementation(async () => { throw new Error(secret); });
  await app.submit("再试");
  assert.equal(requestBodies[2][0], 502);
  assert.ok(!requestBodies[2][1].includes(secret));
  assert.equal(stub.mock.callCount(), 2);
  await app.submit("字".repeat(501));
  assert.match(app.reply().textContent, /500 字/);
  assert.equal(stub.mock.callCount(), 2);
});
