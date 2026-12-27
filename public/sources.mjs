// A matching number identifies a retrieved entry. It cannot establish whether
// the answer accurately describes that entry. Keep the two claims separate.
const pattern = /第[^\S\r\n]*([0-9０-９]{1,6})[^\S\r\n]*[节節][^\S\r\n]*第[^\S\r\n]*([0-9０-９]{1,6})[^\S\r\n]*[条條]/gu;
const chapter = /^\/eternity4719\/HowToLiveBetter\/blob\/([a-f0-9]{7,40})\/book\/(\d{1,6})-[^/]+\.md$/;
const labelFor = id => {
  const [sec, num] = id.split("-");
  return "第 " + sec + " 节第 " + num + " 条";
};

// Both the source list and the buttons use the same printed labels. Normalize
// only digits, keeping offsets in the original display text for DOM ranges.
export function* printedReferences(text) {
  const digits = part => part.normalize("NFKC").replace(/^0+(?=\d)/, "");
  for (const match of text.matchAll(pattern)) {
    const id = digits(match[1]) + "-" + digits(match[2]);
    yield { id, start: match.index, end: match.index + match[0].length };
  }
}

export function citationIds(text) {
  // As in inline(), links cannot extend past the end of a bold text node.
  // Keep a gap for each link so its two neighbors cannot form a new label.
  const visible = text.split(/\*\*(.+?)\*\*/g)
    .map(part => part.replace(/https?:\/\/[^\s（），。；！？、)]+/g, "\0")).join("");
  return [...new Set(Array.from(printedReferences(visible), ref => ref.id))];
}

export function chapterUrl(value, version, id) {
  try {
    const link = new URL(value);
    const path = chapter.exec(decodeURIComponent(link.pathname));
    // Check the chapter before offering a fallback link, even if a passage
    // request later fails or the reader has been updated to a newer edition.
    if (link.origin !== "https://github.com" || link.username || link.password ||
        link.hash || link.search || !path || path[1] !== version?.split(" ")[0] ||
        String(Number(path[2])) !== id?.split("-")[0]) return null;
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
      if (!id || !/^[1-9]\d{0,5}-[1-9]\d{0,5}$/.test(id) || seen.has(id) || labelFor(id) !== item.label) return null;
      seen.add(id);
      const source = { id, label: item.label, title: item.title, url: chapterUrl(item.url, version, id) };
      if (item.dispute === true) source.dispute = true;
      if (item.todo === true) source.todo = true;
      if (typeof item.openingYear === "string" && /^(19|20)\d{2}$/.test(item.openingYear)) {
        source.openingYear = item.openingYear;
      }
      if (Array.isArray(item.hints) && item.hints.length <= 3 &&
          item.hints.every(h => typeof h?.line === "string" && h.line.length <= 64)) {
        source.hints = item.hints;
      }
      result.push(source);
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

// Compatibility for older pages calling sourcePanel with three arguments.
// The current page supplies a reader that fetches just the requested entry.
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

export function sourceFlags(entry) {
  return [entry.dispute === true && "有争议", entry.todo === true && "待核实"].filter(Boolean).join(" · ");
}

export function appendFlags(body, entry) {
  const flags = sourceFlags(entry);
  if (flags) body.append(tag("strong", flags, "source-note"));
}

// The one-entry reader returns the short description and notes. A price
// example can instead be dated in the calculation sent with this turn.
export function appendPriceBasis(body, source) {
  const price = source.hints?.find(h => typeof h.label === "string" && /^(?:19|20)\d{2} *年/u.test(h.label) &&
    typeof h.scope === "string" && h.scope.length <= 64 && h.scope.includes(h.label) &&
    !/[\p{Cc}\p{Cf}<>]/u.test(h.line + h.scope));
  if (price) body.append(tag("p", "原书算例　" + price.line + "（" + price.scope + "）", "book-note"));
}

function passage(source, version, read) {
  const box = tag("details", "", "passage");
  const year = source.openingYear && "原文提到 " + source.openingYear + " 年";
  const label = [source.label, sourceFlags(source), year].filter(Boolean).join(" · ");
  const summary = tag("summary", label + "　" + source.title);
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
      appendPriceBasis(excerpt, source);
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
