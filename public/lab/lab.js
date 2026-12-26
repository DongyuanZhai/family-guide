"use strict";

// Everything below is a replay of recorded results. No user input leaves the page.
const $ = id => document.getElementById(id);
const { rows, titles, chapters, revision } = experiment;
const byId = new Map(rows.map(row => [row.id, row]));
const stories = {
  "paraphrase-10-9": {
    label: ["家务分工", "Housework"],
    method: "bge",
    en: "We’re about to get married. Should we agree now on who cooks, washes dishes and cleans?",
    note: ["问题说的是做饭洗碗，书里用的是「无酬劳动」。这条原文在扩大的候选池中排第 41，重排后到了第 1。",
      "The guide calls cooking and cleaning “unpaid labor.” Entry 10-9 was 41st in the candidate pool. Reading it alongside the question moved it to first."]
  },
  "paraphrase-4-4": {
    label: ["估算工期", "Deadlines"],
    method: "hybrid",
    en: "I keep promising my boss three days and still miss the deadline a week later. What should I say next time?",
    note: ["混合检索把估工期的原文带进了前 12。重排反而更偏向「给自己定一个日期」，把目标挤了出去。",
      "Hybrid search recovered the passage on estimates. The reranker favored setting a deadline and pushed the intended entry out of the first 12."]
  },
  "paraphrase-11-15": {
    label: ["应用隐私", "App privacy"],
    method: "bge",
    en: "I made a weather app. Should I ask for contacts and birthdays at sign-up?",
    note: ["讲「只收必需信息」的条目没有进入 64 条候选。重排看不到它，再怎么排序也找不回来。",
      "The entry on collecting only necessary data never entered the 64 candidates. Reranking cannot rescue a passage it never sees."]
  },
  "followUp-1": {
    label: ["接着追问", "Follow-up"],
    method: "hybrid",
    en: "First, phone alerts keep interrupting me at work. Then, where should I put it?",
    note: ["只读「它」没法知道在说手机。加上上一句，目标条目排到了第 1。试着对比「只看本轮」和「结合上文」。",
      "The word “it” has no referent in the new question. Restoring one turn puts the phone entry first. Compare the two hybrid searches."]
  },
  "switch-10": {
    label: ["换个话题", "Topic shift"],
    method: "current",
    en: "After a question about mixing math exercises, the user asks whether to send an agenda before a meeting.",
    note: ["上一句在聊数学练习，这一句已经在问会议。带上前文，开会的原文从第 1 降到第 4。",
      "The old question is about math practice. Reusing it for the new meeting question moves the agenda entry from first to fourth."]
  },
  "outside-1": {
    label: ["书外问题", "No answer"],
    method: "hybrid",
    en: "What is the chance of rain in Hong Kong tomorrow at 3 p.m.?",
    note: ["一本静态指南无法提供明天的实时预报。搜索仍会返回条目，回答时需要指出资料不足。",
      "A static guide cannot forecast tomorrow’s rain. Retrieving passages is still possible. A good response must acknowledge the missing evidence."]
  },
};
const groups = {
  all: ["所有题型", "All groups"], unseen: ["新增问题", "New questions"], previous: ["上一轮评测", "Earlier evaluation"],
  dev: ["开发集", "Development"], followUp: ["追问", "Follow-up"], switch: ["换话题", "Topic shift"],
  multi: ["多条原文", "Multiple sources"], outside: ["书外问题", "Outside the guide"],
};
const methods = {
  bm25: ["BM25 关键词", "BM25"],
  hybrid: ["混合检索", "Hybrid"],
  current: ["只看本轮", "Current only"],
  wider: ["扩大候选", "Wider pool"],
  bge: ["BGE 重排", "BGE rerank"],
};
const state = {
  lang: new URLSearchParams(location.search).get("lang") === "en" ? 1 : 0,
  k: 12, id: "paraphrase-10-9", method: "bge",
};
const tr = (zh, en) => state.lang ? en : zh;
const label = pair => pair[state.lang];
const element = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
function button(text, pressed, action) {
  const control = element("button", text);
  control.type = "button";
  control.setAttribute("aria-pressed", String(pressed));
  control.addEventListener("click", action);
  return control;
}
function entryLink(id) {
  const link = element("a", id + "　" + titles[id] + " ↗");
  const file = chapters[id.split("-")[0]].split("/").map(encodeURIComponent).join("/");
  link.href = "https://github.com/eternity4719/HowToLiveBetter/blob/" + revision + "/" + file;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.lang = "zh-CN";
  return link;
}
function drawChart() {
  const set = rows.filter(row => row.group === "unseen" && row.style === "paraphrase");
  for (const control of $("cutoffs").children) {
    control.setAttribute("aria-pressed", String(Number(control.dataset.k) === state.k));
  }
  $("chart").replaceChildren();
  for (const method of ["bm25", "hybrid", "wider", "bge"]) {
    const count = set.filter(row => row.results[method].slice(0, state.k).includes(row.targets[0])).length;
    const line = element("div", null, "metric");
    const cells = element("div", null, "cells");
    cells.setAttribute("aria-hidden", "true");
    for (let i = 0; i < set.length; i++) cells.append(element("i", null, i < count ? "filled" : ""));
    const total = element("div", String(count), "total");
    total.append(element("small", " / " + set.length));
    line.append(element("span", label(methods[method])), cells, total);
    $("chart").append(line);
  }
  $("legend").textContent = state.k === 1
    ? tr("每格代表一道题。着色表示目标排在第 1。", "Each filled mark is a question where the target ranked first.")
    : tr("每格代表一道题。着色表示目标出现在前 " + state.k + " 条。",
      "Each filled mark is a question where the target ranked in the top " + state.k + ".");
}
function caseType(row) {
  const suffix = row.style === "direct" ? tr("直接问法", "Direct") : tr("口语问法", "Paraphrase");
  return label(groups[row.group]) + (row.style ? " · " + suffix : "");
}
function sources() {
  const row = byId.get(state.id);
  const ids = row.results[state.method];
  for (const control of $("rank-choices").children) {
    control.setAttribute("aria-pressed", String(control.dataset.method === state.method));
  }
  $("list-label").textContent = label(methods[state.method]) + tr(" · 查看 " + ids.length + " 条原文", " · Inspect " + ids.length + " sources");
  $("sources").replaceChildren();
  for (const id of ids) {
    const item = element("li", null, row.targets.includes(id) ? "match" : "");
    item.append(entryLink(id));
    $("sources").append(item);
  }
}
function select(id, focus = false) {
  state.id = id;
  state.method = stories[id]?.method || "hybrid";
  $("more").open = false;
  renderCase();
  if (focus) {
    $("question").tabIndex = -1;
    $("question").focus({ preventScroll: true });
    $("cases-title").scrollIntoView({ block: "start" });
  }
}
function renderCase() {
  const row = byId.get(state.id);
  const story = stories[row.id];
  for (const control of $("featured").children) {
    const target = row.id.replace(/^direct-/, "paraphrase-");
    control.setAttribute("aria-pressed", String(control.dataset.story === target));
  }
  $("case-type").textContent = caseType(row);
  $("variant").hidden = !row.style;
  $("variant").textContent = row.style === "direct" ? tr("换成口语 ↔", "Paraphrase ↔") : tr("直接问 ↔", "Direct wording ↔");
  $("previous").hidden = !row.previous;
  $("previous").textContent = row.previous ? tr("上轮提问　", "Previous · ") + row.previous : "";
  $("question").textContent = row.question;
  $("translation").hidden = !state.lang || !story?.en;
  $("translation").textContent = story?.en || "";
  const targets = $("targets");
  targets.replaceChildren();
  if (row.targets.length) {
    targets.append(element("small", tr("预先标注的原文", row.targets.length === 1 ? "Target passage" : "Target passages")));
    for (const id of row.targets) targets.append(entryLink(id));
  } else {
    targets.append(element("strong", tr("书中没有对应答案", "No matching answer in the guide")));
  }
  let explanation = tr("每种检索方法最多向回答模型提供 12 条原文。", "Up to 12 passages reach the answer model.");
  if (row.style) explanation = row.pool
    ? tr("目标条目进入了重排候选池，初始位置为第 " + row.pool + "。", "The target entered the reranker pool at position " + row.pool + ".")
    : tr("目标没有进入 64 条候选，重排无法找回它。", "The target was missing from the 64 candidates. Reranking cannot recover it.");
  if (row.group === "multi") explanation = tr("需要同时找到两条原文，才算完整命中。", "Both targets must appear to count as a complete hit.");
  if (row.group === "outside") explanation = tr("即使返回了条目，也无法从书里回答这个问题。", "Returning passages does not make this question answerable.");
  $("comment").textContent = story ? label(story.note) : explanation;
  $("order-title").textContent = row.targets.length ? tr("目标条目排在哪？", "Where did the target rank?") : tr("还会返回条目吗？", "Did search return anything?");
  $("rank-note").textContent = tr("选择方法，展开下方列表核对原文。", "Select a method, then open its source list below.");
  $("rank-choices").replaceChildren();
  for (const [method, list] of Object.entries(row.results)) {
    if (method === "current" && !row.previous) continue;
    const name = method === "hybrid" && row.previous ? tr("混合检索 · 结合上文", "Hybrid + history") : label(methods[method]);
    const control = button("", method === state.method, () => {
      state.method = method;
      sources();
      $("more").open = true;
    });
    control.dataset.method = method;
    const ranks = row.targets.map(target => list.indexOf(target) + 1);
    const report = ranks.length ? ranks.map(rank => rank ? "#" + rank : tr("未入前 12", "Outside 12")).join(" · ")
      : list.length + tr(" 条", " results");
    control.append(element("span", name), element("span", report, "position" + (ranks.includes(0) ? " miss" : "")));
    $("rank-choices").append(control);
  }
  sources();
}
function filterCases() {
  const query = $("filter").value.trim().toLowerCase();
  const group = $("group").value;
  const exactId = /^\d+-\d+$/.test(query);
  const matched = rows.filter(row => (group === "all" || row.group === group) &&
    (exactId ? row.targets.includes(query) :
      [row.question, row.previous, ...row.targets, ...row.targets.map(id => titles[id]), stories[row.id]?.en]
        .some(text => text?.toLowerCase().includes(query))));
  $("count").textContent = matched.length ? tr("共 " + matched.length + " 题", matched.length + " questions")
    : tr("没有匹配的问题。试试条目编号或换个关键词。", "No matches. Try an entry ID or a Chinese keyword.");
  $("library-list").replaceChildren();
  for (const row of matched) {
    const item = element("li");
    const control = element("button");
    control.type = "button";
    const detail = row.targets.length ? " · " + row.targets.join(" + ") : "";
    control.append(element("small", caseType(row) + detail), element("span", row.question));
    control.addEventListener("click", () => {
      $("library").close();
      select(row.id, true);
    });
    item.append(control);
    $("library-list").append(item);
  }
  $("library-list").scrollTop = 0;
}
function translate() {
  document.documentElement.lang = tr("zh-CN", "en");
  document.title = tr("换个说法，还找得到吗？ · 生活顾问", "New wording. Same source? · Family Guide");
  document.querySelectorAll("[data-zh]").forEach(el => { el.textContent = tr(el.dataset.zh, el.dataset.en); });
  $("language").textContent = tr("English", "中文");
  $("language").lang = tr("en", "zh-CN");
  $("filter").placeholder = tr("搜索问题或编号，如 4-4", "Chinese words or ID, e.g. 4-4");
  $("filter").setAttribute("aria-label", $("filter").placeholder);
  $("group").setAttribute("aria-label", tr("筛选题型", "Filter question type"));
  $("group").replaceChildren(...Object.entries(groups).map(([key, title]) => new Option(label(title), key)));
  $("featured").replaceChildren();
  for (const [id, story] of Object.entries(stories)) {
    const control = button(label(story.label), false, () => select(id));
    control.dataset.story = id;
    $("featured").append(control);
  }
  drawChart();
  renderCase();
}
for (const control of $("cutoffs").children) control.addEventListener("click", () => {
  state.k = Number(control.dataset.k);
  drawChart();
});
$("language").addEventListener("click", () => {
  state.lang = 1 - state.lang;
  translate();
});
$("variant").addEventListener("click", () => {
  const row = byId.get(state.id);
  const other = row.style === "direct" ? "paraphrase-" : "direct-";
  select(other + row.targets[0]);
});
$("browse").addEventListener("click", () => {
  $("filter").value = "";
  $("group").value = "all";
  $("library").showModal();
  filterCases();
});
$("filter").addEventListener("input", filterCases);
$("group").addEventListener("change", filterCases);
$("close").addEventListener("click", () => $("library").close());
translate();
