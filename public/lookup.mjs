// A reader is separate from a chat turn. No question history or local storage.
import { appendChapter, chapterUrl, tag } from "./sources.mjs";
import { referenceFor } from "./reference.mjs";

export class InvalidCode extends Error {}

export async function requestSearch(question, signal, code) {
  const response = await fetch("/api/search", {
    method: "POST", signal, redirect: "error", credentials: "omit", cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, code }),
  });
  if (response.status === 401) throw new InvalidCode();
  if (!response.ok) throw new Error();
  const data = await response.json();
  if (!data?.version || response.headers.get("X-Book-Version") !== data.version) throw new Error();
  return data;
}

export function checkResults(data, question) {
  const { version, results, keywordIds, reference } = data;
  if (typeof version !== "string" || !version.trim() || !Array.isArray(results) || results.length > 15 ||
      !Array.isArray(keywordIds) || keywordIds.length > 3 || new Set(keywordIds).size !== keywordIds.length) {
    throw new Error();
  }
  const byId = new Map();
  for (const e of results) {
    if (typeof e?.id !== "string" || !/^[1-9]\d*-[1-9]\d*$/.test(e.id) || byId.has(e.id)) throw new Error();
    const [sec, num] = e.id.split("-");
    if (e.label !== "第 " + sec + " 节第 " + num + " 条" ||
        ![e.title, e.human].every(t => typeof t === "string" && t.trim()) ||
        ![e.grade, e.note].every(t => typeof t === "string") ||
        ![e.dispute, e.todo].every(t => typeof t === "boolean")) throw new Error();
    byId.set(e.id, { ...e, url: chapterUrl(e.url, version, e.id) });
  }
  if (keywordIds.some(id => !byId.has(id)) ||
      results.slice(12).some(e => !keywordIds.includes(e.id))) throw new Error();
  // Never label a normal ranked hit, a different number or a prior response
  // as the entry the reader asked to open.
  if (reference !== undefined) {
    const part = s => typeof s === "string" && /^(0|[1-9]\d{0,5})$/.test(s);
    if (!reference || !part(reference.number) ||
        (reference.section !== null && !part(reference.section)) ||
        keywordIds.length || results.length > 1 ||
        (results.length && results[0].id !== reference.section + "-" + reference.number)) throw new Error();
  }
  if (question !== undefined) {
    const asked = referenceFor(question);
    if (asked?.section !== reference?.section || asked?.number !== reference?.number) throw new Error();
  }
  return { results: [...byId.values()], keywords: keywordIds.map(id => byId.get(id)), reference };
}

function button(label, className) {
  const control = tag("button", label, className);
  control.type = "button";
  return control;
}

function passage(entry) {
  const card = tag("details", "", "book-card");
  const toggle = tag("summary");
  const meta = tag("span", entry.label, "book-label");
  if (entry.dispute) meta.append(tag("span", "有争议", "book-flag"));
  if (entry.todo) meta.append(tag("span", "待核实", "book-flag"));
  toggle.append(meta, tag("strong", entry.title));
  const text = tag("div", "", "book-passage");
  text.append(tag("p", entry.human));
  if (entry.grade) text.append(tag("p", "原书证据等级　" + entry.grade, "book-small"));
  if (entry.note) {
    const note = tag("details", "", "book-note");
    note.append(tag("summary", "原书备注"), tag("p", entry.note));
    text.append(note);
  }
  appendChapter(text, entry);
  card.append(toggle, text);
  return card;
}

const examples = [
  ["估算工期", "我每回都跟老板说三天能做完，结果一周还交不了，下次怎么报时间？"],
  ["核实来电", "接到电话说我们店漏报了，要把差额汇到短信里的户头，怎么核实对方身份？"],
  ["求职维权", "面试都过了，对方一听我要坐轮椅就说岗位取消了，我要是追究这件事得考虑哪些成本？"],
  ["回绝推销", "妈妈听到推销员说今天不买就没优惠，容易当场付款，教她哪句话可以先脱身？"],
];

export function mountLookup(root, { lookup, close, offline = false, onUnauthorized }) {
  const mast = tag("div", "", "book-mast");
  mast.append(tag("span", "生活顾问", "book-brand"));
  if (close) {
    const back = button("返回对话", "book-back");
    back.onclick = close;
    mast.append(back);
  } else if (offline) {
    mast.append(tag("span", "离线版", "book-offline"));
  }
  const title = tag("h2", "查原文");
  const hint = tag("p", offline ? "在这台设备上查书，搜索内容不会上传。" :
    "搜索内容只发到本站，不调用回答模型。", "book-subtitle");
  const form = tag("form", "", "book-form");
  form.setAttribute("role", "search");
  const input = tag("input");
  input.type = "search";
  input.placeholder = "关键词、问题或编号";
  input.autocomplete = "off";
  input.setAttribute("aria-label", "查书内容");
  input.setAttribute("enterkeyhint", "search");
  const submit = button("查找", "book-go");
  submit.type = "submit";
  form.append(input, submit);
  const status = tag("p", "", "book-status");
  status.setAttribute("role", "status");
  const choices = tag("div", "", "book-orders");
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-label", "查看检索结果");
  const all = button("全部结果"), byWord = button("关键词匹配");
  choices.append(all, byWord);
  const list = tag("div", "", "book-list");
  const suggestions = tag("div", "", "book-examples");
  const byNumber = button("", "book-by-number");
  byNumber.append(tag("span", "按编号查原文"), tag("span", "试试 4-4"));
  byNumber.onclick = () => { input.value = "4-4"; form.requestSubmit(); };
  suggestions.append(byNumber);
  suggestions.append(tag("h3", "试试这些问题"));
  for (const [name, text] of examples) {
    const option = button("", "book-example");
    option.append(tag("span", name), tag("span", text));
    option.onclick = () => { input.value = text; form.requestSubmit(); };
    suggestions.append(option);
  }
  const credit = tag("p", "摘自《高性价比人生指南》。原书内容仅供参考，重要事项请核实。", "book-credit");
  root.replaceChildren(mast, title, hint, form, choices, status, suggestions, list, credit);
  let active, current;
  function show(keywordOnly) {
    if (current.reference) {
      const { section, number } = current.reference;
      if (section === null) {
        status.textContent = "请补上节号。例如，输入 4-4 可以查看第 4 节第 4 条。";
      } else if (!current.results.length) {
        status.textContent = "本版没有第 " + section + " 节第 " + number + " 条。请核对编号或换用关键词。";
      } else {
        const card = passage(current.results[0]);
        card.open = true;
        list.replaceChildren(card);
        status.textContent = "已按条目编号打开原文。";
      }
      return;
    }
    all.setAttribute("aria-pressed", String(!keywordOnly));
    byWord.setAttribute("aria-pressed", String(keywordOnly));
    const rows = keywordOnly ? current.keywords : current.results;
    status.textContent = !rows.length ? "没找到相关条目，试试换成两三个关键词。" :
      keywordOnly ? "按关键词排在最前的 " + rows.length + " 条" : "可能相关的原文 · " + rows.length + " 条";
    list.replaceChildren(...rows.map(passage));
  }
  all.onclick = () => { if (current) show(false); };
  byWord.onclick = () => { if (current) show(true); };
  function reset() {
    active?.abort();
    active = current = undefined;
    submit.disabled = false;
    choices.hidden = true;
    suggestions.hidden = false;
    status.textContent = "";
    list.replaceChildren();
  }
  input.addEventListener("input", reset);
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    reset();
    const q = input.value.trim();
    if (!q || q.length > 500) {
      status.textContent = q ? "请把搜索内容缩短到 500 字以内。" : "请输入关键词或一句话。";
      input.focus();
      return;
    }
    const request = new AbortController();
    active = request;
    submit.disabled = true;
    suggestions.hidden = true;
    status.textContent = "正在查书…";
    const timer = setTimeout(() => request.abort(), 15_000);
    try {
      const data = await lookup(q, request.signal);
      if (active !== request) return;
      if (request.signal.aborted) throw new Error();
      current = checkResults(data, q);
      choices.hidden = !current.keywords.length || current.results.length === current.keywords.length &&
        current.results.every((entry, i) => entry.id === current.keywords[i].id);
      show(false);
      input.blur();
    } catch (error) {
      if (active !== request) return;
      if (error instanceof InvalidCode && onUnauthorized) return onUnauthorized(q);
      status.textContent = request.signal.aborted ? "查书超时，请再试一次。" : "暂时无法查书，请稍后再试。";
    } finally {
      clearTimeout(timer);
      if (active === request) {
        active = undefined;
        submit.disabled = false;
      }
    }
  };
  reset();
  return {
    get draft() { return input.value; },
    prepare(question = "") { reset(); input.value = question; },
    search() { form.requestSubmit(); },
    reset() { reset(); input.value = ""; },
  };
}
