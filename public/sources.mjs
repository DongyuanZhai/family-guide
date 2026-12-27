// A matching number identifies a retrieved entry. It cannot establish whether
// the answer accurately describes that entry. Keep the two claims separate.
const pattern = /第\s*(\d+)\s*节\s*第\s*(\d+)\s*条/gu;
const chapter = /^\/eternity4719\/HowToLiveBetter\/blob\/([a-f0-9]{7,40})\/book\/[^/]+\.md$/;
const labelFor = id => {
  const [sec, num] = id.split("-");
  return "第 " + sec + " 节第 " + num + " 条";
};

export function citationIds(text) {
  const ids = new Set();
  // Mirror inline() in index.html before NFKC so full-width stars stay literal.
  const visible = text.replace(/\*\*(.+?)\*\*/g, "$1").normalize("NFKC");
  for (const match of visible.matchAll(pattern)) {
    // Normalize leading zeroes without rounding long numbers.
    const clean = part => part.replace(/^0+(?=\d)/, "");
    ids.add(clean(match[1]) + "-" + clean(match[2]));
  }
  return [...ids];
}

export function chapterUrl(value, version) {
  try {
    const link = new URL(value);
    const revision = chapter.exec(decodeURIComponent(link.pathname))?.[1];
    if (link.origin !== "https://github.com" || link.username || link.password ||
        link.hash || link.search || !revision || revision !== version?.split(" ")[0]) return null;
    return link.href;
  } catch {
    return null;
  }
}

// An absent or unreadable header differs from an explicit zero-result search.
// Never discard a successful model response just because its metadata is bad.
export function readSources(header, version) {
  if (!header) return null;
  try {
    const list = JSON.parse(decodeURIComponent(header));
    if (!Array.isArray(list) || list.length > 12) return null;
    const seen = new Set();
    const result = [];
    for (const item of list) {
      if (typeof item?.label !== "string" || typeof item?.title !== "string") return null;
      const [id] = citationIds(item.label);
      if (!id || seen.has(id) || labelFor(id) !== item.label) return null;
      seen.add(id);
      result.push({ id, label: item.label, title: item.title, url: chapterUrl(item.url, version) });
    }
    return result;
  } catch {
    return null;
  }
}

export function matchSources(text, sources) {
  const ids = citationIds(text);
  const byId = new Map(sources.map(source => [source.id, source]));
  const cited = ids.filter(id => byId.has(id)).map(id => byId.get(id));
  const absent = ids.filter(id => !byId.has(id));
  const other = sources.filter(source => !ids.includes(source.id));
  return { cited, absent, other };
}

// Fetch one public asset only when the reader asks for a passage. Share the
// in-page read and allow retries. No prompt, access code or chat history is sent.
export function bookReader(load) {
  let pending;
  async function index() {
    const response = await load("/entries.json");
    if (!response.ok) throw new Error("Book unavailable");
    const { entries, commit, builtAt } = await response.json();
    if (!commit || !builtAt || !Array.isArray(entries)) throw new Error("Book unreadable");
    const byId = new Map(entries.map(e => [e.id, e]));
    if (byId.size !== entries.length) throw new Error("Ambiguous book entries");
    return { version: commit + " " + builtAt, entries: byId };
  }
  return async (source, version) => {
    const read = pending ??= index();
    try {
      const book = await read;
      const entry = book.entries.get(source.id);
      if (version !== book.version || !entry || entry.title !== source.title ||
          source.id !== entry.sec + "-" + entry.num || typeof entry.human !== "string" || !entry.human.trim()) {
        throw new Error("Source does not match this book");
      }
      return entry;
    } catch (error) {
      if (pending === read) pending = undefined;
      throw error;
    }
  };
}

let sharedReader;
function loadEntry(source, version) {
  sharedReader ??= bookReader(path => fetch(path));
  return sharedReader(source, version);
}

export function tag(name, text, className) {
  const el = document.createElement(name);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

export function appendChapter(body, source) {
  if (!source.url) return;
  const a = tag("a", "打开原书章节 ↗");
  a.href = source.url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  body.append(a);
}

export function appendFlags(body, entry) {
  if (entry.dispute || entry.todo) {
    const flags = [entry.dispute && "有争议", entry.todo && "待核实"].filter(Boolean);
    body.append(tag("strong", flags.join(" · "), "source-note"));
  }
}

function passage(source, version, read) {
  const box = tag("details", "", "passage");
  const summary = tag("summary", source.label + "　" + source.title);
  const body = tag("div", "", "passage-copy");
  const excerpt = tag("div");
  excerpt.setAttribute("aria-live", "polite");
  body.append(excerpt);
  appendChapter(body, source);
  box.append(summary, body);
  let started = false;
  box.addEventListener("toggle", async () => {
    if (!box.open || started) return;
    started = true;
    excerpt.textContent = "正在打开原文…";
    try {
      const entry = await read(source, version);
      excerpt.replaceChildren();
      appendFlags(excerpt, entry);
      excerpt.append(tag("p", entry.human));
      if (entry.grade) excerpt.append(tag("p", "原书证据等级　" + entry.grade, "book-note"));
      if (entry.note) excerpt.append(tag("p", "原书备注　" + entry.note, "book-note"));
    } catch {
      started = false;
      excerpt.textContent = "暂时无法读取同一版本的原文。请收起后重试。";
    }
  });
  return box;
}

// Build the view with text nodes, preserving the original answer and source order.
export function sourcePanel(answer, header, version, read = loadEntry) {
  const section = tag("section", "", "sources");
  section.setAttribute("aria-label", "核对原文");
  const sources = readSources(header, version);
  if (!sources) {
    section.append(tag("p", "本次没有收到完整的来源列表，暂时无法核对编号。", "source-note"));
    return section;
  }
  const { cited, absent, other } = matchSources(answer, sources);
  if (absent.length) {
    section.append(tag("p", absent.map(labelFor).join("、") + "不在本次检索结果中，请先核对出处。", "source-note"));
  }
  if (cited.length) {
    section.append(tag("strong", "回答提到的原文 · " + cited.length));
    for (const source of cited) section.append(passage(source, version, read));
  } else if (!absent.length && sources.length) {
    section.append(tag("p", "回答未标注条目编号。下方仅列出本次检索结果。"));
  } else if (!sources.length && !absent.length) {
    section.append(tag("p", "本次没有检索到可供核对的原文。"));
  }
  if (other.length) {
    const all = tag("details", "", "more-sources");
    all.append(tag("summary", (cited.length ? "其他检索结果" : "本次检索结果") + " · " + other.length + " 条"));
    for (const source of other) all.append(passage(source, version, read));
    section.append(all);
  }
  return section;
}
