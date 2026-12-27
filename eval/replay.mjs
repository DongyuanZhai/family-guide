import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { onRequestPost } from "../functions/api/ask.js";
import { citationIds, readSources } from "../public/sources.mjs";
import { scenarios } from "./cases.mjs";

// Follow the real Pages handler from question to prompt. Intercept the single
// upstream request before any I/O. This runner has no live mode or credentials.
const origin = "https://guide.invalid";
const code = "offline";
async function assets() {
  const files = new Map();
  for (const name of ["entries.json", "bm25.bin", "entry-vectors.bin", "zh-model.bin"]) {
    files.set("/" + name, await readFile(new URL("../public/" + name, import.meta.url)));
  }
  const book = JSON.parse(files.get("/entries.json"));
  const ASSETS = { async fetch(url) {
    assert(url.origin === origin && files.has(url.pathname));
    return new Response(files.get(url.pathname));
  } };
  return { book, ASSETS };
}

export function inspectPrompt(messages, history, question, sources) {
  assert.equal(messages.length, history.length + 2);
  assert.equal(messages[0].role, "system");
  assert.deepEqual(messages.slice(1, -1), history, "History changed before generation");
  const last = messages.at(-1);
  assert.equal(last.role, "user");
  assert(last.content.endsWith("\n\n## 问题\n\n" + question), "Question missing");
  const headings = [...last.content.matchAll(/^### (.+)$/gmu)].map(m => m[1]);
  assert.deepEqual(headings, sources.map(s => s.label + "：" + s.title), "Prompt and source cards disagree");
  assert.deepEqual(citationIds(messages[0].content), sources.map(s => s.id), "Allowed citations changed");
}

export async function replay() {
  const { book, ASSETS } = await assets();
  const version = book.commit + " " + book.builtAt;
  const byId = new Map(book.entries.map(e => [e.id, e.title]));
  assert.equal(byId.size, book.entries.length, "Duplicate entry number");
  const cases = await scenarios(book.entries);
  const rows = [];
  const original = globalThis.fetch;
  const env = { ASSETS, ACCESS_CODE: code, DEEPSEEK_API_KEY: "offline" };
  async function run(item, previous, fresh) {
    const { name, group, question, ids } = item;
    const history = previous ? [
      { role: "user", content: previous }, { role: "assistant", content: "（上一轮模拟回答）" },
    ] : [];
    const request = new Request(origin + "/api/ask", {
      method: "POST", body: JSON.stringify({ code, question, history }),
    });
    let body, calls = 0;
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(url, "https://api.deepseek.com/chat/completions");
      body = init.body;
      return new Response("data: [DONE]\n\n");
    };
    const response = await onRequestPost({ env, request });
    assert.equal(calls, 1, name);
    assert.equal(response.status, 200, name);
    assert.equal(response.headers.get("X-Retrieval-Mode"), "hybrid", "Unexpected fallback in " + name);
    assert.equal(response.headers.get("X-Book-Version"), version);
    const header = response.headers.get("X-Sources");
    const sources = readSources(header, version);
    assert.equal(sources?.length, 12, "Incomplete source list in " + name);
    for (const s of sources) assert(s.url && byId.get(s.id) === s.title, "Wrong passage in " + name);
    const { messages } = JSON.parse(body);
    inspectPrompt(messages, history, question, sources);
    const positions = ids.map(id => sources.findIndex(s => s.id === id) + 1);
    rows.push({
      name: name + (fresh ? "-fresh" : ""), group: group + (fresh ? "Fresh" : ""),
      ids, positions, sources, header, version, bytes: Buffer.byteLength(JSON.stringify(messages)),
      digest: createHash("sha256").update(body).digest("hex"),
    });
  }
  try {
    for (const item of cases) {
      await run(item, item.previous, false);
      // The two paired self-contained questions are identical without history.
      if (item.previous && item.ids.length && item.group !== "related") await run(item, "", true);
    }
  } finally {
    globalThis.fetch = original;
  }
  return { version, count: cases.length, rows };
}
