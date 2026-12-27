import { appendChapter, appendFlags, appendPriceBasis, matchSources, printedReferences, readSources, sourceFlags, tag } from "./sources.mjs";

// Offsets refer to the displayed text, including spaces and full-width digits.
// Only citations present in the same turn's metadata can be opened.
export function citationRanges(text, sources) {
  const result = [];
  for (const { id, start, end } of printedReferences(text)) {
    const source = sources.get(id);
    if (source) result.push({ start, end, source });
  }
  return result;
}

// Work on a finished paragraph. A citation can span several bold text nodes.
// Never reparse model text as HTML, span two paragraphs or nest a button in a link.
function decorate(block, sources, version, open) {
  const doc = block.ownerDocument;
  const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let text = "";
  for (let node; (node = walker.nextNode());) {
    if (node.parentElement.closest("a, button")) { text += "\0"; continue; }
    if (!node.data) continue;
    nodes.push({ node, start: text.length, end: text.length + node.length });
    text += node.data;
  }
  // Inserting later ranges first preserves offsets in earlier nodes.
  for (const { start, end, source } of citationRanges(text, sources).reverse()) {
    const a = nodes.find(item => item.end > start);
    const b = nodes.find(item => item.end >= end);
    const range = doc.createRange();
    range.setStart(a.node, start - a.start);
    range.setEnd(b.node, end - b.start);
    const button = tag("button", "", "citation-link");
    button.type = "button";
    button.setAttribute("aria-haspopup", "dialog");
    const flags = sourceFlags(source);
    if (flags) button.setAttribute("data-caution", flags);
    button.setAttribute("aria-label", "查看" + source.label + "原文" + (flags ? "，原书标注" + flags : ""));
    button.onclick = () => open(button, source, version);
    button.append(range.extractContents());
    range.insertNode(button);
  }
}

function fill(body, entry, version, source) {
  const title = tag("h2", entry.title);
  body.replaceChildren(tag("p", entry.label, "citation-label"), title);
  appendFlags(body, entry);
  body.append(tag("p", entry.human, "citation-text"));
  appendPriceBasis(body, source);
  const info = entry.grade ? "原书证据等级　" + entry.grade + "　·　" : "";
  body.append(tag("p", info + "书库更新于 " + version.split(" ")[1], "citation-meta"));
  if (entry.note) {
    const extra = tag("details");
    extra.open = Boolean(sourceFlags(entry));
    extra.append(tag("summary", "原书备注"), tag("p", entry.note));
    body.append(extra);
  }
  appendChapter(body, entry);
}

export function createCitations(dialog, read, canOpen = () => true) {
  const back = dialog.querySelector(".citation-back");
  const body = dialog.querySelector(".citation-body");
  let active;
  function clear() {
    const from = active?.button;
    active = undefined;
    body.replaceChildren();
    if (from?.isConnected && canOpen()) from.focus({ preventScroll: true });
  }
  function clearIfClosed() {
    if (!dialog.open && active) clear();
  }
  back.onclick = () => { dialog.close(); clearIfClosed(); };
  // Native close events can wait for another rendered frame. Clear a cancelled
  // dialog promptly, without clearing a newer one or overriding preventDefault.
  dialog.addEventListener("cancel", () => queueMicrotask(clearIfClosed));
  dialog.addEventListener("close", clearIfClosed);

  async function open(button, source, version) {
    if (dialog.open || !canOpen()) return;
    const request = { button };
    active = request;
    body.replaceChildren(tag("p", "正在核对" + source.label + "…"));
    dialog.showModal();
    dialog.scrollTop = 0;
    try {
      const entry = await read(source, version);
      if (active === request && dialog.open) fill(body, entry, version, source);
    } catch {
      if (active !== request || !dialog.open) return;
      body.replaceChildren(tag("p", "暂时无法读取同一版本的原文。请返回回答后重试。"));
      appendChapter(body, source);
    }
  }

  return {
    read,
    link(message, answer, header, version) {
      if (typeof dialog.showModal !== "function" || !/^[a-f0-9]{7,40} \d{4}-\d{2}-\d{2}$/.test(version)) return;
      const sources = readSources(header, version);
      if (!sources) return;
      const { cited } = matchSources(answer, sources);
      const allowed = new Map(cited.filter(e => e.url && e.title.trim()).map(e => [e.id, e]));
      if (!allowed.size) return;
      for (const block of message.querySelectorAll("p, li, h3")) {
        if (!block.closest(".answer-note")) decorate(block, allowed, version, open);
      }
    },
  };
}
