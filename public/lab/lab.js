"use strict";

// Only recorded results and human-readable labels are available to this page.
const $ = id => document.getElementById(id);
const { rows, titles, chapters, revision } = experiment;
const byId = new Map(rows.map(row => [row.id, row]));
const incoming = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
const featured = {
  "paraphrase-10-9": ["家务分工", "Housework"],
  "paraphrase-4-4": ["估算工期", "Deadlines"],
  "paraphrase-11-15": ["应用隐私", "Privacy"],
  "followUp-1": ["接着追问", "Follow-up"],
  "switch-10": ["换个话题", "Topic shift"],
  "outside-1": ["书外问题", "No answer"],
};
const methods = {
  bm25: ["关键词", "BM25"],
  hybrid: ["混合检索", "Hybrid"],
  bge: ["全部重排", "Full BGE"],
  guarded: ["保留前九", "Keep nine"],
  fresh: ["只看本轮", "Fresh start"],
};
const series = {
  casual: ["读者题 · 口语", "Reader set · Everyday"],
  short: ["读者题 · 短问", "Reader set · Short"],
  paraphrase: ["开发题 · 口语", "Development · Everyday"],
  direct: ["开发题 · 直接", "Development · Direct"],
  dialogue: ["开发题 · 对话和多条原文", "Dialogue & multi-source"],
};
const labels = {
  ...series, followUp: ["追问", "Follow-up"], switch: ["换题", "Topic shift"],
  multi: ["多条原文", "Multiple sources"], outside: ["书外问题", "Outside the book"],
};
const groups = Object.fromEntries(Object.keys(series).map(s => [s, rows.filter(r => r.style === s && r.targets.length)]));
const first = Object.keys(featured)[0];
const option = key => fragment.get(key) || incoming.get(key);
const state = {
  en: option("lang") === "en",
  row: byId.get(option("case")) || byId.get(first),
  method: option("method") || "guarded",
  k: [1, 3, 12].includes(Number(option("k"))) ? Number(option("k")) : 12,
  sample: Object.hasOwn(groups, option("sample")) && groups[option("sample")].length
    ? option("sample") : groups.casual.length ? "casual" : "paraphrase",
};
const tr = (zh, en) => state.en ? en : zh;
const label = pair => tr(...pair);
const questionText = row => tr(row.question, english.questions[row.id] || row.question);
const type = row => label(labels[row.style === "dialogue" ? row.group : row.style]);
const base = "https://github.com/eternity4719/HowToLiveBetter/";
const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
function button(text, pressed, onclick) {
  const node = element("button", text);
  node.type = "button";
  if (pressed !== null) node.setAttribute("aria-pressed", String(pressed));
  node.onclick = onclick;
  return node;
}
function source(id) {
  const link = element("a");
  const path = chapters[id.split("-")[0]].split("/").map(encodeURIComponent).join("/");
  link.href = base + "blob/" + revision + "/" + path;
  link.target = "_blank";
  link.rel = "noreferrer";
  return link;
}
function remember() {
  // The fragment is shareable without sending case selections or filter input to a server.
  const params = new URLSearchParams({
    lang: tr("zh", "en"), case: state.row.id, method: state.method, sample: state.sample, k: state.k,
  });
  try { history.replaceState(null, "", "#" + params); } catch { /* Some file viewers block navigation. */ }
}
function isHit(row, method, k) {
  return row.targets.length > 0 && row.targets.every(id => row.results[method].slice(0, k).includes(id));
}
function pairedId(row) {
  const other = { direct: "paraphrase", paraphrase: "direct", casual: "short", short: "casual" };
  return other[row.style] ? other[row.style] + "-" + row.targets[0] : null;
}
function rankLabel(row, method) {
  if (!row.targets.length) return tr("无目标", "N/A");
  const ranks = row.targets.map(id => row.results[method].indexOf(id) + 1);
  if (ranks.length === 1 && !ranks[0]) return tr("未入选", "Miss");
  return ranks.map(r => r || "–").join(" / ");
}

function insight(row) {
  const story = {
    "paraphrase-10-9": [
      "提问里说「做饭洗碗」，书里写的是「无酬劳动」。目标条目在扩大后的候选中排第 41，重排把它提到了第一。",
      "The question says “cooking and cleaning.” The guide says “unpaid work.” Reranking lifts passage 10-9 from candidate 41 to first place.",
    ],
    "paraphrase-4-4": [
      "全部交给 BGE 排序，估工期的原文就掉出了前 12。保留混合检索前九条后，它从第 7 移到第 10，仍可引用。",
      "Full reranking loses the passage about estimates. Keeping the top nine hybrid results moves it from 7th to 10th, still available to cite.",
    ],
    "followUp-1": [
      "单看这一句，「它」指什么并不清楚。保留上文后，提醒用户把手机放远的原文排到了第一。",
      "“It” needs the earlier question. With that context, the passage about putting the phone out of sight ranks first.",
    ],
    "switch-10": [
      "上句还在聊数学，这句已经改问开会。选「只看本轮」可以看到，原文从第 4 回到第 1。",
      "The conversation shifts from math to meetings. Choose Fresh start to see the passage move from 4th to 1st.",
    ],
  };
  if (story[row.id]) return label(story[row.id]);
  if (!row.targets.length) return tr("这道题超出书的范围。即使返回了 12 条，也不能据此作答。这类题不计入命中率。",
    "The guide does not cover this question. Returning twelve passages is no reason to answer. These cases are excluded from hit counts.");
  if (row.pool.includes(0)) return tr("至少一条目标原文没有进入 " + row.count + " 条候选，重排无法找回。",
    "At least one target never entered the " + row.count + " candidates. Reranking cannot recover a missing candidate.");
  if (row.targets.length > 1) return tr("这题要同时找到两条原文。排名按上方的条目顺序显示，短横线表示未入选。",
    "Both targets must be present. Ranks follow the order above. A dash means a missing target.");
  if (row.previous) return tr("比较「混合检索」和「只看本轮」，看上一句怎样改变结果。",
    "Compare Hybrid with Fresh start to see what changes when the previous question is removed.");
  const pos = row.pool[0];
  return tr("扩大检索后，目标在 " + row.count + " 条候选中排第 " + pos + "。切换问法，对比它的位置。",
    "The target is candidate " + pos + " of " + row.count + ". Switch the wording to compare its position.");
}
function showList() {
  const { method, row } = state;
  const hits = row.results[method];
  $("list-title").textContent = label(methods[method]) + tr(" · 查看 " + hits.length + " 条原文", " · " + hits.length + " source passages");
  $("list").replaceChildren(...hits.map(id => {
    const selected = row.targets.includes(id);
    const li = element("li", undefined, selected ? "correct" : "");
    const link = source(id);
    if (selected) link.append(document.createTextNode(tr("目标 · ", "Target · ")));
    const passage = element("span", id + "　" + titles[id] + " ↗");
    passage.lang = "zh-CN";
    link.append(passage);
    li.append(link);
    return li;
  }));
}

function excerpt(id) {
  const { human, note, dispute, todo } = experiment.excerpts[id];
  const details = element("details", undefined, "excerpt");
  const title = tr("原文节选与备注", "Chinese passage and notes");
  details.append(element("summary", title + (state.row.targets.length === 1 ? "" : " · " + id)));
  const body = element("div");
  body.lang = "zh-CN";
  if (state.en) body.append(element("strong", titles[id]));
  if (dispute || todo) body.append(element("p", [dispute && "原书标有争议", todo && "原书标有待核实"].filter(Boolean).join(" · "), "warning"));
  body.append(element("p", human), element("strong", "原书备注"), element("p", note));
  const credit = element("small", "《高性价比人生指南》 · " + id + " · " + revision.slice(0, 7));
  body.append(credit);
  details.append(body);
  return details;
}
function drawRanks() {
  const { row } = state;
  if (!Object.hasOwn(row.results, state.method)) state.method = "guarded";
  $("rank-title").textContent = row.targets.length ? tr("目标原文排第几？", "Where does the passage rank?") :
    tr("有结果，就有答案吗？", "Are these passages relevant?");
  const n = row.results.bm25.length;
  $("scope").textContent = n < 12
    ? tr("关键词只匹配到 " + n + " 条，虚线格是空位。点选一行可查看实际结果。", "BM25 found only " + n + " matches. Dashed blocks are empty slots. Pick a row to view its results.")
    : tr("点选一行可查看入选原文。候选方案先取重排前三，再按混合检索顺序补齐。", "Pick a row to see its passages. Keep nine takes the first three from BGE, then fills the list in Hybrid order.");
  const axis = element("div", undefined, "axis");
  axis.setAttribute("aria-hidden", "true");
  const ticks = element("div", undefined, "shelf");
  for (let i = 1; i <= 12; i++) ticks.append(element("span", i));
  axis.append(element("span"), ticks);
  $("track").replaceChildren(axis);
  for (const [method, hits] of Object.entries(row.results)) {
    const name = element("span", label(methods[method]));
    if (method === "hybrid") name.append(element("small", tr("正式版", "Live")));
    if (method === "guarded") name.append(element("small", tr("候选方案", "Candidate")));
    const shelf = element("span", undefined, "shelf");
    shelf.setAttribute("aria-hidden", "true");
    for (const id of hits) shelf.append(element("i", undefined, row.targets.includes(id) ? "hit" : ""));
    for (let i = hits.length; i < 12; i++) shelf.append(element("i", undefined, "empty"));
    const control = button("", method === state.method, () => {
      state.method = method;
      for (const sibling of $("track").querySelectorAll("button")) sibling.setAttribute("aria-pressed", String(control === sibling));
      showList();
      $("status").textContent = $("list-title").textContent;
      remember();
    });
    control.className = "method-row";
    control.setAttribute("aria-controls", "passages");
    const pos = element("span", rankLabel(row, method), "position" + (isHit(row, method, 12) ? "" : " miss"));
    control.append(name, shelf, pos);
    $("track").append(control);
  }
  showList();
}
function drawCase() {
  const { row } = state;
  const pair = pairedId(row);
  for (const node of $("picks").children) {
    node.setAttribute("aria-pressed", String([row.id, pair].includes(node.dataset.id)));
  }
  $("category").textContent = pair ? tr("模拟提问", "Example") : type(row);
  const variants = $("variants");
  variants.hidden = !pair;
  variants.replaceChildren();
  if (pair) {
    const options = row.group === "reader" ? ["casual", "short"] : ["paraphrase", "direct"];
    for (const style of options) {
      const title = { casual: ["口语问法", "Everyday"], short: ["短问", "Short"],
        paraphrase: ["口语问法", "Everyday"], direct: ["直接问法", "Direct"] }[style];
      const control = button(label(title), row.style === style, () => {
        if (style === row.style) return;
        state.row = byId.get(pair);
        drawCase();
        variants.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
        remember();
      });
      variants.append(control);
    }
  }
  $("context").textContent = row.previous ? tr("上一句　" + row.previous, "Earlier · " + (english.previous[row.id] || row.previous)) : "";
  $("question").textContent = questionText(row);
  $("original").hidden = !state.en || !english.questions[row.id];
  $("original").textContent = row.question;
  const result = $("target");
  result.replaceChildren();
  for (const id of row.targets) {
    const link = source(id);
    link.append(element("span", tr("目标原文 · ", "Target · ") + id + tr("　查看原章 ↗", "　Open chapter ↗"), "target-name"));
    const title = element("span", tr(titles[id], english.titles[id] || titles[id]));
    if (!state.en || !english.titles[id]) title.lang = "zh-CN";
    link.append(title);
    result.append(link, excerpt(id));
  }
  if (!row.targets.length) result.append(element("strong", tr("书里没有对应原文", "No matching passage in the guide")));
  $("insight").textContent = insight(row);
  drawRanks();
  $("status").textContent = questionText(row) + " · " + label(methods[state.method]) + " " + rankLabel(row, state.method);
}
function selectCase(id, fromCatalog = false) {
  state.row = byId.get(id);
  state.method = state.row.previous ? "hybrid" : "guarded";
  $("passages").open = false;
  drawCase();
  remember();
  if (fromCatalog) {
    $("example").focus({ preventScroll: true });
    $("example").scrollIntoView({ block: "start" });
  }
}

function drawStats() {
  const { sample, k } = state;
  const group = groups[sample];
  $("meaning").textContent = tr("前 " + k + " 条里必须找齐一题的所有目标。下方比较候选方案和正式版，可点开看具体题目。",
    "All targets must appear in the first " + k + " passages. Explore where Keep nine gains or loses a hit against Hybrid.");
  const chart = $("bars");
  chart.replaceChildren();
  for (const name of ["bm25", "hybrid", "bge", "guarded"]) {
    const n = group.filter(r => isHit(r, name, k)).length;
    const bar = element("div", undefined, "bar");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const rect = document.createElementNS(svg.namespaceURI, "rect");
    rect.setAttribute("width", (100 * n / group.length) + "%");
    rect.setAttribute("height", "100%");
    rect.setAttribute("rx", "3");
    svg.setAttribute("aria-hidden", "true");
    svg.append(rect);
    bar.append(element("span", label(methods[name])), svg, element("strong", n + " / " + group.length));
    chart.append(bar);
  }
  const changes = $("changes");
  changes.replaceChildren();
  for (const gain of [true, false]) {
    const changed = group.filter(r => isHit(r, "guarded", k) === gain && isHit(r, "hybrid", k) !== gain);
    const n = changed.length;
    const title = gain ? tr("找回 " + n + " 题", n + " gained") : tr("丢失 " + n + " 题", n + " lost");
    changes.append(n ? button(title, null, () => openCatalog({ title, changed })) : element("span", title));
  }
}
function filter() {
  const q = $("query").value.trim().toLowerCase();
  const match = $("group").value;
  const exact = /^\d+-\d+$/.test(q);
  const filtered = rows.filter(row => {
    if (match === "changes" && !selection.has(row.id)) return false;
    if (match !== "all" && match !== "changes" && ![row.group, row.style].includes(match)) return false;
    if (exact) return row.targets.includes(q);
    return [row.question, row.previous, english.questions[row.id], english.previous[row.id],
      ...row.targets.flatMap(id => [id, titles[id], english.titles[id]])].join(" ").toLowerCase().includes(q);
  });
  $("count").textContent = filtered.length ? tr(filtered.length + " 道题", filtered.length + (filtered.length === 1 ? " question" : " questions"))
    : tr("没有匹配的题目，试试关键词或条目编号。", "No match. Try a keyword or passage number.");
  const list = $("catalog");
  const fragment = document.createDocumentFragment();
  for (const row of filtered) {
    const item = button("", null, () => {
      $("library").close();
      selectCase(row.id, true);
    });
    const ids = row.targets.length ? " · " + row.targets.join(", ") : "";
    item.append(element("small", type(row) + ids), document.createTextNode(questionText(row)));
    fragment.append(item);
  }
  list.replaceChildren(fragment);
  list.scrollTop = 0;
}
let selection = new Set();
function openCatalog({ title, changed } = {}) {
  $("query").value = "";
  $("query").placeholder = tr("搜索问题、标题或编号，如 4-4", "Question, topic or ID, e.g. 4-4");
  const chooser = $("group");
  chooser.replaceChildren(new Option(tr("所有题目", "All questions"), "all"));
  for (const name of ["casual", "short", "paraphrase", "direct", "followUp", "switch", "multi", "outside"]) {
    if (rows.some(r => r.group === name || r.style === name)) chooser.add(new Option(label(labels[name]), name));
  }
  if (changed) {
    selection = new Set(changed.map(row => row.id));
    chooser.add(new Option(title + " · Top " + state.k, "changes"));
    chooser.value = "changes";
  }
  filter();
  $("library").showModal();
  $("query").focus();
}

function render() {
  document.documentElement.lang = tr("zh-CN", "en");
  document.title = tr("换个说法，还能找到原文吗？ · 生活顾问", "New wording. Same source? · Family Guide");
  $("lang").textContent = tr("English", "中文");
  $("lang").lang = tr("en", "zh-CN");
  document.querySelectorAll("[data-en]").forEach(node => {
    node.dataset.zh ??= node.textContent;
    node.textContent = tr(node.dataset.zh, node.dataset.en);
  });
  $("book").href = base + "tree/" + revision;
  $("picks").replaceChildren();
  for (const [id, titles] of Object.entries(featured)) {
    const pick = button(label(titles), false, () => selectCase(id));
    pick.dataset.id = id;
    $("picks").append(pick);
  }
  $("browse").querySelector("span").textContent = tr("全部 " + rows.length + " 题", "All " + rows.length);
  $("sample").replaceChildren();
  for (const [name, subset] of Object.entries(groups)) {
    if (subset.length) $("sample").add(new Option(label(series[name]) + " (" + subset.length + ")", name));
  }
  $("sample").value = state.sample;
  $("cutoff").replaceChildren();
  for (const k of [1, 3, 12]) {
    const control = button("Top " + k, state.k === k, () => {
      state.k = k;
      for (const sibling of $("cutoff").children) sibling.setAttribute("aria-pressed", String(control === sibling));
      drawStats();
      remember();
    });
    $("cutoff").append(control);
  }
  const notes = [
    ["这里用模拟问题回放 785 条原文的固定版本（9c131a5）。搜索框只筛选现有案例。只有打开外部链接才需要访问其他网站。",
      "This is a replay of synthetic questions against 785 passages at revision 9c131a5. Search filters the recorded cases. English summaries are for readers. All retrieval used the Chinese originals."],
    ["关键词检索用 BM25。正式版把 BM25 与本地中文向量的排名合在一起。「只看本轮」使用相同的混合检索，但不带上一个问题。",
      "BM25 matches terms. Live Hybrid combines BM25 and local Chinese embeddings. Fresh start uses Hybrid without the previous question."],
    ["全部重排让本地量化版 BGE 对最多 64 条候选重新排序。候选方案先选 BGE 的前三条，再从正式版按顺序补足 12 条，重复的跳过。这样能保留正式版前九条，但第 10 到 12 条仍可能丢失。",
      "Full BGE uses a local quantized cross-encoder on up to 64 candidates. Keep nine takes its first three, then fills the twelve places in Hybrid order without duplicates. Hybrid ranks 10–12 can still drop out."],
    ["60 对问法和 36 道对话等题用于选择方案，其中 10 道书外题没有目标。另用 64 对不同目标的读者题复核。命中原文不代表回答正确，线上模型也可能给出不同的排序。",
      "The 60 development pairs and 36 dialogue cases informed the design. Ten have no target. The 64 reader pairs cover separate targets. Finding a passage does not establish answer quality. Hosted scores may differ."],
  ];
  $("notes").replaceChildren(...notes.map(pair => element("p", label(pair))));
  drawCase();
  drawStats();
}

$("lang").onclick = () => { state.en = !state.en; render(); remember(); };
$("sample").onchange = event => { state.sample = event.target.value; drawStats(); remember(); };
$("browse").onclick = () => openCatalog();
$("query").oninput = filter;
$("group").onchange = filter;
$("close").onclick = () => $("library").close();
render();
